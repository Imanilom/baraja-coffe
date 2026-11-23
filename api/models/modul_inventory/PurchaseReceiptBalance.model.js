import mongoose from 'mongoose';

const purchaseReceiptBalanceSchema = new mongoose.Schema({
  sourceSystem: { type: String, required: true, enum: ['BARAJA_STORE'] },
  externalPurchaseItemId: { type: String, required: true },
  purchasedQty: { type: Number, required: true, min: 0 },
  historicalReceivedQty: { type: Number, default: 0, min: 0 },
  reservedQty: { type: Number, default: 0, min: 0 },
  postedQty: { type: Number, default: 0, min: 0 }
}, { timestamps: true });

purchaseReceiptBalanceSchema.index(
  { sourceSystem: 1, externalPurchaseItemId: 1 },
  { unique: true }
);

export default mongoose.model('PurchaseReceiptBalance', purchaseReceiptBalanceSchema);
