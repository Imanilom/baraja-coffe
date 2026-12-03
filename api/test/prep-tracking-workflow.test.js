import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Outlet } from '../models/Outlet.model.js';
import Product from '../models/modul_market/Product.model.js';
import Warehouse from '../models/modul_market/Warehouse.model.js';
import { MenuItem } from '../models/MenuItem.model.js';
import PrepBatch from '../models/modul_inventory/PrepBatch.model.js';
import PrepDefinition from '../models/modul_inventory/PrepDefinition.model.js';
import PrepUnit from '../models/modul_inventory/PrepUnit.model.js';
import ProductStock from '../models/modul_menu/ProductStock.model.js';
import MenuStock from '../models/modul_menu/MenuStock.model.js';
import Recipe from '../models/modul_menu/Recipe.model.js';
import StockMovement from '../models/modul_menu/StockMovement.model.js';
import { Order } from '../models/order.model.js';
import {
  approvePrepBatch,
  createPrepBatch,
  createPrepDefinition,
  createPrepQrToken,
  createPrepScanAttempt,
  processPrepInventoryJob,
  submitPrepBatch
} from '../services/prepTracking.service.js';
import { updateInventoryHandler } from '../workers/handlers/updateInventoryHandler.js';

const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
process.env.PREP_QR_SECRET = 'prep-tracking-test-secret-with-at-least-32-characters';

try {
  await mongoose.connect(replSet.getUri());
  const [outlet, warehouse, inputProduct, outputProduct] = await Promise.all([
    Outlet.create({
      name: 'Prep workflow outlet',
      address: 'Test address',
      city: 'Test city',
      location: 'Test location',
      contactNumber: '0000000000',
      prepTracking: { enabled: true }
    }),
    Warehouse.create({ code: 'prep-workflow', name: 'Prep workflow', type: 'department' }),
    Product.create({
      sku: 'PREP-WORKFLOW-INPUT',
      name: 'Prep workflow input',
      category: 'food',
      unit: 'kg'
    }),
    Product.create({
      sku: 'PREP-WORKFLOW-OUTPUT',
      name: 'Prep workflow output',
      category: 'food',
      unit: 'kg',
      recipeUnit: 'kg',
      trackingMode: 'UNIT'
    })
  ]);
  const user = { _id: new mongoose.Types.ObjectId(), role: { name: 'admin' }, outlet: [] };
  await ProductStock.create({
    productId: inputProduct._id,
    warehouse: warehouse._id,
    category: inputProduct.category,
    currentStock: 5
  });

  const definition = await createPrepDefinition({
    outletId: outlet._id,
    user,
    body: {
      code: 'PREP-WORKFLOW',
      name: 'Prep workflow',
      inputIngredients: [{ productId: inputProduct._id, quantity: 0.5, unit: 'kg' }],
      outputProductId: outputProduct._id,
      standardOutputQuantity: 0.5,
      outputUnit: 'kg',
      portionQuantity: 0.25,
      portionUnit: 'kg',
      shelfLifeHours: 24
    }
  });
  const batch = await createPrepBatch({
    outletId: outlet._id,
    user,
    body: {
      batchNumber: 'PREP-WORKFLOW-1',
      prepDefinitionId: definition._id,
      warehouseId: warehouse._id
    }
  });
  await submitPrepBatch({
    batchId: batch._id,
    user,
    body: { actualOutputQuantity: 0.5 }
  });
  await approvePrepBatch({ batchId: batch._id, user, decision: 'approve' });
  const posted = await processPrepInventoryJob({
    action: 'post_batch',
    batchId: batch._id.toString()
  });
  assert.equal(posted.status, 'POSTED');
  assert.equal(posted.unitCount, 2);
  assert.equal((await PrepBatch.findById(batch._id)).status, 'POSTED');
  assert.equal(
    (await ProductStock.findOne({ productId: inputProduct._id, warehouse: warehouse._id })).currentStock,
    4.5
  );
  assert.equal(
    (await ProductStock.findOne({ productId: outputProduct._id, warehouse: warehouse._id })).currentStock,
    0.5
  );
  await processPrepInventoryJob({
    action: 'post_batch',
    batchId: batch._id.toString()
  });
  assert.equal(await StockMovement.countDocuments({ referenceId: batch._id }), 2);

  const menuItemId = new mongoose.Types.ObjectId();
  await MenuItem.create({
    _id: menuItemId,
    name: 'Prep workflow menu',
    price: 100,
    workstation: 'kitchen'
  });
  await MenuStock.create({
    menuItemId,
    warehouseId: warehouse._id,
    currentStock: 2,
    calculatedStock: 2
  });
  await Recipe.create({
    menuItemId,
    baseIngredients: [{
      productId: outputProduct._id,
      productName: outputProduct.name,
      quantity: 0.25,
      unit: 'kg'
    }]
  });
  const order = await Order.create({
    order_id: 'PREP-WORKFLOW-ORDER',
    orderType: 'Take Away',
    source: 'Cashier',
    totalBeforeDiscount: 0,
    totalAfterDiscount: 0,
    grandTotal: 0,
    status: 'OnProcess',
    items: [{
      menuItem: menuItemId,
      menuItemData: { name: 'Prep menu item' },
      quantity: 1,
      outletId: outlet._id
    }]
  });
  await updateInventoryHandler({
    orderId: order._id.toString(),
    items: [{ menuItem: menuItemId.toString(), quantity: 1 }],
    outletId: outlet._id.toString(),
    handledBy: 'prep-workflow-test'
  });
  assert.equal(
    (await ProductStock.findOne({ productId: outputProduct._id, warehouse: warehouse._id })).currentStock,
    0.5
  );
  const units = await PrepUnit.find({ prepBatchId: batch._id });
  const scanInput = {
    token: createPrepQrToken(units[0]._id.toString()),
    orderId: order._id.toString(),
    orderItemId: order.items[0]._id.toString(),
    outletId: outlet._id.toString(),
    deviceId: 'prep-workflow-device',
    idempotencyKey: 'prep-workflow-scan-1'
  };
  const queued = await createPrepScanAttempt({
    user,
    body: scanInput,
    queue: {
      getJob: async () => null,
      add: async (_name, _data, options) => ({ id: options.jobId })
    }
  });
  assert.equal(queued.attempt.status, 'PENDING_SYNC');
  const scanResult = await processPrepInventoryJob({
    action: 'process_scan',
    scanAttemptId: queued.attempt._id.toString()
  });
  assert.equal(scanResult.status, 'SYNCED');
  assert.equal((await PrepUnit.findById(units[0]._id)).status, 'CONSUMED');
  assert.equal(
    (await ProductStock.findOne({ productId: outputProduct._id, warehouse: warehouse._id })).currentStock,
    0.25
  );
  assert.equal(
    await StockMovement.countDocuments({ idempotencyKey: `prep-scan-${queued.attempt._id}` }),
    1
  );

  const repeatedUnit = await createPrepScanAttempt({
    user,
    body: { ...scanInput, idempotencyKey: 'prep-workflow-scan-2' },
    queue: {
      getJob: async () => null,
      add: async (_name, _data, options) => ({ id: options.jobId })
    }
  });
  const repeatedResult = await processPrepInventoryJob({
    action: 'process_scan',
    scanAttemptId: repeatedUnit.attempt._id.toString()
  });
  assert.equal(repeatedResult.status, 'REJECTED');
  assert.equal(
    await StockMovement.countDocuments({ idempotencyKey: /^prep-scan-/ }),
    1
  );

  const duplicate = await createPrepScanAttempt({
    user,
    body: scanInput,
    queue: { add: async () => { throw new Error('Duplicate scan must not enqueue again'); } }
  });
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.attempt.status, 'SYNCED');

  await assert.rejects(
    createPrepBatch({
      outletId: outlet._id,
      user,
      body: {
        batchNumber: 'PREP-WORKFLOW-SCALED',
        prepDefinitionId: definition._id,
        warehouseId: warehouse._id,
        outputScale: 2,
        inputs: [{ productId: inputProduct._id, quantity: 0.5, unit: 'kg' }]
      }
    }),
    (error) => error.statusCode === 422
  );
  const scaledBatch = await createPrepBatch({
    outletId: outlet._id,
    user,
    body: {
      batchNumber: 'PREP-WORKFLOW-SCALED',
      prepDefinitionId: definition._id,
      warehouseId: warehouse._id,
      outputScale: 2,
      inputs: [{ productId: inputProduct._id, quantity: 1, unit: 'kg' }]
    }
  });
  assert.equal(scaledBatch.standardOutputQuantity, 1);
  await submitPrepBatch({
    batchId: scaledBatch._id,
    user,
    body: { actualOutputQuantity: 1 }
  });
  await approvePrepBatch({
    batchId: scaledBatch._id,
    user,
    decision: 'approve'
  });
  const scaledPosting = await processPrepInventoryJob({
    action: 'post_batch',
    batchId: scaledBatch._id.toString()
  });
  assert.equal(scaledPosting.status, 'POSTED');
  assert.equal(scaledPosting.unitCount, 4);

  console.log('Prep tracking workflow checks passed');
} finally {
  await mongoose.disconnect();
  await replSet.stop();
}
