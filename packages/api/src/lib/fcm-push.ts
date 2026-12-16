/**
 * Firebase Cloud Messaging — pushes to the Bloom app on Android, whose devices register a raw
 * FCM registration token (`push_tokens.service = 'fcm'`), not an Expo one.
 *
 * The credential is the service account of Oxy's one Firebase project, shared by every Oxy
 * backend that sends push (Mention, Allo): `FIREBASE_SERVICE_ACCOUNT_BASE64`, which ECS fills
 * from SSM `/oxy/_shared/FIREBASE_SERVICE_ACCOUNT_BASE64` (`deploy-aws.yml`). Its JSON's
 * `project_id` is the project. Without it nothing is sent to an FCM token and every
 * notification still reaches the inbox and the realtime connection.
 */

import { cert, getApp, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import { getMessaging, type MulticastMessage } from 'firebase-admin/messaging';
import { log } from './logger.js';

/** The app this module initializes, by name, so nothing else's Firebase app is ever reused. */
const FIREBASE_APP_NAME = 'gemies-push';

/** FCM's limit of tokens per multicast. */
const FCM_MULTICAST_LIMIT = 500;

/**
 * The error codes that mean the token will never be delivered to again: the app was uninstalled
 * or the token rotated (`registration-token-not-registered`), or it was never a token
 * (`invalid-registration-token`). Anything else (quota, an outage, a payload FCM refused) is
 * about this send, not the device, and leaves the token active.
 */
const DEAD_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
]);

export interface FcmMessage {
  title: string;
  body: string;
  /** FCM carries strings only; the app's tap reads these (`Notifications.onOpen`). */
  data: Record<string, string>;
  /** `high` wakes the device for an urgent or high-priority notice. */
  priority: 'high' | 'normal';
}

export interface FcmSendResult {
  /** At least one token accepted the message. */
  delivered: boolean;
  /** Tokens FCM says are gone for good; the caller deactivates them. */
  deadTokens: string[];
}

/** The project of a base64 service account JSON, or `undefined` when it is not one. */
export function firebaseProjectId(serviceAccountBase64: string): string | undefined {
  try {
    const account: unknown = JSON.parse(
      Buffer.from(serviceAccountBase64, 'base64').toString('utf8'),
    );
    const projectId = (account as { project_id?: unknown } | null)?.project_id;
    return typeof projectId === 'string' && projectId.length > 0 ? projectId : undefined;
  } catch {
    return undefined;
  }
}

let initialized: boolean | undefined;

/** Starts Firebase once; `false` (said once) when the credential is missing or unusable. */
function ensureFirebase(): boolean {
  if (initialized !== undefined) return initialized;
  const serviceAccountBase64 = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64?.trim() ?? '';
  const projectId = serviceAccountBase64 ? firebaseProjectId(serviceAccountBase64) : undefined;
  if (!projectId) {
    initialized = false;
    log.general.warn(
      'FIREBASE_SERVICE_ACCOUNT_BASE64 missing or not a service account: no push reaches an FCM token',
    );
    return initialized;
  }
  try {
    if (!getApps().some((app) => app.name === FIREBASE_APP_NAME)) {
      const serviceAccount = JSON.parse(
        Buffer.from(serviceAccountBase64, 'base64').toString('utf8'),
      ) as ServiceAccount;
      initializeApp({ credential: cert(serviceAccount), projectId }, FIREBASE_APP_NAME);
    }
    initialized = true;
    log.general.info('Firebase Cloud Messaging configured');
  } catch (error: unknown) {
    initialized = false;
    log.general.error({ err: error }, 'Firebase failed to start: no push reaches an FCM token');
  }
  return initialized;
}

/** Whether FCM can send at all in this process. */
export function isFcmConfigured(): boolean {
  return ensureFirebase();
}

/** The error code of one FCM response, whichever shape firebase-admin gave it. */
function errorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const info = (error as { errorInfo?: { code?: unknown } }).errorInfo;
  const code = info?.code ?? (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

/**
 * Sends one message to a set of FCM registration tokens. Shown as Android's own notification in
 * the channel `default` (the one the Bloom app creates); its `data` is what a tap hands the app.
 */
export async function sendFcm(
  tokens: readonly string[],
  message: FcmMessage,
): Promise<FcmSendResult> {
  const result: FcmSendResult = { delivered: false, deadTokens: [] };
  if (tokens.length === 0 || !ensureFirebase()) return result;

  const messaging = getMessaging(getApp(FIREBASE_APP_NAME));
  for (let start = 0; start < tokens.length; start += FCM_MULTICAST_LIMIT) {
    const chunk = tokens.slice(start, start + FCM_MULTICAST_LIMIT);
    const multicast: MulticastMessage = {
      tokens: chunk,
      notification: { title: message.title, body: message.body },
      data: message.data,
      android: { priority: message.priority, notification: { channelId: 'default' } },
    };
    try {
      const response = await messaging.sendEachForMulticast(multicast);
      response.responses.forEach((sent, index) => {
        if (sent.success) {
          result.delivered = true;
          return;
        }
        const code = errorCode(sent.error);
        const token = chunk[index];
        if (code && DEAD_TOKEN_CODES.has(code) && token) result.deadTokens.push(token);
        else log.general.warn({ code }, 'FCM push refused');
      });
    } catch (error: unknown) {
      log.general.error({ err: error }, 'FCM push send failed');
    }
  }
  return result;
}

/** Keys FCM keeps for itself: a message that carries one is refused whole. */
const RESERVED_DATA_KEY = /^(from|notification|message_type|collapse_key)$|^(google|gcm)\./;

/**
 * A notification's data as FCM carries it: strings, with nothing absent written as a value and
 * none of FCM's reserved keys.
 */
export function fcmData(fields: Record<string, unknown>): Record<string, string> {
  const data: Record<string, string> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null || RESERVED_DATA_KEY.test(key)) continue;
    data[key] = typeof value === 'string' ? value : JSON.stringify(value);
  }
  return data;
}
