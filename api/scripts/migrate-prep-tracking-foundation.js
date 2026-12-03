import mongoose from 'mongoose';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import Product from '../models/modul_market/Product.model.js';
import { Outlet } from '../models/Outlet.model.js';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.resolve(scriptDirectory, '../..');
const envPath = path.join(rootDirectory, '.env');

if (fs.existsSync(envPath)) {
  dotenv.config({ path: envPath });
}

export async function backfillPrepTrackingFoundation({
  ProductModel = Product,
  OutletModel = Outlet
} = {}) {
  const [products, missingOutletFlags, incompleteOutletFlags, nullOutletFlags] = await Promise.all([
    ProductModel.updateMany(
      { $or: [{ trackingMode: { $exists: false } }, { trackingMode: null }] },
      { $set: { trackingMode: 'NONE' } }
    ),
    OutletModel.updateMany(
      { prepTracking: { $exists: false } },
      { $set: { prepTracking: { enabled: false } } }
    ),
    OutletModel.updateMany(
      {
        prepTracking: { $type: 'object' },
        'prepTracking.enabled': { $exists: false }
      },
      { $set: { 'prepTracking.enabled': false } }
    ),
    OutletModel.updateMany(
      { 'prepTracking.enabled': { $type: 'null' } },
      { $set: { 'prepTracking.enabled': false } }
    )
  ]);

  return {
    productsUpdated: products.modifiedCount,
    outletsUpdated: missingOutletFlags.modifiedCount +
      incompleteOutletFlags.modifiedCount +
      nullOutletFlags.modifiedCount
  };
}

async function runMigration() {
  const mongoUri = process.env.MONGO || process.env.MONGODB_URI;
  if (!mongoUri) {
    throw new Error('MONGO or MONGODB_URI must be configured before running this migration');
  }

  await mongoose.connect(mongoUri);
  try {
    const result = await backfillPrepTrackingFoundation();
    const [productsMissingMode, outletsMissingFlag] = await Promise.all([
      Product.countDocuments({ $or: [{ trackingMode: { $exists: false } }, { trackingMode: null }] }),
      Outlet.countDocuments({
        $or: [
          { 'prepTracking.enabled': { $exists: false } },
          { 'prepTracking.enabled': { $type: 'null' } }
        ]
      })
    ]);

    if (productsMissingMode || outletsMissingFlag) {
      throw new Error('Prep tracking foundation migration verification failed');
    }

    console.log('Prep tracking foundation migration completed', result);
  } finally {
    await mongoose.disconnect();
  }
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === fileURLToPath(import.meta.url)) {
  runMigration().catch((error) => {
    console.error('Prep tracking foundation migration failed:', error.message);
    process.exitCode = 1;
  });
}
