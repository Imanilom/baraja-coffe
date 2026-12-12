import express from 'express';
import { btnQrisWebhook } from '../controllers/webhookController.js';
import { issueBtnCallbackAccessToken } from '../middlewares/btnCallbackOAuth.js';
import { btnQrisCallbackAuth } from '../middlewares/btnQrisCallbackAuth.js';

const router = express.Router();

router.post('/btn-qris/oauth/token', issueBtnCallbackAccessToken);
router.post('/v1/qr/qr-mpm-notify', btnQrisCallbackAuth, btnQrisWebhook);

export default router;
