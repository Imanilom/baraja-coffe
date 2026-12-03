import mongoose from 'mongoose';

const stockMovementSchema = new mongoose.Schema({
  date: { type: Date, default: Date.now, required: true },
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  productStockId: { type: mongoose.Schema.Types.ObjectId, ref: 'ProductStock' },
  warehouseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse' },
  quantity: { type: Number, required: true, min: 0 },
  type: { type: String, enum: ['in', 'out', 'adjustment'], required: true },
  referenceId: { type: mongoose.Schema.Types.ObjectId, required: true },
  referenceType: {
    type: String,
    enum: [
      'MarketList',
      'Request',
      'Adjustment',
      'GoodsReceipt',
      'PrepBatch',
      'PrepUnit',
      'Order',
      'InventoryLot'
    ],
    required: true
  },
  movementType: {
    type: String,
    enum: [
      'GOODS_RECEIPT',
      'PURCHASE_RETURN',
      'STOCK_TRANSFER_IN',
      'STOCK_TRANSFER_OUT',
      'PRODUCTION_IN',
      'PRODUCTION_OUT',
      'POS_CONSUMPTION',
      'SALE_PREP_CONSUMPTION',
      'PREP_WASTE',
      'PREP_EXPIRED',
      'PREP_VOID',
      'SALE_OVERRIDE_NO_LABEL',
      'WASTE',
      'STOCK_ADJUSTMENT',
      'REVERSAL'
    ]
  },
  direction: { type: String, enum: ['IN', 'OUT', 'ADJUSTMENT'] },
  unit: { type: String, default: '' },
  reference: {
    sourceType: { type: String },
    sourceId: { type: mongoose.Schema.Types.ObjectId },
    sourceItemId: { type: mongoose.Schema.Types.ObjectId },
    externalReceiptId: { type: String },
    externalWasteId: { type: String },
    inventoryLotId: { type: mongoose.Schema.Types.ObjectId, ref: 'InventoryLot' },
    prepBatchId: { type: mongoose.Schema.Types.ObjectId, ref: 'PrepBatch' },
    prepUnitId: { type: mongoose.Schema.Types.ObjectId, ref: 'PrepUnit' },
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
    orderItemId: { type: mongoose.Schema.Types.ObjectId }
  },
  reason: { type: String, trim: true, default: '' },
  idempotencyKey: { type: String, trim: true },
  deviceId: { type: String, trim: true },
  balanceBefore: { type: Number, min: 0 },
  balanceAfter: { type: Number, min: 0 },
  notes: String,
  createdBy: String
}, { timestamps: true });

// Index untuk performa
stockMovementSchema.index({ productId: 1 });
stockMovementSchema.index({ referenceId: 1, referenceType: 1 });
stockMovementSchema.index({ date: -1 });
stockMovementSchema.index({ productStockId: 1 });
stockMovementSchema.index(
  { idempotencyKey: 1 },
  { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }
);
stockMovementSchema.index(
  {
    'reference.sourceType': 1,
    'reference.sourceId': 1,
    'reference.sourceItemId': 1
  },
  {
    unique: true,
    partialFilterExpression: { 'reference.sourceType': 'GOODS_RECEIPT' }
  }
);
stockMovementSchema.index(
  { 'reference.sourceType': 1, 'reference.sourceId': 1 },
  {
    unique: true,
    partialFilterExpression: { 'reference.sourceType': 'BARAJA_STORE_WASTE' }
  }
);

const StockMovement = mongoose.model('StockMovement', stockMovementSchema);
export default StockMovement;