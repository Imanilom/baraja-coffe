import mongoose from 'mongoose';

const inventoryLotSchema = new mongoose.Schema({
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  warehouseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', required: true },
  outletId: { type: mongoose.Schema.Types.ObjectId, ref: 'Outlet', default: null },
  sourceType: {
    type: String,
    enum: ['GOODS_RECEIPT', 'OPENING_UNTRACKED'],
    required: true
  },
  sourceId: { type: mongoose.Schema.Types.ObjectId, default: null },
  sourceItemId: { type: mongoose.Schema.Types.ObjectId, default: null },
  externalReceiptId: { type: String, trim: true, default: '' },
  unit: { type: String, required: true, trim: true },
  receivedQuantity: { type: Number, required: true, min: 0 },
  availableQuantity: { type: Number, required: true, min: 0 },
  receivedAt: { type: Date, required: true, default: Date.now },
  expiresAt: { type: Date, default: null },
  status: {
    type: String,
    enum: ['ACTIVE', 'QUARANTINED', 'DEPLETED', 'CLOSED'],
    default: 'ACTIVE',
    required: true
  },
  notes: { type: String, trim: true, default: '' }
}, { timestamps: true });

inventoryLotSchema.index({ productId: 1, warehouseId: 1, status: 1, expiresAt: 1, receivedAt: 1 });
inventoryLotSchema.index(
  { sourceType: 1, sourceId: 1, sourceItemId: 1 },
  {
    unique: true,
    partialFilterExpression: { sourceType: 'GOODS_RECEIPT' }
  }
);

inventoryLotSchema.pre('validate', function (next) {
  if (this.availableQuantity > this.receivedQuantity) {
    this.invalidate('availableQuantity', 'Available quantity cannot exceed received quantity');
  }
  if (this.sourceType === 'GOODS_RECEIPT' && (!this.sourceId || !this.sourceItemId)) {
    this.invalidate('sourceId', 'Goods receipt lots require receipt and receipt item references');
  }
  next();
});

export default mongoose.model('InventoryLot', inventoryLotSchema);
