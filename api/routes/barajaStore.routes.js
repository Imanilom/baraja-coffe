import express from 'express';
import {
  getRevenue,
  getSalesIncome,
  getProductSales
} from '../controllers/barajaStore.controller.js';
import {
  issueBarajaStoreAccessToken,
  requireBarajaStoreScope
} from '../middlewares/barajaStoreOAuth.js';

const router = express.Router();

router.post('/oauth/token', issueBarajaStoreAccessToken);
router.get('/revenue', requireBarajaStoreScope('store:revenue:read'), getRevenue);
router.get('/sales-income', requireBarajaStoreScope('store:sales-income:read'), getSalesIncome);
router.get('/product-sales', requireBarajaStoreScope('store:product-sales:read'), getProductSales);

export default router;
