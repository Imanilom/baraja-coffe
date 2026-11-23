import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import GoodsReceipt from '../models/modul_inventory/GoodsReceipt.model.js';
import GoodsReceiptItem from '../models/modul_inventory/GoodsReceiptItem.model.js';
import IntegrationEvent from '../models/modul_inventory/IntegrationEvent.model.js';
import IntegrationMapping from '../models/modul_inventory/IntegrationMapping.model.js';
import PurchaseReceiptBalance from '../models/modul_inventory/PurchaseReceiptBalance.model.js';
import StockMovement from '../models/modul_menu/StockMovement.model.js';

const objectId = () => new mongoose.Types.ObjectId();
const receiptId = objectId();
const productId = objectId();
const warehouseId = objectId();

const receipt = new GoodsReceipt({
  receiptNumber: 'AMP-GR-TEST-1',
  source: {
    system: 'BARAJA_STORE',
    externalReceiptId: 'STORE-GR-1',
    externalMarketlistId: 'STORE-ML-1',
    externalPurchaseIds: ['STORE-PO-1']
  },
  receivedAt: new Date()
});
assert.equal(receipt.validateSync(), undefined);

const item = new GoodsReceiptItem({
  goodsReceiptId: receiptId,
  source: {
    externalReceiptItemId: 'STORE-GRI-1',
    externalProductId: 'STORE-PRODUCT-1',
    externalPurchaseId: 'STORE-PO-1',
    externalPurchaseItemId: 'STORE-POI-1',
    externalMarketlistItemId: 'STORE-MLI-1'
  },
  productId,
  purchasedQty: 20,
  remainingQty: 20,
  receivedQty: 10,
  acceptedQty: 8,
  rejectedQty: 2,
  sourceUnit: 'kg'
});
assert.equal(item.validateSync(), undefined);

const missingWarehouseItem = new GoodsReceiptItem({
  ...item.toObject(),
  _id: undefined,
  goodsReceiptId: receiptId,
  warehouseId: undefined
});
assert.equal(missingWarehouseItem.validateSync(), undefined);

const mapping = new IntegrationMapping({
  sourceSystem: 'BARAJA_STORE',
  entityType: 'PRODUCT',
  externalId: 'STORE-PRODUCT-1',
  internalId: productId
});
assert.equal(mapping.validateSync(), undefined);

const invalidMapping = new IntegrationMapping({
  sourceSystem: 'BARAJA_STORE',
  entityType: 'PRODUCT',
  externalId: 'STORE-PRODUCT-2'
});
assert.ok(invalidMapping.validateSync());

const unitMapping = new IntegrationMapping({
  sourceSystem: 'BARAJA_STORE',
  entityType: 'UNIT',
  externalId: 'STORE-UNIT-KG',
  inventoryUnit: 'kg',
  conversionFactor: 1
});
assert.equal(unitMapping.validateSync(), undefined);

const event = new IntegrationEvent({
  eventId: 'STORE-EVENT-1',
  eventType: 'GOODS_RECEIPT_SUBMITTED',
  sourceSystem: 'BARAJA_STORE',
  externalReceiptId: 'STORE-GR-1',
  payloadHash: 'abc'
});
assert.equal(event.validateSync(), undefined);

const balance = new PurchaseReceiptBalance({
  sourceSystem: 'BARAJA_STORE',
  externalPurchaseItemId: 'STORE-POI-1',
  purchasedQty: 20,
  historicalReceivedQty: 4
});
assert.equal(balance.validateSync(), undefined);
assert.equal(balance.historicalReceivedQty, 4);

const legacyMovement = new StockMovement({
  productId,
  quantity: 3,
  type: 'in',
  referenceId: objectId(),
  referenceType: 'Request'
});
assert.equal(legacyMovement.validateSync(), undefined);

const goodsReceiptMovement = new StockMovement({
  productId,
  productStockId: objectId(),
  warehouseId,
  quantity: 8,
  type: 'in',
  referenceId: receiptId,
  referenceType: 'GoodsReceipt',
  movementType: 'GOODS_RECEIPT',
  direction: 'IN',
  unit: 'kg',
  reference: {
    sourceType: 'GOODS_RECEIPT',
    sourceId: receiptId,
    sourceItemId: objectId(),
    externalReceiptId: 'STORE-GR-1'
  },
  balanceBefore: 12,
  balanceAfter: 20
});
assert.equal(goodsReceiptMovement.validateSync(), undefined);

console.log('Amphitheater receiving model checks passed');
