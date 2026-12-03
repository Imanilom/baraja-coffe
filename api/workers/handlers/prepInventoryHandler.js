import { processPrepInventoryJob } from '../../services/prepTracking.service.js';

export async function prepInventoryHandler(payload) {
  return processPrepInventoryJob(payload);
}
