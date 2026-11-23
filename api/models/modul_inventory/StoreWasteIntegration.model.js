import mongoose from 'mongoose';

const storeWasteIntegrationSchema = new mongoose.Schema({
  sourceSystem: { type: String, required: true, enum: ['BARAJA_STORE'] },
  externalWasteId: { type: String, required: true },
  eventId: { type: String, required: true },
  payloadHash: { type: String, required: true },
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  warehouseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', required: true },
  quantity: { type: Number, required: true, min: 0 },
  unit: { type: String, required: true },
  movementId: { type: mongoose.Schema.Types.ObjectId, ref: 'StockMovement', default: null },
  stockBalance: { type: Number, required: true, min: 0 },
  status: { type: String, enum: ['posted'], default: 'posted' }
}, { timestamps: true });

storeWasteIntegrationSchema.index({ sourceSystem: 1, externalWasteId: 1 }, { unique: true });
storeWasteIntegrationSchema.index({ eventId: 1 }, { unique: true });

export default mongoose.model('StoreWasteIntegration', storeWasteIntegrationSchema);
