// utils/payment.utils.js
const normalizeIdentifier = (value) => String(value || '').trim().toLowerCase();
const BTN_QRIS_METHOD_TYPES = new Set(['btn', 'bsi', 'bjb', 'mandiri', 'qris']);

export const isBtnQrisMethodType = (methodType) =>
  BTN_QRIS_METHOD_TYPES.has(normalizeIdentifier(methodType));

const normalizePaymentMethodEnum = (rawMethod) => {
  const clean = String(rawMethod || '').trim();
  if (!clean) return 'Cash';

  const compact = clean.toLowerCase().replace(/[\s_-]+/g, '');
  const methodMap = {
    cash: 'Cash',
    tunai: 'Cash',
    card: 'Card',
    credit: 'Card',
    creditcard: 'Card',
    qris: 'QRIS',
    midtrans: 'QRIS',
    midtranssnap: 'QRIS',
    btn: 'QRIS',
    btnqris: 'QRIS',
    ewallet: 'E-Wallet',
    debit: 'Debit',
    banktransfer: 'Bank Transfer',
    transfer: 'Bank Transfer',
    nopayment: 'No Payment'
  };

  return methodMap[compact] || clean;
};

const gatewayProviderForPayment = (paymentDetails = {}) => {
  const method = normalizeIdentifier(paymentDetails.method);
  const provider = normalizeIdentifier(paymentDetails.provider);
  const gateway = normalizeIdentifier(paymentDetails.gateway);
  const methodType = normalizeIdentifier(paymentDetails.methodType || paymentDetails.method_type);
  const identifiers = [method, provider, gateway, methodType];

  if (identifiers.some((value) => ['btn', 'btn_qris'].includes(value))) {
    return 'btn_qris';
  }
  if (identifiers.some((value) => ['midtrans', 'midtrans_snap', 'snap'].includes(value))) {
    return 'midtrans';
  }
  return '';
};

const normalizeCashierPayment = (payment = {}) => {
  const gatewayProvider = gatewayProviderForPayment(payment);

  return {
    ...payment,
    method: gatewayProvider ? 'QRIS' : normalizePaymentMethodEnum(payment.method),
    amount: Number(payment.amount) || 0,
    status: gatewayProvider ? 'pending' : payment.status || 'settlement',
    ...(gatewayProvider && { provider: payment.provider || gatewayProvider })
  };
};

export const isPendingGatewayPayment = (paymentDetails = {}) =>
  Boolean(gatewayProviderForPayment(paymentDetails)) ||
  normalizeIdentifier(paymentDetails.status) === 'pending';

export const resolveQrisGateway = (preferredGateway, fallbackGateway, settings) => {
  const { midtransEnabled, btnQrisEnabled } = settings;

  if (preferredGateway === 'btn') {
    if (!btnQrisEnabled) {
      throw new Error('Pembayaran BTN QRIS sedang dinonaktifkan.');
    }
    return 'btn';
  }
  if (preferredGateway === 'midtrans') {
    if (!midtransEnabled) {
      throw new Error('Pembayaran Midtrans sedang dinonaktifkan.');
    }
    return 'midtrans';
  }

  if (!midtransEnabled && !btnQrisEnabled) {
    throw new Error('Semua payment gateway QRIS (Midtrans & QR API BTN) sedang dinonaktifkan.');
  }
  if (btnQrisEnabled && !midtransEnabled) return 'btn';
  if (midtransEnabled && !btnQrisEnabled) return 'midtrans';
  return fallbackGateway === 'midtrans' ? 'midtrans' : 'btn';
};

export const validateAndNormalizePaymentDetails = (paymentDetails, isSplitPayment, source) => {
  console.log('Converting legacy payment details to array format:', {
    paymentDetails,
    source,
    isSplitPayment
  });

  // Jika paymentDetails kosong/null
  if (!paymentDetails) {
    console.warn('Payment details is empty, creating default');
    
    // Default berdasarkan source
    if (source === 'Cashier' && isSplitPayment) {
      return [];
    } else {
      return { 
        method: 'Cash', 
        amount: 0,
        status: source === 'Cashier' ? 'settlement' : 'pending'
      };
    }
  }

  // Jika sudah array dan source Cashier dengan split payment
  if (Array.isArray(paymentDetails) && source === 'Cashier' && isSplitPayment) {
    console.log('Payment details is already array format for split payment');
    return paymentDetails.map(normalizeCashierPayment);
  }

  // Jika array tetapi source bukan Cashier atau bukan split payment
  if (Array.isArray(paymentDetails)) {
    // Web tidak boleh array
    if (source === 'Web') {
      console.warn('Array payment details received for Web source, converting to single');
      const firstPayment = paymentDetails[0] || {};
      return {
        method: normalizePaymentMethodEnum(firstPayment.method),
        amount: firstPayment.amount || 0,
        status: 'pending' // Web selalu pending
      };
    }
    
    // Untuk App atau Cashier tanpa split, ambil pertama
    const firstPayment = paymentDetails[0] || {};
    if (source === 'Cashier') {
      return normalizeCashierPayment(firstPayment);
    }
    return {
      ...firstPayment,
      method: normalizePaymentMethodEnum(firstPayment.method),
      amount: firstPayment.amount || 0,
      status: firstPayment.status || 'pending'
    };
  }

  // Jika object single payment (legacy format)
  if (typeof paymentDetails === 'object' && !Array.isArray(paymentDetails)) {
    console.log('Processing single payment object');
    if (source === 'Cashier') {
      return normalizeCashierPayment(paymentDetails);
    }
    
    // Normalisasi method
    const normalizedMethod = normalizePaymentMethodEnum(paymentDetails.method);
    
    // Tentukan status berdasarkan source
    let status = paymentDetails.status;
    if (!status) {
      if (source === 'Cashier') {
        status = 'settlement';
      } else if (source === 'App' || source === 'Web') {
        status = normalizedMethod.toLowerCase() === 'cash' ? 'pending' : 'pending';
      }
    }
    
    // Return normalized object
    return {
      ...paymentDetails,
      method: normalizedMethod,
      amount: Number(paymentDetails.amount) || 0,
      status
    };
  }

  // Fallback default
  console.warn('Invalid payment details format, using default');
  return { 
    method: 'Cash', 
    amount: 0,
    status: source === 'Cashier' ? 'settlement' : 'pending'
  };
};