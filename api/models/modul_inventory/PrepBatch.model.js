import mongoose from 'mongoose';

const prepBatchInputSchema = new mongoose.Schema({
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  inventoryLotId: { type: mongoose.Schema.Types.ObjectId, ref: 'InventoryLot', default: null },
  goodsReceiptItemId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'GoodsReceiptItem',
    default: null
  },
  quantity: { type: Number, required: true, min: 0.000000001 },
  unit: { type: String, required: true, trim: true }
}, { _id: false });

const prepBatchSchema = new mongoose.Schema({
  batchNumber: { type: String, required: true, unique: true, trim: true },
  prepDefinitionId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'PrepDefinition',
    required: true
  },
  outletId: { type: mongoose.Schema.Types.ObjectId, ref: 'Outlet', required: true },
  warehouseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', required: true },
  status: {
    type: String,
    enum: ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'POSTED', 'REJECTED', 'CANCELLED'],
    default: 'DRAFT',
    required: true
  },
  inputs: { type: [prepBatchInputSchema], required: true },
  standardOutputQuantity: { type: Number, required: true, min: 0.000000001 },
  actualOutputQuantity: { type: Number, default: null, min: 0 },
  outputUnit: { type: String, required: true, trim: true },
  expectedUnitCount: { type: Number, default: 0, min: 0 },
  actualUnitCount: { type: Number, default: 0, min: 0 },
  yieldVariancePercent: { type: Number, default: null },
  expiryAt: { type: Date, default: null },
  preparedAt: { type: Date, required: true, default: Date.now },
  preparedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  approvedAt: { type: Date, default: null },
  approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  postedAt: { type: Date, default: null },
  postedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  rejectionReason: { type: String, trim: true, default: '' },
  movementIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'StockMovement' }],
  notes: { type: String, trim: true, default: '' }
}, { timestamps: true });

prepBatchSchema.index({ outletId:  1, status: 1, preparedAt: -1 });
prepBatchSchema.index({ warehouseId: 1, preparedAt: -1 });
prepBatchSchema.index({ prepDefinitionId: 1, preparedAt: -1 });

prepBatchSchema.pre('validate', function (next) {
  if (!this.inputs?.length) {
    this.invalidate('inputs', 'At least one input lot or ingredient is required');
  }
  next();
});

export default mongoose.model('PrepBatch', prepBatchSchema);
