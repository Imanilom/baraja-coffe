const displayStates = new Map();
const MAX_DISPLAY_STATES = 1000;
const QRIS_DISPLAY_TTL_MS = 24 * 60 * 60 * 1000;

const createEmptyState = (deviceId, message = '') => ({
  deviceId,
  cartItems: [],
  subTotal: 0,
  tax: 0,
  discount: 0,
  grandTotal: 0,
  status: 'idle',
  qrString: null,
  amount: null,
  orderId: null,
  referenceNo: null,
  provider: null,
  expiresAt: null,
  message,
  updatedAt: Date.now()
});

export function getCustomerDisplayState(deviceId) {
  const state = displayStates.get(deviceId);
  if (!state) return createEmptyState(deviceId);

  const expiresAt = Date.parse(state.expiresAt);
  if (state.status === 'payment' && Number.isFinite(expiresAt) && expiresAt <= Date.now()) {
    return setCustomerDisplayState(deviceId, {
      status: 'expired',
      qrString: null,
      message: 'QR pembayaran telah melewati batas tampilan 24 jam.'
    });
  }
  return state;
}

export function setCustomerDisplayState(deviceId, updates) {
  const nextState = {
    ...createEmptyState(deviceId),
    ...displayStates.get(deviceId),
    ...updates,
    deviceId,
    updatedAt: Date.now()
  };

  if (!displayStates.has(deviceId) && displayStates.size >= MAX_DISPLAY_STATES) {
    const oldestDeviceId = displayStates.keys().next().value;
    displayStates.delete(oldestDeviceId);
  }
  displayStates.set(deviceId, nextState);
  return nextState;
}

export function setCustomerDisplayQrisState(deviceId, updates) {
  return setCustomerDisplayState(deviceId, {
    ...updates,
    status: 'payment',
    expiresAt: new Date(Date.now() + QRIS_DISPLAY_TTL_MS).toISOString()
  });
}

export function markCustomerDisplayPaid(orderId) {
  const paidStates = [];
  for (const [deviceId, state] of displayStates) {
    if (state.status !== 'payment' || String(state.orderId) !== String(orderId)) continue;
    paidStates.push(setCustomerDisplayState(deviceId, {
      status: 'paid',
      qrString: null,
      expiresAt: null,
      message: 'Pembayaran berhasil diterima'
    }));
  }
  return paidStates;
}

export function clearCustomerDisplayState(deviceId, message = '') {
  return setCustomerDisplayState(deviceId, createEmptyState(deviceId, message));
}
