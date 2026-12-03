import { createHash } from 'node:crypto';
import { Router, type RequestHandler, type Request, type Response } from 'express';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import {
  answerMobileAction,
  listMobileDevices,
  nextMobileAction,
  registerMobileDevice,
  setMobileGrants,
  unlinkMobileDevice,
} from '../db/devices/mobileDevices.js';
import { DEVICE_CAPABILITIES } from '../domain/mobile-device.js';
import { authenticateToken } from '../middleware/auth.js';

const router = Router();
const handle =
  (run: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => {
    void run(req, res).catch(next);
  };
const key = z.string().regex(/^[0-9a-f]{64}$/);
const hashKey = (value: string) => createHash('sha256').update(value).digest('hex');
const label = z.string().trim().min(1).max(120);
const capabilities = z.array(z.enum(DEVICE_CAPABILITIES)).max(DEVICE_CAPABILITIES.length);
const registration = z
  .object({
    id: z.string().uuid(),
    credential: key,
    name: label,
    model: label,
    os: label,
    capabilities,
  })
  .strict();
const grants = z
  .object({ agentIds: z.array(z.string().min(1).max(128)).max(100), capabilities })
  .strict();
const response = z.object({ ok: z.boolean(), result: z.unknown().optional() }).strict();

router.use(authenticateToken, (req, res, next) => {
  if (!req.user?.id || req.serviceApp || req.machineCredential || req.channelContext) {
    res.sendStatus(403);
    return;
  }
  res.locals.owner = req.user.id;
  res.set('Cache-Control', 'no-store');
  next();
});
router.get(
  '/',
  handle(async (_req, res) => {
    res.json({ devices: await listMobileDevices(getDb(), res.locals.owner) });
  }),
);
router.post(
  '/',
  handle(async (req, res) => {
    const parsed = registration.safeParse(req.body);
    if (!parsed.success) {
      res.sendStatus(400);
      return;
    }
    const { credential, ...details } = parsed.data;
    const device = await registerMobileDevice(
      getDb(),
      res.locals.owner,
      hashKey(credential),
      details,
    );
    if (!device) {
      res.sendStatus(409);
      return;
    }
    res.status(200).json({ device });
  }),
);
router.delete(
  '/:id',
  handle(async (req, res) => {
    res.sendStatus(
      (await unlinkMobileDevice(getDb(), res.locals.owner, String(req.params.id))) ? 204 : 404,
    );
  }),
);
router.use('/:id', (req, res, next) => {
  const token = key.safeParse(req.get('X-Gemies-Device-Key'));
  if (!token.success) {
    res.sendStatus(401);
    return;
  }
  res.locals.keyHash = hashKey(token.data);
  next();
});
router.patch(
  '/:id',
  handle(async (req, res) => {
    const parsed = grants.safeParse(req.body);
    if (!parsed.success) {
      res.sendStatus(400);
      return;
    }
    const device = await setMobileGrants(
      getDb(),
      res.locals.owner,
      String(req.params.id),
      res.locals.keyHash,
      parsed.data,
    );
    if (!device) {
      res.sendStatus(404);
      return;
    }
    res.json({ device });
  }),
);
router.post(
  '/:id/next',
  handle(async (req, res) => {
    const action = await nextMobileAction(
      getDb(),
      res.locals.owner,
      String(req.params.id),
      res.locals.keyHash,
    );
    if (action === undefined) {
      res.sendStatus(404);
      return;
    }
    res.json({ action });
  }),
);
router.post(
  '/:id/actions/:actionId/result',
  handle(async (req, res) => {
    const body = response.safeParse(req.body);
    if (!body.success || JSON.stringify(body.data).length > 32_768) {
      res.sendStatus(400);
      return;
    }
    const done = await answerMobileAction(
      getDb(),
      res.locals.owner,
      String(req.params.id),
      res.locals.keyHash,
      String(req.params.actionId),
      body.data.ok,
      body.data.result ?? null,
    );
    res.sendStatus(done === undefined ? 404 : done ? 204 : 410);
  }),
);
export default router;
