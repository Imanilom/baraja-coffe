import mongoose from 'mongoose';

const integrationEventSchema = new mongoose.Schema({
  eventId: { type: String, required: true, unique: true },
  eventType: { type: String, required: true },
  sourceSystem: { type: String, required: true },
  externalReceiptId: { type: String, required: true },
  status: {
    type: String,
    enum: ['received', 'processing', 'processed', 'failed'],
    default: 'received'
  },
  attempts: { type: Number, default: 0, min: 0 },
  leaseUntil: Date,
  lastError: { type: String, default: '' },
  processedAt: Date,
  payloadHash: { type: String, required: true }
}, { timestamps: true });

integrationEventSchema.index({ sourceSystem: 1, externalReceiptId: 1, createdAt: -1 });
integrationEventSchema.index({ status: 1, createdAt: 1 });

export default mongoose.model('IntegrationEvent', integrationEventSchema);
