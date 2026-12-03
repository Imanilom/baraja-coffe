import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Product from '../models/modul_market/Product.model.js';
import { Outlet } from '../models/Outlet.model.js';
import Role from '../models/Role.model.js';
import PrepDefinition from '../models/modul_inventory/PrepDefinition.model.js';
import PrepBatch from '../models/modul_inventory/PrepBatch.model.js';
import PrepUnit from '../models/modul_inventory/PrepUnit.model.js';
import InventoryLot from '../models/modul_inventory/InventoryLot.model.js';
import PrepAuditEvent from '../models/modul_inventory/PrepAuditEvent.model.js';
import PrepScanAttempt from '../models/modul_inventory/PrepScanAttempt.model.js';
import StockMovement from '../models/modul_menu/StockMovement.model.js';
import { getRequiredPrepUnitCount } from '../utils/prepUnitRequirements.js';
import { backfillPrepTrackingFoundation } from '../scripts/migrate-prep-tracking-foundation.js';

const database = await MongoMemoryServer.create();

try {
  await mongoose.connect(database.getUri());

  const product = new Product({
    sku: 'PREP-FOUNDATION-TEST',
    name: 'Prep foundation test',
    category: 'food',
    unit: 'kg',
    recipeUnit: 'portion',
    recipeConversionFactor: 8
  });
  assert.equal(product.trackingMode, 'NONE');

  const outlet = new Outlet({
    name: 'Prep test outlet',
    address: 'Test address',
    city: 'Test city',
    location: 'Test location',
    contactNumber: '0000000000'
  });
  assert.equal(outlet.prepTracking.enabled, false);

  const invalidProduct = new Product({
    sku: 'PREP-INVALID-MODE',
    name: 'Invalid mode',
    category: 'food',
    unit: 'kg',
    trackingMode: 'INVALID'
  });
  assert.ok(invalidProduct.validateSync().errors.trackingMode);

  const outletId = new mongoose.Types.ObjectId();
  const productId = new mongoose.Types.ObjectId();
  const warehouseId = new mongoose.Types.ObjectId();
  const userId = new mongoose.Types.ObjectId();
  const definition = new PrepDefinition({
    code: 'PREP-TEST',
    name: 'Prep test',
    outletId,
    inputIngredients: [{ productId, quantity: 1, unit: 'kg' }],
    outputProductId: new mongoose.Types.ObjectId(),
    standardOutputQuantity: 0.8,
    outputUnit: 'kg',
    portionQuantity: 0.2,
    portionUnit: 'kg',
    shelfLifeHours: 24
  });
  await definition.validate();
  assert.equal(definition.yieldTolerancePercent, 10);
  assert.equal(definition.labelMode, 'PER_UNIT');

  const batch = new PrepBatch({
    batchNumber: 'PB-TEST-1',
    prepDefinitionId: definition._id,
    outletId,
    warehouseId,
    inputs: [{ productId, quantity: 1, unit: 'kg' }],
    standardOutputQuantity: 0.8,
    outputUnit: 'kg',
    preparedBy: userId
  });
  await batch.validate();
  assert.equal(batch.status, 'DRAFT');

  const unit = new PrepUnit({
    prepBatchId: batch._id,
    prepDefinitionId: definition._id,
    productId: definition.outputProductId,
    outletId,
    warehouseId,
    portionQuantity: 0.2,
    portionUnit: 'kg',
    expiryAt: new Date(Date.now() + 60_000)
  });
  await unit.validate();
  assert.ok(unit.unitId);
  assert.equal(unit.status, 'LABEL_PENDING');

  const lot = new InventoryLot({
    productId,
    warehouseId,
    sourceType: 'OPENING_UNTRACKED',
    unit: 'kg',
    receivedQuantity: 3,
    availableQuantity: 3
  });
  await lot.validate();

  const scanAttempt = new PrepScanAttempt({
    idempotencyKey: 'scan-test-1',
    qrTokenHash: 'opaque-token-hash',
    orderId: new mongoose.Types.ObjectId(),
    orderItemId: new mongoose.Types.ObjectId(),
    outletId,
    deviceId: 'device-test',
    scannedAt: new Date()
  });
  await scanAttempt.validate();
  assert.equal(scanAttempt.status, 'PENDING_SYNC');

  const role = new Role({
    name: 'prep-test-role',
    permissions: ['prep.create', 'prep.approve', 'prep.consume']
  });
  await role.validate();

  const movement = new StockMovement({
    productId,
    quantity: 0.2,
    type: 'out',
    referenceId: new mongoose.Types.ObjectId(),
    referenceType: 'Order',
    movementType: 'SALE_PREP_CONSUMPTION',
    direction: 'OUT',
    idempotencyKey: 'prep-consumption-test-1'
  });
  await movement.validate();

  assert.equal(
    getRequiredPrepUnitCount({
      recipeQuantity: 4,
      recipeUnit: 'portion',
      product: { _id: productId, unit: 'kg', recipeUnit: 'portion', recipeConversionFactor: 8 },
      portionQuantity: 0.25,
      menuQuantity: 3
    }),
    6
  );
  assert.throws(
    () => getRequiredPrepUnitCount({
      recipeQuantity: 2,
      recipeUnit: 'portion',
      product: { _id: productId, unit: 'kg', recipeUnit: 'portion', recipeConversionFactor: 8 },
      portionQuantity: 0.3
    }),
    /whole number/
  );
  assert.throws(
    () => getRequiredPrepUnitCount({
      recipeQuantity: 1,
      recipeUnit: 'litre',
      product: { _id: productId, unit: 'kg', recipeUnit: 'portion', recipeConversionFactor: 8 },
      portionQuantity: 0.25
    }),
    /incompatible/
  );

  await assert.rejects(
    PrepAuditEvent.updateOne({}, { $set: { reason: 'mutated' } }).exec(),
    /append-only/
  );
  await assert.rejects(
    PrepAuditEvent.deleteMany({}).exec(),
    /append-only/
  );

  await Product.collection.insertOne({
    sku: 'PREP-LEGACY-MIGRATION',
    name: 'Legacy product',
    category: 'food',
    unit: 'kg'
  });
  await Product.collection.insertOne({
    sku: 'PREP-UNIT-MIGRATION',
    name: 'Configured product',
    category: 'food',
    unit: 'kg',
    trackingMode: 'UNIT'
  });
  await Outlet.collection.insertOne({
    name: 'Legacy outlet',
    address: 'Test address',
    city: 'Test city',
    location: 'Test location',
    contactNumber: '0000000000'
  });
  await Outlet.collection.insertOne({
    name: 'Enabled outlet',
    address: 'Test address',
    city: 'Test city',
    location: 'Test location',
    contactNumber: '0000000001',
    prepTracking: { enabled: true }
  });
  await Outlet.collection.insertOne({
    name: 'Partial outlet config',
    address: 'Test address',
    city: 'Test city',
    location: 'Test location',
    contactNumber: '0000000002',
    prepTracking: { otherSetting: true }
  });

  const firstMigration = await backfillPrepTrackingFoundation();
  assert.equal(firstMigration.productsUpdated, 1);
  assert.equal(firstMigration.outletsUpdated, 2);
  const secondMigration = await backfillPrepTrackingFoundation();
  assert.deepEqual(secondMigration, { productsUpdated: 0, outletsUpdated: 0 });

  const migratedLegacyProduct = await Product.collection.findOne({ sku: 'PREP-LEGACY-MIGRATION' });
  const configuredProduct = await Product.collection.findOne({ sku: 'PREP-UNIT-MIGRATION' });
  const migratedLegacyOutlet = await Outlet.collection.findOne({ name: 'Legacy outlet' });
  const enabledOutlet = await Outlet.collection.findOne({ name: 'Enabled outlet' });
  const partialOutlet = await Outlet.collection.findOne({ name: 'Partial outlet config' });
  assert.equal(migratedLegacyProduct.trackingMode, 'NONE');
  assert.equal(configuredProduct.trackingMode, 'UNIT');
  assert.deepEqual(migratedLegacyOutlet.prepTracking, { enabled: false });
  assert.deepEqual(enabledOutlet.prepTracking, { enabled: true });
  assert.deepEqual(partialOutlet.prepTracking, { otherSetting: true, enabled: false });

  console.log('Prep tracking foundation checks passed');
} finally {
  await mongoose.disconnect();
  await database.stop();
}
