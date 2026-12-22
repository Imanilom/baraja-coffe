const BTN_QRIS_PAYMENT_TTL_MS = 24 * 60 * 60 * 1000;

export const getBtnQrisExpiryTime = () =>
  new Date(Date.now() + BTN_QRIS_PAYMENT_TTL_MS).toISOString();
