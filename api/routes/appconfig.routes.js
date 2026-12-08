import express from 'express';
import {
    getAppConfig,
    updateAppConfig,
    updateAppConfigs,
    initializeDefaultConfigs
} from '../controllers/appconfig.controller.js';
import { verifyToken } from '../utils/verifyUser.js';

const router = express.Router();
const adminAccess = verifyToken(['admin', 'superadmin']);

// Public endpoint - get app config (no auth required for app to fetch)
router.get('/', getAppConfig);

// Admin endpoints - require authentication
router.put('/bulk', adminAccess, updateAppConfigs);
router.put('/:key', adminAccess, updateAppConfig);
router.post('/init', adminAccess, initializeDefaultConfigs);

export default router;
