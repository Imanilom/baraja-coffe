import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Product from '../models/modul_market/Product.model.js';
import Warehouse from '../models/modul_market/Warehouse.model.js';
import ProductStock from '../models/modul_menu/ProductStock.model.js';
import Recipe from '../models/modul_menu/Recipe.model.js';
import {
  createStoreIngredient,
  deleteStoreIngredient,
  getStoreInventory,
  getStoreRecipes,
  saveStoreRecipe,
  saveStoreProductMapping,
  updateStoreIngredient
} from '../services/storeInventoryIntegration.service.js';

const mongo = await MongoMemoryServer.create();

try {
  await mongoose.connect(mongo.getUri());
  const warehouse = await Warehouse.create({
    code: 'store-test',
    name: 'Store Test Warehouse',
    type: 'central'
  });

  const created = await createStoreIngredient({
    sku: ' store-test-ingredient ',
    name: ' Test Ingredient ',
    category: 'food',
    unit: 'gram'
  });
  assert.equal(created.sku, 'STORE-TEST-INGREDIENT');
  assert.equal(created.name, 'Test Ingredient');
  assert.equal(created.recipe_unit, 'gram');
  assert.equal(created.recipe_conversion_factor, 1);

  const inventory = await getStoreInventory();
  assert.deepEqual(inventory.warehouses, [{
    warehouse_id: warehouse._id.toString(),
    name: warehouse.name,
    code: warehouse.code
  }]);
  const ingredient = inventory.ingredients.find(
    (item) => item.product_id === created.product_id
  );
  assert.equal(ingredient.current_stock, 0);
  assert.equal(ingredient.recipe_unit, 'gram');
  assert.equal(ingredient.recipe_conversion_factor, 1);
  assert.deepEqual(ingredient.warehouses, [{
    warehouse_id: warehouse._id.toString(),
    warehouse_name: warehouse.name,
    warehouse_code: warehouse.code,
    current_stock: 0,
    minimum_stock: 0
  }]);
  const recipeData = await getStoreRecipes();
  assert.ok(recipeData.products.some(
    (product) => product.product_id === created.product_id
  ));
  const storeProductId = new mongoose.Types.ObjectId().toString();
  await saveStoreProductMapping({
    store_product_id: storeProductId,
    amphitheater_product_id: created.product_id,
    source_unit: 'gram',
    conversion_factor: 1000
  });
  const mappedInventory = await getStoreInventory();
  assert.equal(
    mappedInventory.ingredients.find((item) => item.product_id === created.product_id).store_product_id,
    storeProductId
  );
  assert.equal(
    mappedInventory.ingredients.find((item) => item.product_id === created.product_id).store_unit_conversion_factor,
    1000
  );
  assert.equal(
    mappedInventory.ingredients.find((item) => item.product_id === created.product_id).store_unit_name,
    'gram'
  );
  assert.equal(
    mappedInventory.ingredients.find((item) => item.product_id === created.product_id).store_inventory_unit,
    'gram'
  );
  const mappedRecipes = await getStoreRecipes();
  assert.equal(
    mappedRecipes.products.find((product) => product.product_id === created.product_id).store_product_id,
    storeProductId
  );
  await assert.rejects(
    saveStoreProductMapping({
      store_product_id: new mongoose.Types.ObjectId().toString(),
      amphitheater_product_id: created.product_id,
      source_unit: 'gram'
    }),
    (error) => error.statusCode === 409
  );
  await saveStoreProductMapping({
    store_product_id: storeProductId,
    amphitheater_product_id: ''
  });
  assert.equal(
    (await getStoreInventory()).ingredients.find((item) => item.product_id === created.product_id).store_product_id,
    null
  );
  const recipeProduct = await createStoreIngredient({
    sku: 'STORE-TEST-RECIPE',
    name: 'Recipe Ingredient',
    category: 'food',
    unit: 'gram'
  });
  await Recipe.create({
    menuItemId: new mongoose.Types.ObjectId(),
    baseIngredients: [{
      productId: recipeProduct.product_id,
      quantity: 1,
      unit: 'gram',
      isDefault: true
    }],
    toppingOptions: [{
      toppingName: 'Oat',
      ingredients: [{
        productId: recipeProduct.product_id,
        quantity: 0.25,
        unit: 'gram'
      }]
    }],
    addonOptions: [{
      addonName: 'Size',
      optionLabel: 'Large',
      ingredients: [{
        productId: recipeProduct.product_id,
        quantity: 0.5,
        unit: 'gram'
      }]
    }]
  });
  const recipeWithOptions = (await getStoreRecipes()).recipes[0];
  assert.equal(recipeWithOptions.toppingOptions[0].toppingName, 'Oat');
  assert.equal(recipeWithOptions.addonOptions[0].optionLabel, 'Large');
  assert.equal(recipeWithOptions.toppingOptions[0].ingredients[0].productId.sku, recipeProduct.sku);

  const converted = await createStoreIngredient({
    sku: 'STORE-TEST-CHICKEN',
    name: 'Ayam',
    category: 'food',
    unit: 'kg'
  });
  assert.equal(converted.recipe_unit, 'kg');
  assert.equal(converted.recipe_conversion_factor, 1);
  const conversionRecipe = await Recipe.create({
    menuItemId: new mongoose.Types.ObjectId(),
    baseIngredients: [{
      productId: converted.product_id,
      quantity: 0.5,
      unit: 'kg',
      isDefault: true
    }]
  });
  await updateStoreIngredient(converted.product_id, {
    recipe_unit: 'potong',
    recipe_conversion_factor: 8
  });
  let migratedRecipe = await Recipe.findById(conversionRecipe._id);
  assert.equal(migratedRecipe.baseIngredients[0].quantity, 4);
  assert.equal(migratedRecipe.baseIngredients[0].unit, 'potong');
  await updateStoreIngredient(converted.product_id, {
    recipe_conversion_factor: 10
  });
  migratedRecipe = await Recipe.findById(conversionRecipe._id);
  assert.equal(migratedRecipe.baseIngredients[0].quantity, 5);
  assert.equal(migratedRecipe.baseIngredients[0].unit, 'potong');
  await assert.rejects(
    saveStoreRecipe({
      menuItemId: new mongoose.Types.ObjectId().toString(),
      baseIngredients: [{
        productId: converted.product_id,
        quantity: 1,
        unit: 'kg',
        isDefault: true
      }]
    }),
    (error) => error.statusCode === 422 && error.message.includes('potong')
  );

  const updated = await updateStoreIngredient(created.product_id, {
    name: 'Updated Ingredient',
    unit: 'ml'
  });
  assert.equal(updated.name, 'Updated Ingredient');
  assert.equal(updated.unit, 'ml');

  await assert.rejects(
    createStoreIngredient({
      sku: 'INVALID-CATEGORY',
      name: 'Invalid Category',
      category: 'unknown',
      unit: 'gram'
    }),
    (error) => error.statusCode === 400
  );
  await assert.rejects(
    createStoreIngredient({
      sku: 'INVALID-CONVERSION',
      name: 'Invalid Conversion',
      category: 'food',
      unit: 'kg',
      recipe_unit: 'potong',
      recipe_conversion_factor: 0
    }),
    (error) => error.statusCode === 400
  );

  await Recipe.create({
    menuItemId: new mongoose.Types.ObjectId(),
    baseIngredients: [{
      productId: created.product_id,
      quantity: 2,
      unit: 'ml',
      isDefault: true
    }]
  });
  await assert.rejects(
    deleteStoreIngredient(created.product_id),
    (error) => error.statusCode === 409 && error.message.includes('resep')
  );

  const stockTracked = await createStoreIngredient({
    sku: 'STORE-TEST-STOCK',
    name: 'Stock Tracked Ingredient',
    category: 'food',
    unit: 'gram'
  });
  await ProductStock.create({
    productId: stockTracked.product_id,
    category: 'food',
    currentStock: 3,
    warehouse: warehouse._id,
    movements: []
  });
  await assert.rejects(
    deleteStoreIngredient(stockTracked.product_id),
    (error) => error.statusCode === 409 && error.message.includes('stok')
  );

  const removable = await createStoreIngredient({
    sku: 'STORE-TEST-REMOVABLE',
    name: 'Unused Ingredient',
    category: 'food',
    unit: 'gram'
  });
  await deleteStoreIngredient(removable.product_id);
  assert.equal(await Product.exists({ _id: removable.product_id }), null);

  console.log('Store inventory integration checks passed');
} finally {
  await mongoose.disconnect();
  await mongo.stop();
}
