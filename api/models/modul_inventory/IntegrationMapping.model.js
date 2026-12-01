import mongoose from 'mongoose';

const integrationMappingSchema = new mongoose.Schema({
  sourceSystem: {
    type: String,
    required: true,
    enum: ['BARAJA_STORE']
  },
  entityType: {
    type: String,
    required: true,
    enum: ['PRODUCT', 'WAREHOUSE', 'SUPPLIER', 'UNIT']
  },
  externalId: { type: String, required: true, trim: true },
  internalId: {
    type: mongoose.Schema.Types.ObjectId,
    required: function () { return this.entityType !== 'UNIT'; }
  },
  sourceUnit: { type: String, trim: true, default: '' },
  conversionFactor: { type: Number, min: 0.000000001, default: 1 },
  inventoryUnit: { type: String, trim: true, default: '' },
  isActive: { type: Boolean, default: true }
}, { timestamps: true });

integrationMappingSchema.index(
  { sourceSystem: 1, entityType: 1, externalId: 1 },
  { unique: true }
);
integrationMappingSchema.index({ entityType: 1, internalId: 1 });

export default mongoose.model('IntegrationMapping', integrationMappingSchema);
