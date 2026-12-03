import mongoose from 'mongoose';

const productStockSchema = new mongoose.Schema({
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  category: { type: String }, // kategori utama
  currentStock: { type: Number, default: 0, min: 0 },
  minStock: { type: Number, default: 0, min: 0 },
  warehouse: {
  type: mongoose.Schema.Types.ObjectId,
  ref: 'Warehouse',
  required: true
  },

  movements: [{
  quantity: { type: Number, required: true },
  type: { type: String, enum: ['in','out','adjustment','transfer'], required: true },
  referenceId: { type: mongoose.Schema.Types.ObjectId, default: null },
  referenceType: { type: String, default: '' },
  movementType: { type: String, default: '' },
  reason: { type: String, trim: true, default: '' },
  idempotencyKey: { type: String, trim: true, default: '' },
  menuItemId: { type: mongoose.Schema.Types.ObjectId, ref: 'MenuItem', default: null },
  orderItemId: { type: mongoose.Schema.Types.ObjectId, default: null },
  prepBatchId: { type: mongoose.Schema.Types.ObjectId, ref: 'PrepBatch', default: null },
  prepUnitId: { type: mongoose.Schema.Types.ObjectId, ref: 'PrepUnit', default: null },
  inventoryLotId: { type: mongoose.Schema.Types.ObjectId, ref: 'InventoryLot', default: null },
  notes: String,
  sourceWarehouse: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse' },     // untuk out/transfer
  destinationWarehouse: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse' },// untuk in/transfer
  handledBy: String,
  date: { type: Date, default: Date.now },
  status: { type: String, enum: ['complete', 'partial', 'skipped_no_stock'] }
  }]

}, {
  timestamps: true,
  optimisticConcurrency: true,
  versionKey: 'version'
});

productStockSchema.index({ productId: 1, warehouse: 1 }, { unique: true });
// Index tambahan
productStockSchema.index({ 'movements': 1 });

// Middleware untuk validasi
productStockSchema.pre('save', function(next) {
  if (this.isNew && this.currentStock < 0) {
    throw new Error('Stok awal tidak boleh negatif');
  }
  next();
});

const ProductStock = mongoose.model('ProductStock', productStockSchema);
export default ProductStock;