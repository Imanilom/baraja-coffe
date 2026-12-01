import mongoose from 'mongoose';

const ingredientSchema = new mongoose.Schema({
  productId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Product',
    default: null
  },
  productName: { type: String, trim: true, default: '' },
  productSku: { type: String, trim: true, default: '' },
  quantity: { type: Number, min: 0, default: null },
  unit: { type: String, trim: true, default: '' }
}, { _id: true });

const recipeMixSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  nameKey: { type: String, required: true, unique: true, trim: true, lowercase: true },
  outputQuantity: { type: Number, min: 0, default: null },
  outputUnit: { type: String, trim: true, default: '' },
  ingredients: { type: [ingredientSchema], default: [] },
  draftErrors: { type: [String], default: [] },
  isDraft: { type: Boolean, default: true }
}, { timestamps: true });

const RecipeMix = mongoose.model('RecipeMix', recipeMixSchema);
export default RecipeMix;
