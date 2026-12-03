import mongoose from 'mongoose';

const prepInputSchema = new mongoose.Schema({
  productId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Product',
    required: true
  },
  quantity: { type: Number, required: true, min: 0.000000001 },
  unit: { type: String, required: true, trim: true }
}, { _id: false });

const prepDefinitionSchema = new mongoose.Schema({
  code: { type: String, required: true, trim: true, uppercase: true },
  name: { type: String, required: true, trim: true },
  outletId: { type: mongoose.Schema.Types.ObjectId, ref: 'Outlet', required: true },
  inputIngredients: { type: [prepInputSchema], required: true },
  outputProductId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Product',
    required: true
  },
  standardOutputQuantity: { type: Number, required: true, min: 0.000000001 },
  outputUnit: { type: String, required: true, trim: true },
  portionQuantity: { type: Number, required: true, min: 0.000000001 },
  portionUnit: { type: String, required: true, trim: true },
  yieldTolerancePercent: { type: Number, default: 10, min: 0, max: 100 },
  shelfLifeHours: { type: Number, required: true, min: 0.000000001 },
  storageTemperatureC: { type: Number, default: null },
  storageInstructions: { type: String, trim: true, default: '' },
  labelMode: { type: String, enum: ['PER_UNIT'], default: 'PER_UNIT', required: true },
  isActive: { type: Boolean, default: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
}, { timestamps: true });

prepDefinitionSchema.index({ outletId: 1, code: 1 }, { unique: true });
prepDefinitionSchema.index(
  { outletId: 1, outputProductId: 1 },
  { unique: true, partialFilterExpression: { isActive: true } }
);

prepDefinitionSchema.pre('validate', function (next) {
  if (!this.inputIngredients?.length) {
    this.invalidate('inputIngredients', 'At least one raw ingredient is required');
  }
  next();
});

export default mongoose.model('PrepDefinition', prepDefinitionSchema);
