export const CUSTOMER_DISPLAY_DEVICE_KEY = 'baraja.customerDisplay.deviceId';

export function getLockedCustomerDisplayDevice() {
  return window.localStorage.getItem(CUSTOMER_DISPLAY_DEVICE_KEY);
}

export function lockCustomerDisplayDevice(deviceId) {
  window.localStorage.setItem(CUSTOMER_DISPLAY_DEVICE_KEY, deviceId);
}
