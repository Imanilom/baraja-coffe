import express from 'express';
import { insertInitialStocks, getProductStock, addStockMovement, getAllStock, getStockMovements, updateMinStock, adjustProductStock } from '../controllers/ProductStock.controller.js';
import {
    getMenuStockDetails, updateMenuAvailableStock, updateSingleMenuStock,
    adjustMenuStock, createRecipe, deleteRecipe, getAllRecipes, getRecipeById,
    getRecipeByMenuId, updateRecipe, getMenuStocks, calculateCostPrice, getProductRecipeUsageSummary, getRecipesByProduct, getRecipesByProductName,
    getRecipesByProductWithStock, recordWasteStock
} from '../controllers/Recipe.controller.js';
import { verifyToken } from '../utils/verifyUser.js';
import { getSalesIngredientReconciliation } from '../controllers/salesStockReconciliation.controller.js';
import {
    createRecipeMix, deleteRecipeMix, getRecipeMixes, updateRecipeMix
} from '../controllers/RecipeMix.controller.js';
const router = express.Router();
const inventoryAccess = verifyToken(['superadmin', 'admin', 'inventory', 'accounting']);

router.post('/stocks/initial-batch', insertInitialStocks);

router.get('/stock', getProductStock);
router.get('/stock/reconciliation/sales', inventoryAccess, getSalesIngredientReconciliation);
router.post('/stock/movement', inventoryAccess, addStockMovement);
router.get('/stock/:productId/movements', getStockMovements);
router.put('/stock/:productId/adjust-stock', inventoryAccess, adjustProductStock);
router.put('/stock/:productId/min-stock', inventoryAccess, updateMinStock);
router.get('/stock/all', getAllStock);

router.get('/menu-stock', updateMenuAvailableStock);
router.get('/menu-stock/manual-stock', getMenuStocks);
router.put('/menu/:menuItemId/update-stock', updateSingleMenuStock);
router.put('/menu/:menuItemId/adjust-stock', adjustMenuStock);
router.get('/menu/:menuItemId/details', getMenuStockDetails);

router.post('/recipes', createRecipe);
router.get('/recipes', getAllRecipes);
router.get('/recipes/:id', getRecipeById);
router.put('/recipes/:id', inventoryAccess, updateRecipe);
router.delete('/recipes/:id', inventoryAccess, deleteRecipe);
router.get('/recipes/menu/:menuId', getRecipeByMenuId);
router.get('/recipe-mixes', inventoryAccess, getRecipeMixes);
router.post('/recipe-mixes', inventoryAccess, createRecipeMix);
router.put('/recipe-mixes/:id', inventoryAccess, updateRecipeMix);
router.delete('/recipe-mixes/:id', inventoryAccess, deleteRecipeMix);

router.get('/recipes/by-product/:productId', getRecipesByProduct);
router.get('/recipes/by-product-name', getRecipesByProductName);
router.get('/recipes/by-product/:productId/with-stock', getRecipesByProductWithStock);
router.get('/products/:productId/recipe-usage-summary', getProductRecipeUsageSummary);


export default router;