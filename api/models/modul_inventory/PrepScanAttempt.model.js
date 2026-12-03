import mongoose from 'mongoose';

const prepScanAttemptSchema = new mongoose.Schema({
  idempotencyKey: { type: String, required: true, trim: true },
  prepUnitId: { type: mongoose.Schema.Types.ObjectId, ref: 'PrepUnit', default: null },
  labelVersion: { type: Number, required: true, min: 1, default: 1 },
  qrTokenHash: { type: String, required: true, trim: true },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
  orderItemId: { type: mongoose.Schema.Types.ObjectId, required: true },
  outletId: { type: mongoose.Schema.Types.ObjectId, ref: 'Outlet', required: true },
  deviceId: { type: String, required: true, trim: true },
  actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  scannedAt: { type: Date, required: true },
  receivedAt: { type: Date, default: Date.now, required: true },
  status: {
    type: String,
    enum: ['PENDING_SYNC', 'PROCESSING', 'SYNCED', 'REJECTED'],
    default: 'PENDING_SYNC',
    required: true
  },
  resultCode: { type: String, trim: true, default: '' },
  resultMessage: { type: String, trim: true, default: '' },
  processedAt: { type: Date, default: null }
}, { timestamps: true });

prepScanAttemptSchema.index({ idempotencyKey: 1 }, { unique: true });
prepScanAttemptSchema.index({ outletId: 1, status: 1, receivedAt: 1 });
prepScanAttemptSchema.index({ orderId: 1, orderItemId: 1, status: 1 });

export default mongoose.model('PrepScanAttempt', prepScanAttemptSchema);
