import mongoose from 'mongoose';

const integrationOutboxEventSchema = new mongoose.Schema({
  eventId: { type: String, required: true, unique: true },
  eventType: { type: String, required: true },
  goodsReceiptId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'GoodsReceipt',
    required: true
  },
  payload: { type: mongoose.Schema.Types.Mixed, required: true },
  status: {
    type: String,
    enum: ['pending', 'processing', 'delivered', 'failed'],
    default: 'pending'
  },
  attempts: { type: Number, default: 0, min: 0 },
  nextAttemptAt: { type: Date, default: Date.now },
  leaseUntil: Date,
  lastError: { type: String, default: '' },
  deliveredAt: Date
}, { timestamps: true });

integrationOutboxEventSchema.index({ status: 1, nextAttemptAt: 1 });
integrationOutboxEventSchema.index({ goodsReceiptId: 1, createdAt: -1 });

export default mongoose.model('IntegrationOutboxEvent', integrationOutboxEventSchema);
