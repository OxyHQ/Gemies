import actionApprovalSettingsRouter from './action-approval-settings.js';
import { Router } from 'express';
import crudRouter from './crud.js';
import generateRouter from './generate.js';
import threadRouter, { gemieThreadByIdRouter } from './thread.js';
import sessionsRouter from './sessions.js';
import reviewsRouter from './reviews.js';
import activityRouter from './activity.js';
import threadsRouter from './threads.js';
import memoryRouter from './memory.js';
import computerRouter from './computer.js';
import teamsRouter from './teams.js';
import externalAgentsRouter from './external-agents.js';
import externalCheckpointsRouter from './external-checkpoints.js';
import featureGatesRouter from './feature-gates.js';
import primaryToolsRouter from './primary-tools.js';
import inboxRouter from './inbox.js';
import telegramBotRouter from './telegram-bot.js';
import channelBindingsRouter from './channel-bindings.js';

const router = Router();

// Mount sub-routers
// Order matters: specific path prefixes before parameterized ones

// Generate must be before crud (which has /:id)
router.use('/', generateRouter);

// Before the `/:id/...` routers, and this one really is load-bearing.
//
// Every two-segment route below has a LITERAL second segment — `/:id/activity`,
// `/:id/reviews`, `/:id/sessions` — so `/thread/pepe` matches none
// of them. `/thread/activity` matches `/:id/activity` exactly, with the id read
// as the word `thread`. Oxy usernames are free-form, so `@activity` is a handle
// somebody may hold, and mounted later this router would never see them.
router.use('/', threadRouter);
router.use('/', threadsRouter);
router.use('/', memoryRouter);
router.use('/', computerRouter);
router.use('/', teamsRouter);
router.use('/', externalAgentsRouter);
router.use('/', externalCheckpointsRouter);
router.use('/', featureGatesRouter);
router.use('/', primaryToolsRouter);
router.use('/', inboxRouter);
router.use('/', telegramBotRouter);
router.use('/', channelBindingsRouter);
router.use('/', actionApprovalSettingsRouter);

// Session-specific routes (sessions/:sid/...) before parameterized /:id routes
router.use('/', sessionsRouter);

// Activity and reviews use /:id prefix
router.use('/', activityRouter);
router.use('/', reviewsRouter);

// CRUD last (has catch-all /:id routes)
router.use('/', crudRouter);

// After CRUD, and that is load-bearing too: `/:id/thread` also matches `/handle/thread`, the card of
// a gemie whose handle is `thread`, which CRUD must answer first. Nothing in CRUD has a two-segment
// route ending in `thread`, so every real `/<id>/thread` falls through to here.
router.use('/', gemieThreadByIdRouter);

export default router;
