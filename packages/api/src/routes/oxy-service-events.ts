/**
 * Normalized Oxy application events.
 *
 * The caller is authenticated by Oxy's service identity. Alia stores neither a
 * per-app webhook secret nor a user bearer, and an event can only claim an app
 * whose signed capability catalog is owned by the calling application.
 */

import { isoDateTime } from '@oxy.so/contracts';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import {
  claimAutomationEvent,
  type NormalizedAutomationEventInput,
} from '../db/automation/automationDefinitionRepository.js';
import { dispatchEventReportingFailure } from '../lib/automation-event-dispatch.js';
import { log } from '../lib/logger.js';
import { oxy } from '../lib/oxy.js';

const resourceSchema = z
  .object({
    appId: z.string().min(1),
    effectiveAccountId: z.string().min(1),
    resourceType: z.string().min(1),
    resourceId: z.string().min(1),
  })
  .strict();

const normalizedEventSchema = z
  .object({
    eventId: z.string().min(1),
    appId: z.string().min(1),
    accountId: z.string().min(1),
    resource: resourceSchema,
    type: z.string().min(1),
    // Oxy's timestamp check: seconds stay optional, as they were before zod 4.
    occurredAt: z.string().check(isoDateTime()),
    data: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

const publisherCatalogSchema = z.object({
  appSlug: z.string().min(1),
  registeredByApplicationId: z.string().min(1),
  active: z.literal(true),
  catalog: z.object({ events: z.array(z.object({ type: z.string().min(1) })) }),
});

/** The durable projection does not retain email body snippets. */
function storedEventData(data: Record<string, unknown>): Record<string, unknown> {
  const stored = { ...data };
  delete stored.snippet;
  return stored;
}

const router = Router();

/**
 * The caller is authenticated FIRST — Oxy verifies the signature, recipient
 * (Alia's own audience) and live binding — and only an authenticated caller's
 * body is parsed. A brand or a scope string is not trust.
 */
router.post('/', oxy.middleware.service(), async (request: Request, response: Response, next) => {
  const parsed = normalizedEventSchema.safeParse(request.body);
  if (!parsed.success) {
    return response
      .status(400)
      .json({ error: 'invalid_normalized_event', details: z.flattenError(parsed.error) });
  }
  if (parsed.data.resource.appId !== parsed.data.appId) {
    return response.status(400).json({ error: 'event_resource_app_mismatch' });
  }
  if (parsed.data.resource.effectiveAccountId !== parsed.data.accountId) {
    return response.status(400).json({ error: 'event_resource_account_mismatch' });
  }
  await acceptVerifiedEvent(request, response, parsed.data).catch(next);
});

async function acceptVerifiedEvent(
  request: Request,
  response: Response,
  input: z.infer<typeof normalizedEventSchema>,
) {
  const publisher = request.serviceApp;
  if (!publisher) return response.status(401).json({ error: 'invalid_service_identity' });
  if (
    publisher.authority !== 'first_party' &&
    !publisher.scopes?.includes('capability-events:publish')
  ) {
    return response
      .status(403)
      .json({ error: 'insufficient_service_scope', requiredScope: 'capability-events:publish' });
  }
  let registrations: Awaited<ReturnType<typeof oxy.agency.serviceCatalogs>>;
  try {
    // Discover with Alia's own platform transport; never forward an Alia-audience
    // caller token to Oxy. Registry ownership is checked against the live caller.
    registrations = await oxy.agency.serviceCatalogs({ appId: input.appId });
  } catch (error: unknown) {
    log.triggers.warn({ err: error }, 'Oxy event catalog unavailable');
    return response.status(503).json({ error: 'event_catalog_unavailable' });
  }
  const catalog = registrations
    .map((row) => publisherCatalogSchema.safeParse(row))
    .find(
      (row) =>
        row.success &&
        row.data.appSlug === input.appId &&
        row.data.registeredByApplicationId === publisher.appId,
    );
  if (!catalog?.success)
    return response.status(403).json({ error: 'catalog_not_owned_by_service' });
  if (!catalog.data.catalog.events.some((event) => event.type === input.type)) {
    return response.status(400).json({ error: 'event_type_not_in_catalog' });
  }
  const event: NormalizedAutomationEventInput = {
    eventId: input.eventId,
    appId: input.appId,
    accountId: input.accountId,
    resource: input.resource,
    eventType: input.type,
    occurredAt: new Date(input.occurredAt),
    data: storedEventData(input.data),
  };
  try {
    const claimed = await claimAutomationEvent(getDb(), event);
    if (!claimed) return response.status(202).json({ accepted: true, duplicate: true });
    void dispatchEventReportingFailure(event);
    return response.status(202).json({ accepted: true, duplicate: false });
  } catch (error: unknown) {
    log.triggers.error(
      { err: error, eventId: event.eventId },
      'Could not persist normalized Oxy event',
    );
    return response.status(503).json({ error: 'event_store_unavailable' });
  }
}

/** Legacy per-service HMAC webhooks are deliberately not accepted. */
router.post('/:legacyServiceId', (_request: Request, response: Response) =>
  response.status(410).json({
    error: 'legacy_oxy_webhook_retired',
    replacement: 'POST /webhooks/oxy with an Oxy service bearer and normalized event',
  }),
);

export default router;
