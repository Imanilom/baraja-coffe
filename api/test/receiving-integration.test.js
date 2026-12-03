import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { randomUUID } from 'crypto';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import GoodsReceipt from '../models/modul_inventory/GoodsReceipt.model.js';
import GoodsReceiptItem from '../models/modul_inventory/GoodsReceiptItem.model.js';
import IntegrationEvent from '../models/modul_inventory/IntegrationEvent.model.js';
import IntegrationMapping from '../models/modul_inventory/IntegrationMapping.model.js';
import IntegrationOutboxEvent from '../models/modul_inventory/IntegrationOutboxEvent.model.js';
import PurchaseReceiptBalance from '../models/modul_inventory/PurchaseReceiptBalance.model.js';
import Product from '../models/modul_market/Product.model.js';
import Warehouse from '../models/modul_market/Warehouse.model.js';
import ProductStock from '../models/modul_menu/ProductStock.model.js';
import StockMovement from '../models/modul_menu/StockMovement.model.js';
import Recipe from '../models/modul_menu/Recipe.model.js';
import RecipeMix from '../models/modul_menu/RecipeMix.model.js';
import { MenuItem } from '../models/MenuItem.model.js';
import { Order } from '../models/order.model.js';
import { getSalesIngredientReconciliation } from '../controllers/salesStockReconciliation.controller.js';
import '../models/user.model.js';
import { calibrateSingleMenuStockForAllWarehouses } from '../jobs/stockCalibration.job.js';
import { updateInventoryHandler } from '../workers/handlers/updateInventoryHandler.js';
import {
  calculateMenuItemStockForWarehouse,
  getDetailedMenuItemStockPerWarehouse
} from '../utils/stockCalculator.js';
import {
  approveGoodsReceipt,
  getGoodsReceipt,
  ingestGoodsReceipt,
  postGoodsReceipt,
  processOneOutboxEvent,
  recordStoreWaste,
  submitGoodsReceiptForApproval,
  verifyGoodsReceipt
} from '../services/receivingIntegration.service.js';
import {
  getStoreInventory,
  getStoreRecipes,
  createStoreRecipeMix,
  deleteStoreRecipeMix,
  saveStoreRecipe,
  syncStoreProductIngredient,
  updateStoreRecipeMix
} from '../services/storeInventoryIntegration.service.js';

const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });

try {
  await mongoose.connect(replSet.getUri());
  const [productA, productB, warehouseA, warehouseB] = await Promise.all([
    Product.create({ sku: 'RCV-TEST-A', name: 'Receiving Test A', category: 'food', unit: 'kg' }),
    Product.create({ sku: 'RCV-TEST-B', name: 'Receiving Test B', category: 'food', unit: 'gram' }),
    Warehouse.create({ code: 'rcv-a', name: 'Receiving Warehouse A', type: 'central' }),
    Warehouse.create({ code: 'rcv-b', name: 'Receiving Warehouse B', type: 'department' })
  ]);
  await IntegrationMapping.create({
    sourceSystem: 'BARAJA_STORE',
    entityType: 'PRODUCT',
    externalId: 'STORE-PRODUCT-A',
    internalId: productA._id
  });

  const payload = {
    event_id: randomUUID(),
    event_type: 'GOODS_RECEIPT_SUBMITTED',
    source_system: 'BARAJA_STORE',
    external_receipt_id: 'STORE-RECEIPT-ROLLBACK-1',
    receipt_number: 'GR-STORE-1',
    external_marketlist_id: 'STORE-ML-1',
    external_purchase_ids: ['STORE-PURCHASE-1'],
    received_at: new Date().toISOString(),
    items: [
      {
        external_receipt_item_id: 'STORE-ITEM-A',
        external_product_id: 'STORE-PRODUCT-A',
        external_purchase_id: 'STORE-PURCHASE-1',
        external_purchase_item_id: 'STORE-PURCHASE-ITEM-A',
        external_marketlist_item_id: 'STORE-ML-ITEM-A',
        external_unit_id: 'STORE-UNIT-KG',
        source_unit: 'kg',
        purchased_qty: 10,
        previously_received_qty: 2,
        received_qty: 8,
        accepted_qty: 7,
        received_waste_qty: 1,
        rejected_qty: 0
      },
      {
        external_receipt_item_id: 'STORE-ITEM-B',
        external_product_id: 'STORE-PRODUCT-B',
        external_purchase_id: 'STORE-PURCHASE-1',
        external_purchase_item_id: 'STORE-PURCHASE-ITEM-B',
        external_marketlist_item_id: 'STORE-ML-ITEM-B',
        external_unit_id: 'STORE-UNIT-KG',
        source_unit: 'kg',
        purchased_qty: 5,
        previously_received_qty: 0,
        received_qty: 5,
        accepted_qty: 5,
        rejected_qty: 0
      },
      {
        external_receipt_item_id: 'STORE-ITEM-BANANA',
        external_product_id: 'STORE-PRODUCT-BANANA',
        external_purchase_id: 'STORE-PURCHASE-1',
        external_purchase_item_id: 'STORE-PURCHASE-ITEM-BANANA',
        external_marketlist_item_id: 'STORE-ML-ITEM-BANANA',
        external_unit_id: 'STORE-UNIT-IKAT',
        source_unit: 'ikat',
        purchased_qty: 1,
        previously_received_qty: 0,
        received_qty: 1,
        accepted_qty: 1,
        rejected_qty: 0
      }
    ]
  };

  await assert.rejects(
    ingestGoodsReceipt(payload),
    (error) => error.statusCode === 422
  );
  assert.equal(await GoodsReceipt.countDocuments(), 0, 'failed imports must roll back the receipt');
  assert.equal(await GoodsReceiptItem.countDocuments(), 0, 'failed imports must roll back all receipt lines');
  assert.equal(await PurchaseReceiptBalance.countDocuments(), 0, 'failed imports must roll back purchase balances');

  await IntegrationMapping.create({
    sourceSystem: 'BARAJA_STORE',
    entityType: 'PRODUCT',
    externalId: 'STORE-PRODUCT-B',
    internalId: productB._id,
    sourceUnit: 'kg',
    inventoryUnit: 'gram',
    conversionFactor: 1000
  });
  const syncedIngredient = await syncStoreProductIngredient({
    store_product_id: 'STORE-PRODUCT-SYNC',
    sku: 'STORE-SYNC-INGREDIENT',
    name: 'Store Synced Ingredient',
    category: 'food',
    unit: 'kg',
    source_unit: 'kg'
  });
  assert.equal(syncedIngredient.created, true);
  const repeatedIngredientSync = await syncStoreProductIngredient({
    store_product_id: 'STORE-PRODUCT-SYNC',
    sku: 'STORE-SYNC-INGREDIENT',
    name: 'Store Synced Ingredient',
    category: 'food',
    unit: 'kg',
    source_unit: 'kg'
  });
  assert.equal(repeatedIngredientSync.created, false);
  assert.equal(repeatedIngredientSync.product_id, syncedIngredient.product_id);
  const syncedMapping = await IntegrationMapping.findOne({
    sourceSystem: 'BARAJA_STORE',
    entityType: 'PRODUCT',
    externalId: 'STORE-PRODUCT-SYNC'
  });
  assert.equal(syncedMapping.internalId.toString(), syncedIngredient.product_id);
  assert.equal(syncedMapping.sourceUnit, 'kg');
  assert.equal(syncedMapping.inventoryUnit, 'kg');
  assert.equal(syncedMapping.conversionFactor, 1);
  const syncedBanana = await syncStoreProductIngredient({
    store_product_id: 'STORE-PRODUCT-BANANA',
    sku: 'STORE-SYNC-BANANA',
    name: 'Pisang',
    category: 'food',
    source_unit: 'ikat',
    inventory_unit: 'gram',
    conversion_factor: 1000
  });
  assert.equal(syncedBanana.created, true);
  assert.equal(syncedBanana.unit, 'gram');
  const bananaProduct = await Product.findById(syncedBanana.product_id);
  assert.equal(bananaProduct.unit, 'gram');
  assert.equal(bananaProduct.recipeUnit, 'gram');
  const bananaMapping = await IntegrationMapping.findOne({
    sourceSystem: 'BARAJA_STORE',
    entityType: 'PRODUCT',
    externalId: 'STORE-PRODUCT-BANANA'
  });
  assert.equal(bananaMapping.sourceUnit, 'ikat');
  assert.equal(bananaMapping.inventoryUnit, 'gram');
  assert.equal(bananaMapping.conversionFactor, 1000);
  await assert.rejects(
    syncStoreProductIngredient({
      store_product_id: 'STORE-PRODUCT-BAD-CONVERSION',
      sku: 'STORE-BAD-CONVERSION',
      name: 'Invalid Conversion',
      category: 'food',
      source_unit: 'ikat',
      inventory_unit: 'gram',
      conversion_factor: 0
    }),
    (error) => error.statusCode === 400
  );
  const imported = await ingestGoodsReceipt(payload);
  assert.equal(imported.duplicate, false);
  const duplicate = await ingestGoodsReceipt(payload);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.receipt._id.toString(), imported.receipt._id.toString());
  assert.equal(await GoodsReceiptItem.countDocuments({ goodsReceiptId: imported.receipt._id }), 3);

  const conflictingPayload = { ...payload, notes: 'changed under same event ID' };
  await assert.rejects(
    ingestGoodsReceipt(conflictingPayload),
    (error) => error.statusCode === 409
  );

  const verifierId = new mongoose.Types.ObjectId();
  const approverId = new mongoose.Types.ObjectId();
  await verifyGoodsReceipt(imported.receipt._id, [
    {
      item_id: (await GoodsReceiptItem.findOne({ 'source.externalReceiptItemId': 'STORE-ITEM-A' }))._id.toString(),
      accepted_qty: 7,
      rejected_qty: 0,
      warehouse_id: warehouseA._id.toString(),
      conversion_factor: 1,
      inventory_unit: 'kg'
    },
    {
      item_id: (await GoodsReceiptItem.findOne({ 'source.externalReceiptItemId': 'STORE-ITEM-B' }))._id.toString(),
      accepted_qty: 5,
      rejected_qty: 0,
      warehouse_id: warehouseB._id.toString(),
      conversion_factor: 1000,
      inventory_unit: 'gram'
    },
    {
      item_id: (await GoodsReceiptItem.findOne({ 'source.externalReceiptItemId': 'STORE-ITEM-BANANA' }))._id.toString(),
      accepted_qty: 1,
      rejected_qty: 0,
      warehouse_id: warehouseB._id.toString(),
      conversion_factor: 1000,
      inventory_unit: 'gram'
    }
  ], verifierId);
  await submitGoodsReceiptForApproval(imported.receipt._id, verifierId);
  await assert.rejects(
    approveGoodsReceipt(imported.receipt._id, verifierId),
    (error) => error.statusCode === 403
  );
  await approveGoodsReceipt(imported.receipt._id, approverId);
  await postGoodsReceipt(imported.receipt._id, approverId);

  const stockA = await ProductStock.findOne({ productId: productA._id, warehouse: warehouseA._id });
  const stockB = await ProductStock.findOne({ productId: productB._id, warehouse: warehouseB._id });
  const bananaReceiptStock = await ProductStock.findOne({
    productId: bananaProduct._id,
    warehouse: warehouseB._id
  });
  assert.equal(stockA.currentStock, 7);
  assert.equal(stockB.currentStock, 5000);
  assert.equal(bananaReceiptStock.currentStock, 1000);
  assert.equal(await StockMovement.countDocuments({ referenceType: 'GoodsReceipt' }), 3);
  const movements = await StockMovement.find({ referenceType: 'GoodsReceipt' }).sort({ quantity: 1 });
  assert.deepEqual(movements.map((movement) => movement.movementType), [
    'GOODS_RECEIPT',
    'GOODS_RECEIPT',
    'GOODS_RECEIPT'
  ]);

  await postGoodsReceipt(imported.receipt._id, approverId);
  assert.equal(await StockMovement.countDocuments({ referenceType: 'GoodsReceipt' }), 3, 'posting retries must not duplicate ledger entries');
  const detail = await getGoodsReceipt(imported.receipt._id);
  assert.equal(detail.status, 'posted');
  assert.ok(detail.items.every((item) => item.movementId));
  assert.equal(await IntegrationOutboxEvent.countDocuments({ goodsReceiptId: imported.receipt._id }), 4);

  await IntegrationMapping.create({
    sourceSystem: 'BARAJA_STORE',
    entityType: 'WAREHOUSE',
    externalId: 'STORE-LOCATION-A',
    internalId: warehouseA._id
  });
  const wastePayload = {
    event_id: randomUUID(),
    event_type: 'STOCK_WASTE_RECORDED',
    source_system: 'BARAJA_STORE',
    external_waste_id: 'STORE-WASTE-1',
    external_product_id: 'STORE-PRODUCT-A',
    source_unit: 'kg',
    external_location_id: 'STORE-LOCATION-A',
    quantity: 2,
    wasted_at: new Date().toISOString(),
    reason: 'rusak'
  };
  const recordedWaste = await recordStoreWaste(wastePayload);
  assert.equal(recordedWaste.duplicate, false);
  assert.equal(recordedWaste.stock_balance, 5);
  assert.equal((await ProductStock.findOne({ productId: productA._id, warehouse: warehouseA._id })).currentStock, 5);
  const duplicateWaste = await recordStoreWaste(wastePayload);
  assert.equal(duplicateWaste.duplicate, true);
  assert.equal((await ProductStock.findOne({ productId: productA._id, warehouse: warehouseA._id })).currentStock, 5);
  await assert.rejects(
    recordStoreWaste({ ...wastePayload, quantity: 3 }),
    (error) => error.statusCode === 409
  );
  await assert.rejects(
    recordStoreWaste({ ...wastePayload, event_id: randomUUID(), external_waste_id: 'STORE-WASTE-2', quantity: 10 }),
    (error) => error.statusCode === 409
  );
  assert.equal(await StockMovement.countDocuments({ movementType: 'WASTE' }), 1);

  const menuItemId = new mongoose.Types.ObjectId();
  const missingRecipeMenuItemId = new mongoose.Types.ObjectId();
  await Recipe.create({
    menuItemId,
    baseIngredients: [{ productId: productA._id, productName: productA.name, quantity: 0.2, unit: 'kg' }],
    toppingOptions: [{
      toppingName: 'Extra shot',
      ingredients: [{ productId: productA._id, productName: productA.name, quantity: 0.05, unit: 'kg' }]
    }],
    addonOptions: [{
      addonName: 'Cup Size',
      optionLabel: 'Large',
      ingredients: [{ productId: productA._id, productName: productA.name, quantity: 0.1, unit: 'kg' }]
    }]
  });
  const salesOrder = await Order.create({
    order_id: 'RECONCILIATION-TEST-1',
    status: 'Completed',
    orderType: 'Take Away',
    source: 'Cashier',
    totalBeforeDiscount: 20,
    totalAfterDiscount: 20,
    grandTotal: 20,
    items: [
      {
        menuItem: menuItemId,
        quantity: 2,
        toppings: [{ name: 'Extra shot' }],
        addons: [{ name: 'Cup Size', options: [{ label: 'Large' }] }]
      },
      { menuItem: missingRecipeMenuItemId, quantity: 1 }
    ]
  });
  await ProductStock.updateOne(
    { _id: stockA._id },
    { $push: { movements: { quantity: 0.4, type: 'out', referenceId: salesOrder._id, notes: 'POS order' } } }
  );
  const reportDate = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const reportResponse = {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
  await getSalesIngredientReconciliation(
    { query: { start_date: reportDate, end_date: reportDate } },
    reportResponse
  );
  assert.equal(reportResponse.statusCode, null);
  assert.equal(reportResponse.body.data.orders_count, 1);
  assert.equal(reportResponse.body.data.sales_lines_without_recipe, 1);
  assert.equal(reportResponse.body.data.items[0].expected_consumption, 0.7);
  assert.equal(reportResponse.body.data.items[0].recorded_consumption, 0.4);
  assert.equal(reportResponse.body.data.items[0].status, 'shortage');

  const [mainIngredient, supportingIngredient, kitchenWarehouse] = await Promise.all([
    Product.create({
      sku: 'RECIPE-MAIN-1',
      name: 'Recipe Main Ingredient',
      category: 'food',
      unit: 'kg'
    }),
    Product.create({
      sku: 'RECIPE-SUPPORT-1',
      name: 'Recipe Supporting Ingredient',
      category: 'food',
      unit: 'ml'
    }),
    Warehouse.create({
      code: 'kitchen-amphi',
      name: 'Kitchen Amphitheater',
      type: 'department'
    })
  ]);
  const stockMenu = await MenuItem.create({
    name: 'Primary Stock Test Menu',
    price: 25000,
    workstation: 'kitchen'
  });
  await Promise.all([
    ProductStock.create({
      productId: mainIngredient._id,
      warehouse: kitchenWarehouse._id,
      currentStock: 4
    }),
    ProductStock.create({
      productId: supportingIngredient._id,
      warehouse: kitchenWarehouse._id,
      currentStock: 0
    })
  ]);
  await saveStoreRecipe({
    menuItemId: stockMenu._id.toString(),
    baseIngredients: [
      {
        productId: mainIngredient._id.toString(),
        quantity: 2,
        unit: 'kg',
        isDefault: true
      },
      {
        productId: supportingIngredient._id.toString(),
        quantity: 5,
        unit: 'ml',
        isDefault: false
      }
    ]
  });
  const bananaMenu = await MenuItem.create({
    name: 'Banana Recipe Unit Test Menu',
    price: 18000,
    workstation: 'kitchen'
  });
  await ProductStock.create({
    productId: bananaProduct._id,
    warehouse: kitchenWarehouse._id,
    currentStock: 1000
  });
  const bananaRecipeResult = await saveStoreRecipe({
    menuItemId: bananaMenu._id.toString(),
    baseIngredients: [{
      productId: bananaProduct._id.toString(),
      quantity: 250,
      unit: 'gram',
      isDefault: true
    }]
  });
  assert.equal(bananaRecipeResult.recipe.baseIngredients[0].quantity, 250);
  assert.equal(bananaRecipeResult.recipe.baseIngredients[0].unit, 'gram');
  assert.equal(
    await calculateMenuItemStockForWarehouse(bananaMenu._id, kitchenWarehouse._id),
    4,
    '1,000 converted grams must support four 250-gram recipe portions'
  );
  await Product.updateOne(
    { _id: bananaProduct._id },
    { $set: { suppliers: [{
      supplierId: new mongoose.Types.ObjectId(),
      price: 2,
      lastPurchaseDate: new Date()
    }] } }
  );
  const bananaMix = await createStoreRecipeMix({
    name: 'Banana Mix',
    outputQuantity: 1000,
    outputUnit: 'gram',
    ingredients: [{
      productId: bananaProduct._id.toString(),
      quantity: 1000,
      unit: 'gram'
    }]
  });
  assert.equal(bananaMix.isDraft, false);
  const bananaMixMenu = await MenuItem.create({
    name: 'Banana Mix Recipe Test Menu',
    price: 18000,
    workstation: 'kitchen'
  });
  const bananaMixRecipeResult = await saveStoreRecipe({
    menuItemId: bananaMixMenu._id.toString(),
    baseIngredients: [],
    mixIngredients: [{
      mixId: bananaMix._id.toString(),
      quantity: 250,
      unit: 'gram',
      isDefault: true
    }]
  });
  assert.equal(bananaMixRecipeResult.recipe.baseIngredients.length, 0);
  assert.equal(bananaMixRecipeResult.recipe.mixIngredients[0].mixName, 'Banana Mix');
  assert.equal((await MenuItem.findById(bananaMixMenu._id)).costPrice, 500);
  assert.equal(
    await calculateMenuItemStockForWarehouse(bananaMixMenu._id, kitchenWarehouse._id),
    4,
    'a 250-gram mix portion must expand to its proportional raw ingredients'
  );
  await assert.rejects(
    saveStoreRecipe({
      menuItemId: bananaMixMenu._id.toString(),
      baseIngredients: [],
      mixIngredients: [{
        mixId: bananaMix._id.toString(),
        quantity: 250,
        unit: 'kg',
        isDefault: true
      }]
    }),
    (error) => error.statusCode === 422
  );
  const listedMix = (await getStoreRecipes()).mixes.find(
    (mix) => mix._id.toString() === bananaMix._id.toString()
  );
  assert.equal(listedMix.ingredients[0].productId.name, 'Pisang');
  await updateStoreRecipeMix(bananaMix._id.toString(), {
    name: 'Banana Mix',
    outputQuantity: 500,
    outputUnit: 'gram',
    ingredients: [{
      productId: bananaProduct._id.toString(),
      quantity: 1000,
      unit: 'gram'
    }]
  });
  assert.equal(
    await calculateMenuItemStockForWarehouse(bananaMixMenu._id, kitchenWarehouse._id),
    2,
    'changing a mix yield recalculates menu stock'
  );
  assert.equal((await MenuItem.findById(bananaMixMenu._id)).costPrice, 1000);
  await assert.rejects(
    deleteStoreRecipeMix(bananaMix._id.toString()),
    (error) => error.statusCode === 409
  );
  const unusedMix = await createStoreRecipeMix({
    name: 'Unused draft mix',
    ingredients: []
  });
  assert.equal(unusedMix.isDraft, true);
  await assert.rejects(
    saveStoreRecipe({
      menuItemId: bananaMixMenu._id.toString(),
      baseIngredients: [],
      mixIngredients: [{
        mixId: unusedMix._id.toString(),
        quantity: 10,
        unit: 'gram',
        isDefault: true
      }]
    }),
    (error) => error.statusCode === 409
  );
  assert.ok(await RecipeMix.exists({ _id: unusedMix._id }));
  await deleteStoreRecipeMix(unusedMix._id.toString());
  assert.equal(await RecipeMix.exists({ _id: unusedMix._id }), null);
  assert.equal(
    await calculateMenuItemStockForWarehouse(stockMenu._id, kitchenWarehouse._id),
    2,
    'empty supporting stock must not limit menu portions'
  );
  const detailsWithSupportEmpty = await getDetailedMenuItemStockPerWarehouse(stockMenu._id);
  assert.equal(detailsWithSupportEmpty.totalStock, 2);
  let calibratedMenu = await MenuItem.findById(stockMenu._id);
  assert.equal(calibratedMenu.availableStock, 2);
  assert.equal(calibratedMenu.isActive, true);

  await ProductStock.updateOne(
    { productId: mainIngredient._id, warehouse: kitchenWarehouse._id },
    { $set: { currentStock: 0 } }
  );
  await calibrateSingleMenuStockForAllWarehouses(stockMenu._id);
  calibratedMenu = await MenuItem.findById(stockMenu._id);
  assert.equal(calibratedMenu.availableStock, 0);
  assert.equal(calibratedMenu.isActive, false);

  await ProductStock.updateOne(
    { productId: mainIngredient._id, warehouse: kitchenWarehouse._id },
    { $set: { currentStock: 4 } }
  );
  await calibrateSingleMenuStockForAllWarehouses(stockMenu._id);
  calibratedMenu = await MenuItem.findById(stockMenu._id);
  assert.equal(calibratedMenu.availableStock, 2);
  assert.equal(calibratedMenu.isActive, true, 'restocking main ingredients reactivates the menu');
  const storeInventory = await getStoreInventory();
  assert.equal(
    storeInventory.ingredients.find((ingredient) =>
      ingredient.product_id === supportingIngredient._id.toString()
    ).current_stock,
    0
  );
  const storeRecipes = await getStoreRecipes();
  const exportedRecipe = storeRecipes.recipes.find((recipe) =>
    recipe.menuItemId?._id?.toString() === stockMenu._id.toString()
  );
  assert.equal(exportedRecipe.baseIngredients.filter((ingredient) => ingredient.isDefault).length, 1);
  assert.equal(exportedRecipe.baseIngredients.filter((ingredient) => !ingredient.isDefault).length, 1);

  await Warehouse.create({
    code: 'gudang-pusat',
    name: 'Central Warehouse',
    type: 'central'
  });
  const supportShortageOrderId = new mongoose.Types.ObjectId();
  await updateInventoryHandler({
    orderId: supportShortageOrderId,
    handledBy: 'integration-test',
    items: [{ menuItem: stockMenu._id.toString(), quantity: 1 }]
  });
  let menuAfterSupportShortage = await MenuItem.findById(stockMenu._id);
  assert.equal(menuAfterSupportShortage.availableStock, 1);
  assert.equal(menuAfterSupportShortage.isActive, true);

  await ProductStock.updateOne(
    { productId: mainIngredient._id, warehouse: kitchenWarehouse._id },
    { $set: { currentStock: 4 } }
  );
  await calibrateSingleMenuStockForAllWarehouses(stockMenu._id);
  const salesOrderId = new mongoose.Types.ObjectId();
  const salesResult = await updateInventoryHandler({
    orderId: salesOrderId,
    handledBy: 'integration-test',
    items: [1, 2, 3].map(() => ({
      menuItem: stockMenu._id.toString(),
      quantity: 1
    }))
  });
  assert.equal(salesResult.success, true);
  const mainStockAfterSales = await ProductStock.findOne({
    productId: mainIngredient._id,
    warehouse: kitchenWarehouse._id
  });
  const supportingStockAfterSales = await ProductStock.findOne({
    productId: supportingIngredient._id,
    warehouse: kitchenWarehouse._id
  });
  assert.equal(mainStockAfterSales.currentStock, 0, 'multiple sale lines must not overspend ingredient stock');
  assert.equal(
    mainStockAfterSales.movements
      .filter((movement) => movement.referenceId?.toString() === salesOrderId.toString())
      .reduce((sum, movement) => sum + movement.quantity, 0),
    4
  );
  assert.equal(
    mainStockAfterSales.movements.filter((movement) =>
      movement.referenceId?.toString() === salesOrderId.toString() &&
      movement.status === 'skipped_no_stock'
    ).length,
    1,
    'unfulfilled main ingredient consumption must be recorded'
  );
  assert.equal(supportingStockAfterSales.currentStock, 0);
  assert.equal(
    supportingStockAfterSales.movements.filter((movement) =>
      movement.referenceId?.toString() === salesOrderId.toString() &&
      movement.status === 'skipped_no_stock'
    ).length,
    3,
    'each unavailable supporting ingredient consumption must be recorded'
  );
  calibratedMenu = await MenuItem.findById(stockMenu._id);
  assert.equal(calibratedMenu.availableStock, 0);
  assert.equal(calibratedMenu.isActive, false, 'sales that exhaust main ingredients deactivate the menu');

  const chickenProduct = await Product.create({
    sku: 'RECIPE-CONVERSION-CHICKEN',
    name: 'Ayam',
    category: 'food',
    unit: 'kg',
    recipeUnit: 'potong',
    recipeConversionFactor: 8
  });
  const chickenMenu = await MenuItem.create({
    name: 'Chicken Conversion Test Menu',
    price: 25000,
    workstation: 'kitchen'
  });
  await ProductStock.create({
    productId: chickenProduct._id,
    warehouse: kitchenWarehouse._id,
    currentStock: 3
  });
  await saveStoreRecipe({
    menuItemId: chickenMenu._id.toString(),
    baseIngredients: [{
      productId: chickenProduct._id.toString(),
      quantity: 4,
      unit: 'potong',
      isDefault: true
    }]
  });
  assert.equal(
    await calculateMenuItemStockForWarehouse(chickenMenu._id, kitchenWarehouse._id),
    6,
    '3 kg converted to 24 pieces supports six portions at 4 pieces each'
  );
  const chickenOrderId = new mongoose.Types.ObjectId();
  await updateInventoryHandler({
    orderId: chickenOrderId,
    handledBy: 'integration-test',
    items: [{ menuItem: chickenMenu._id.toString(), quantity: 2 }]
  });
  const chickenStockAfterSales = await ProductStock.findOne({
    productId: chickenProduct._id,
    warehouse: kitchenWarehouse._id
  });
  assert.equal(chickenStockAfterSales.currentStock, 2);
  assert.equal(
    chickenStockAfterSales.movements
      .filter((movement) => movement.referenceId?.toString() === chickenOrderId.toString())
      .reduce((sum, movement) => sum + movement.quantity, 0),
    1,
    'two servings at four pieces each consume one kilogram'
  );

  const overReceiptPayload = {
    ...payload,
    event_id: randomUUID(),
    external_receipt_id: 'STORE-RECEIPT-OVER-1',
    items: [
      {
        ...payload.items[0],
        external_receipt_item_id: 'STORE-OVER-ITEM-A',
        received_qty: 1,
        accepted_qty: 1,
        received_waste_qty: 0,
        rejected_qty: 0
      },
      {
        ...payload.items[0],
        external_receipt_item_id: 'STORE-OVER-ITEM-A2',
        received_qty: 1,
        accepted_qty: 1,
        received_waste_qty: 0,
        rejected_qty: 0
      }
    ]
  };
  const overReceipt = await ingestGoodsReceipt(overReceiptPayload);
  const overReceiptItems = await GoodsReceiptItem.find({ goodsReceiptId: overReceipt.receipt._id });
  await assert.rejects(
    verifyGoodsReceipt(overReceipt.receipt._id, overReceiptItems.map((item) => ({
      item_id: item._id.toString(),
      accepted_qty: 1,
      rejected_qty: 0,
      warehouse_id: warehouseA._id.toString(),
      conversion_factor: 1,
      inventory_unit: 'kg'
    })), new mongoose.Types.ObjectId()),
    (error) => error.statusCode === 409
  );
  assert.equal((await GoodsReceipt.findById(overReceipt.receipt._id)).status, 'submitted');

  await IntegrationOutboxEvent.updateMany({}, { $set: { status: 'delivered' } });
  const callbackEvent = await IntegrationOutboxEvent.create({
    eventId: randomUUID(),
    eventType: 'GOODS_RECEIPT_POSTED',
    goodsReceiptId: imported.receipt._id,
    payload: {
      external_receipt_id: 'STORE-RECEIPT-ROLLBACK-1',
      receipt_id: imported.receipt._id.toString(),
      status: 'posted',
      items: []
    }
  });
  const previousStoreUrl = process.env.BARAJA_STORE_API_URL;
  const previousSecret = process.env.BARAJA_STORE_INTEGRATION_SECRET;
  const originalFetch = global.fetch;
  let callbackCount = 0;
  try {
    delete process.env.BARAJA_STORE_API_URL;
    delete process.env.BARAJA_STORE_INTEGRATION_SECRET;
    assert.equal(await processOneOutboxEvent(), true);
    let updatedCallback = await IntegrationOutboxEvent.findById(callbackEvent._id);
    assert.equal(updatedCallback.status, 'failed');
    assert.equal(updatedCallback.attempts, 1);

    await IntegrationOutboxEvent.updateOne(
      { _id: callbackEvent._id },
      { $set: { nextAttemptAt: new Date(0) } }
    );
    process.env.BARAJA_STORE_API_URL = 'https://store.test';
    process.env.BARAJA_STORE_INTEGRATION_SECRET = 'test-only-shared-secret';
    global.fetch = async (url, options) => {
      callbackCount += 1;
      assert.equal(url, 'https://store.test/api/v1/integration/receiving-status');
      assert.equal(options.headers.authorization, 'Bearer test-only-shared-secret');
      assert.equal(JSON.parse(options.body).status, 'posted');
      return { ok: true, status: 200 };
    };

    assert.equal(await processOneOutboxEvent(), true);
    updatedCallback = await IntegrationOutboxEvent.findById(callbackEvent._id);
    assert.equal(updatedCallback.status, 'delivered');
    assert.equal(updatedCallback.attempts, 2);
    assert.equal(await processOneOutboxEvent(), false);
    assert.equal(callbackCount, 1, 'delivered callbacks must not be sent again');
  } finally {
    global.fetch = originalFetch;
    if (previousStoreUrl === undefined) delete process.env.BARAJA_STORE_API_URL;
    else process.env.BARAJA_STORE_API_URL = previousStoreUrl;
    if (previousSecret === undefined) delete process.env.BARAJA_STORE_INTEGRATION_SECRET;
    else process.env.BARAJA_STORE_INTEGRATION_SECRET = previousSecret;
  }

  console.log('Amphitheater receiving integration checks passed');
} finally {
  await mongoose.disconnect();
  await replSet.stop();
}
