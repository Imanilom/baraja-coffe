import express from 'express';
import {
  approveReceipt,
  deactivateMapping,
  getReceipt,
  getReceipts,
  ingestReceipt,
  ingestWaste,
  listMappings,
  postReceipt,
  rejectReceipt,
  submitForApproval,
  upsertMapping,
  verifyReceipt
} from '../controllers/receivingIntegration.controller.js';
import {
  createStoreRecipe,
  createStoreIngredient,
  createStoreRecipeMix,
  deleteStoreRecipeMix,
  deleteStoreIngredient,
  listStoreInventory,
  listStoreRecipes,
  syncStoreProductIngredientFromStore,
  updateStoreRecipeMix,
  updateStoreIngredient,
  updateStoreProductMapping,
  updateStoreRecipe
} from '../controllers/storeInventoryIntegration.controller.js';
import {
  createPrepBatchForStore,
  decidePrepBatchForStore,
  getPrepBatches,
  getPrepBatchLabelsForStore,
  getPrepDefinitions,
  getPrepWorkspace,
  postPrepBatchForStore,
  submitPrepBatchForStore
} from '../controllers/storePrepIntegration.controller.js';
import storeIntegrationAuth from '../middleware/storeIntegrationAuth.js';
import { verifyToken } from '../utils/verifyUser.js';
import { adjustProductStock } from '../controllers/ProductStock.controller.js';

const router = express.Router();
const receivingAccess = verifyToken(['inventory', 'operational', 'admin', 'superadmin']);
const viewAccess = verifyToken(['inventory', 'operational', 'leader', 'supervisor', 'admin', 'superadmin']);
const approvalAccess = verifyToken(['leader', 'supervisor', 'admin', 'superadmin']);
const mappingAccess = verifyToken(['admin', 'superadmin']);

router.post('/receivings', storeIntegrationAuth, ingestReceipt);
router.post('/wastes', storeIntegrationAuth, ingestWaste);
router.get('/store/inventory', storeIntegrationAuth, listStoreInventory);
router.put('/store/product-mappings', storeIntegrationAuth, updateStoreProductMapping);
router.post('/store/ingredients/sync-store-product', storeIntegrationAuth, syncStoreProductIngredientFromStore);
router.post('/store/ingredients', storeIntegrationAuth, createStoreIngredient);
router.put('/store/ingredients/:productId', storeIntegrationAuth, updateStoreIngredient);
router.delete('/store/ingredients/:productId', storeIntegrationAuth, deleteStoreIngredient);
router.get('/store/recipes', storeIntegrationAuth, listStoreRecipes);
router.post('/store/recipe-mixes', storeIntegrationAuth, createStoreRecipeMix);
router.put('/store/recipe-mixes/:mixId', storeIntegrationAuth, updateStoreRecipeMix);
router.delete('/store/recipe-mixes/:mixId', storeIntegrationAuth, deleteStoreRecipeMix);
router.post('/store/recipes', storeIntegrationAuth, createStoreRecipe);
router.put('/store/recipes/:recipeId', storeIntegrationAuth, updateStoreRecipe);
router.put('/store/ingredients/:productId/stock', storeIntegrationAuth, adjustProductStock);
router.get('/store/prep/workspace', storeIntegrationAuth, getPrepWorkspace);
router.get('/store/prep/definitions', storeIntegrationAuth, getPrepDefinitions);
router.get('/store/prep/batches', storeIntegrationAuth, getPrepBatches);
router.post('/store/prep/batches', storeIntegrationAuth, createPrepBatchForStore);
router.post('/store/prep/batches/:batchId/submit', storeIntegrationAuth, submitPrepBatchForStore);
router.post('/store/prep/batches/:batchId/decision', storeIntegrationAuth, decidePrepBatchForStore);
router.post('/store/prep/batches/:batchId/post', storeIntegrationAuth, postPrepBatchForStore);
router.get('/store/prep/batches/:batchId/labels', storeIntegrationAuth, getPrepBatchLabelsForStore);
router.get('/receivings', viewAccess, getReceipts);
router.get('/receivings/:id', viewAccess, getReceipt);
router.post('/receivings/:id/verify', receivingAccess, verifyReceipt);
router.post('/receivings/:id/submit-approval', receivingAccess, submitForApproval);
router.post('/receivings/:id/approve', approvalAccess, approveReceipt);
router.post('/receivings/:id/reject', approvalAccess, rejectReceipt);
router.post('/receivings/:id/post', receivingAccess, postReceipt);

router.get('/mappings', mappingAccess, listMappings);
router.put('/mappings', mappingAccess, upsertMapping);
router.delete('/mappings/:id', mappingAccess, deactivateMapping);

export default router;
