import express from 'express';
import { btnQrisWebhook } from '../controllers/webhookController.js';
import { btnQrisCallbackAuth } from '../middlewares/btnQrisCallbackAuth.js';

const router = express.Router();

router.post('/v1/qr/qr-mpm-notify', btnQrisCallbackAuth, btnQrisWebhook);

export default router;
