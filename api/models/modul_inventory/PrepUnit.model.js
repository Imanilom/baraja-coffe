import mongoose from 'mongoose';
import { randomUUID } from 'crypto';

const prepUnitSchema = new mongoose.Schema({
  unitId: { type: String, required: true, unique: true, default: randomUUID },
  prepBatchId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'PrepBatch',
    required: true
  },
  prepDefinitionId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'PrepDefinition',
    required: true
  },
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  outletId: { type: mongoose.Schema.Types.ObjectId, ref: 'Outlet', required: true },
  warehouseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', required: true },
  portionQuantity: { type: Number, required: true, min: 0.000000001, immutable: true },
  portionUnit: { type: String, required: true, trim: true, immutable: true },
  status: {
    type: String,
    enum: [
      'LABEL_PENDING',
      'IN_STOCK',
      'RESERVED',
      'PENDING_SYNC',
      'CONSUMED',
      'WASTED',
      'EXPIRED',
      'QUARANTINED',
      'VOID'
    ],
    default: 'LABEL_PENDING',
    required: true
  },
  expiryAt: { type: Date, required: true },
  labelVersion: { type: Number, default: 1, min: 1 },
  labelKeyId: { type: String, trim: true, default: '' },
  printCount: { type: Number, default: 0, min: 0 },
  lastPrintedAt: { type: Date, default: null },
  lastPrintReason: { type: String, trim: true, default: '' },
  consumedAt: { type: Date, default: null },
  consumedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
  orderItemId: { type: mongoose.Schema.Types.ObjectId, default: null },
  stockMovementId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'StockMovement',
    default: null
  },
  terminalReason: { type: String, trim: true, default: '' }
}, { timestamps: true });

prepUnitSchema.index({ productId: 1, warehouseId: 1, status: 1, expiryAt: 1 });
prepUnitSchema.index({ prepBatchId: 1, status: 1 });
prepUnitSchema.index({ orderId: 1, orderItemId: 1 });

export default mongoose.model('PrepUnit', prepUnitSchema);
