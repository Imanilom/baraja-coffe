import mongoose from 'mongoose';

const prepAuditEventSchema = new mongoose.Schema({
  eventType: {
    type: String,
    enum: [
      'BATCH_CREATED',
      'BATCH_APPROVED',
      'BATCH_REJECTED',
      'BATCH_POSTED',
      'LABEL_PRINTED',
      'LABEL_REPRINTED',
      'SCAN_ACCEPTED',
      'SCAN_REJECTED',
      'UNIT_WASTED',
      'UNIT_EXPIRED',
      'UNIT_VOIDED',
      'OVERRIDE',
      'OPNAME_STARTED',
      'OPNAME_CLOSED',
      'REVIEW_RESOLVED'
    ],
    required: true
  },
  outletId: { type: mongoose.Schema.Types.ObjectId, ref: 'Outlet', required: true },
  actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  deviceId: { type: String, trim: true, default: '' },
  ip: { type: String, trim: true, default: '' },
  prepBatchId: { type: mongoose.Schema.Types.ObjectId, ref: 'PrepBatch', default: null },
  prepUnitId: { type: mongoose.Schema.Types.ObjectId, ref: 'PrepUnit', default: null },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null },
  orderItemId: { type: mongoose.Schema.Types.ObjectId, default: null },
  reason: { type: String, trim: true, default: '' },
  metadata: { type: mongoose.Schema.Types.Mixed, default: () => ({}) }
}, { timestamps: { createdAt: true, updatedAt: false } });

prepAuditEventSchema.index({ outletId: 1, createdAt: -1 });
prepAuditEventSchema.index({ prepUnitId: 1, createdAt: 1 });
prepAuditEventSchema.index({ prepBatchId: 1, createdAt: 1 });
prepAuditEventSchema.index({ orderId: 1, orderItemId: 1, createdAt: 1 });

prepAuditEventSchema.pre('save', function (next) {
  if (!this.isNew) return next(new Error('Prep audit events are append-only'));
  next();
});

for (const operation of [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'replaceOne',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
  'findOneAndReplace'
]) {
  prepAuditEventSchema.pre(operation, function (next) {
    next(new Error('Prep audit events are append-only'));
  });
}

export default mongoose.model('PrepAuditEvent', prepAuditEventSchema);
