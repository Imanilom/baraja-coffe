import mongoose from 'mongoose';

const historySchema = new mongoose.Schema({
  action: { type: String, required: true },
  performedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  notes: { type: String, default: '' },
  at: { type: Date, default: Date.now }
}, { _id: false });

const goodsReceiptSchema = new mongoose.Schema({
  receiptNumber: { type: String, required: true, unique: true },
  source: {
    system: { type: String, required: true, enum: ['BARAJA_STORE'] },
    externalReceiptId: { type: String, required: true },
    externalMarketlistId: { type: String, required: true },
    externalSupplierId: { type: String, default: '' },
    supplierId: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', default: null },
    externalPurchaseIds: { type: [String], default: [] }
  },
  status: {
    type: String,
    enum: [
      'submitted',
      'verified',
      'pending_approval',
      'approved',
      'posted',
      'rejected',
      'cancelled',
      'reversed'
    ],
    default: 'submitted'
  },
  receivedAt: { type: Date, required: true },
  submittedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  postedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  approvedAt: Date,
  postedAt: Date,
  rejectionReason: { type: String, default: '' },
  notes: { type: String, default: '' },
  history: { type: [historySchema], default: [] }
}, { timestamps: true });

goodsReceiptSchema.index(
  { 'source.system': 1, 'source.externalReceiptId': 1 },
  { unique: true }
);
goodsReceiptSchema.index({ status: 1, receivedAt: -1 });

export default mongoose.model('GoodsReceipt', goodsReceiptSchema);
