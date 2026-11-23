import mongoose from 'mongoose';

const goodsReceiptItemSchema = new mongoose.Schema({
  goodsReceiptId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'GoodsReceipt',
    required: true
  },
  source: {
    externalReceiptItemId: { type: String, required: true },
    externalProductId: { type: String, required: true },
    externalPurchaseId: { type: String, required: true },
    externalPurchaseItemId: { type: String, required: true },
    externalMarketlistItemId: { type: String, required: true },
    externalUnitId: { type: String, default: '' },
    externalLocationId: { type: String, default: '' }
  },
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  warehouseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', default: null },
  purchasedQty: { type: Number, required: true, min: 0 },
  previouslyReceivedQty: { type: Number, default: 0, min: 0 },
  remainingQty: { type: Number, required: true, min: 0 },
  receivedQty: { type: Number, required: true, min: 0 },
  acceptedQty: { type: Number, required: true, min: 0 },
  receivedWasteQty: { type: Number, default: 0, min: 0 },
  rejectedQty: { type: Number, required: true, min: 0 },
  approvedAcceptedQty: { type: Number, default: 0, min: 0 },
  postedQty: { type: Number, default: 0, min: 0 },
  sourceUnit: { type: String, required: true },
  inventoryUnit: { type: String, default: '' },
  conversionFactor: { type: Number, default: 1, min: 0.000000001 },
  movementId: { type: mongoose.Schema.Types.ObjectId, ref: 'StockMovement', default: null },
  notes: { type: String, default: '' }
}, { timestamps: true });

goodsReceiptItemSchema.index(
  { goodsReceiptId: 1, 'source.externalReceiptItemId': 1 },
  { unique: true }
);
goodsReceiptItemSchema.index({ 'source.externalPurchaseItemId': 1, goodsReceiptId: 1 });

export default mongoose.model('GoodsReceiptItem', goodsReceiptItemSchema);
