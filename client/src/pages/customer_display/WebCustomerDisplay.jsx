import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { io } from 'socket.io-client';
import QRCode from 'qrcode';
import {
  Check,
  Clock3,
  Coffee,
  Leaf,
  QrCode,
  ReceiptText,
  Sparkles,
  UtensilsCrossed,
  Wifi,
  WifiOff
} from 'lucide-react';
import { getLockedCustomerDisplayDevice } from './deviceLock';

const currency = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  maximumFractionDigits: 0
});

const emptyDisplayState = {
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
  message: '',
  updatedAt: 0
};

const formatMoney = (value) => currency.format(Number(value) || 0);

const getSocketUrl = () => import.meta.env.VITE_SOCKET_URL || window.location.origin;

const getItemQuantity = (item) => Number(item?.quantity ?? item?.qty ?? 1) || 1;

const getItemPrice = (item) => Number(item?.price ?? item?.unitPrice ?? 0) || 0;

export default function WebCustomerDisplay() {
  const { deviceId } = useParams();
  const navigate = useNavigate();
  const [lockedDeviceId] = useState(getLockedCustomerDisplayDevice);
  const isAuthorizedDevice = lockedDeviceId === deviceId;
  const orderRoomRef = useRef(null);
  const [display, setDisplay] = useState(emptyDisplayState);
  const [connected, setConnected] = useState(false);
  const [clock, setClock] = useState(() => new Date());
  const [qrImage, setQrImage] = useState(null);
  const [qrError, setQrError] = useState('');

  useEffect(() => {
    if (!lockedDeviceId) {
      navigate('/customer-display', { replace: true });
      return;
    }
    if (lockedDeviceId !== deviceId) {
      navigate(`/customer-display/${encodeURIComponent(lockedDeviceId)}`, { replace: true });
    }
  }, [deviceId, lockedDeviceId, navigate]);

  useEffect(() => {
    if (!isAuthorizedDevice) return undefined;

    const displayUrl = window.location.href;
    const lockHistory = () => {
      window.history.pushState({ customerDisplayLocked: true }, '', displayUrl);
    };
    lockHistory();
    window.addEventListener('popstate', lockHistory);

    return () => window.removeEventListener('popstate', lockHistory);
  }, [isAuthorizedDevice]);

  const applyState = useCallback((nextState) => {
    if (!nextState) return;
    setDisplay((current) => {
      const currentVersion = Number(current.updatedAt) || 0;
      const nextVersion = Number(nextState.updatedAt) || Date.now();
      return nextVersion <= currentVersion
        ? current
        : { ...emptyDisplayState, ...nextState, updatedAt: nextVersion };
    });
  }, []);

  const joinOrderRoom = useCallback((socket, orderId) => {
    if (orderRoomRef.current && orderRoomRef.current !== orderId) {
      socket.emit('leave_room', `order_${orderRoomRef.current}`);
    }
    if (orderId && orderRoomRef.current !== orderId) {
      socket.emit('join_order_room', orderId);
      orderRoomRef.current = orderId;
    }
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (display.status !== 'payment' || !display.qrString) {
      setQrImage(null);
      setQrError('');
      return undefined;
    }

    let cancelled = false;
    QRCode.toDataURL(display.qrString, {
      width: 176,
      margin: 1,
      color: { dark: '#173a2d', light: '#ffffff' }
    })
      .then((image) => {
        if (!cancelled) {
          setQrImage(image);
          setQrError('');
        }
      })
      .catch((error) => {
        console.error('Unable to render payment QR:', error);
        if (!cancelled) {
          setQrImage(null);
          setQrError('QR pembayaran tidak dapat ditampilkan.');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [display.qrString, display.status]);

  useEffect(() => {
    if (display.status !== 'payment' || !display.qrString || !display.expiresAt) {
      return undefined;
    }

    const expiresAt = new Date(display.expiresAt).getTime();
    if (!Number.isFinite(expiresAt)) return undefined;

    const expireQr = () => {
      setDisplay((current) => {
        if (current.status !== 'payment' || current.expiresAt !== display.expiresAt) {
          return current;
        }
        return {
          ...current,
          status: 'expired',
          qrString: null,
          message: 'QR pembayaran telah melewati batas tampilan 24 jam.',
          updatedAt: Date.now()
        };
      });
    };

    const delay = expiresAt - Date.now();
    if (delay <= 0) {
      expireQr();
      return undefined;
    }

    const timer = window.setTimeout(expireQr, delay);
    return () => window.clearTimeout(timer);
  }, [display.expiresAt, display.qrString, display.status]);

  useEffect(() => {
    if (!isAuthorizedDevice) return undefined;

    const socket = io(getSocketUrl(), {
      path: '/socket.io',
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      timeout: 10000
    });
    const loadSnapshot = async () => {
      const response = await fetch(
        `/api/customer-display/state/${encodeURIComponent(deviceId)}`
      );
      if (!response.ok) {
        throw new Error(`Display state request failed (${response.status})`);
      }
      const result = await response.json();
      if (!result.success) {
        throw new Error(result.message || 'Display state is unavailable');
      }
      applyState(result.data);
      if (result.data?.orderId) joinOrderRoom(socket, result.data.orderId);
    };

    const onConnect = () => {
      setConnected(true);
      socket.emit('join_customer_display', deviceId, (result) => {
        if (!result?.success) {
          console.error('Unable to join customer display room:', result?.error);
        }
      });
      loadSnapshot().catch((error) => {
        console.error('Unable to restore customer display state:', error);
      });
    };

    const onCartUpdated = (data) => {
      if (orderRoomRef.current) {
        socket.emit('leave_room', `order_${orderRoomRef.current}`);
        orderRoomRef.current = null;
      }
      applyState(data);
    };

    const onQrisGenerated = (data) => {
      applyState(data);
      joinOrderRoom(socket, data?.orderId);
    };

    const onPaymentSuccess = (data) => {
      const incomingOrderId = data?.order_id ?? data?.orderId;
      if (!incomingOrderId || incomingOrderId !== orderRoomRef.current) return;
      setDisplay((current) => ({
        ...current,
        status: 'paid',
        qrString: null,
        message: 'Pembayaran berhasil diterima',
        updatedAt: Date.now()
      }));
    };

    const onDisplayCleared = (data) => {
      if (orderRoomRef.current) {
        socket.emit('leave_room', `order_${orderRoomRef.current}`);
        orderRoomRef.current = null;
      }
      applyState({ ...emptyDisplayState, ...data, status: 'idle', updatedAt: Date.now() });
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', () => setConnected(false));
    socket.on('connect_error', () => setConnected(false));
    socket.on('cart_updated', onCartUpdated);
    socket.on('qris_generated', onQrisGenerated);
    socket.on('payment_success', onPaymentSuccess);
    socket.on('display_cleared', onDisplayCleared);

    return () => {
      if (orderRoomRef.current) {
        socket.emit('leave_room', `order_${orderRoomRef.current}`);
      }
      socket.disconnect();
      orderRoomRef.current = null;
    };
  }, [applyState, deviceId, isAuthorizedDevice, joinOrderRoom]);

  const items = Array.isArray(display.cartItems) ? display.cartItems : [];
  const calculatedSubtotal = items.reduce(
    (sum, item) => sum + getItemPrice(item) * getItemQuantity(item),
    0
  );
  const orderTotal = Number(display.grandTotal) || calculatedSubtotal;
  const isPayment = display.status === 'payment' && Boolean(display.qrString);
  const isPaid = display.status === 'paid';
  const isExpired = display.status === 'expired';
  const providerName = /btn/i.test(display.provider || '') ? 'BTN QRIS' : 'QRIS';

  if (!isAuthorizedDevice) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#e7ede5] p-6 text-[#294337]">
        <p className="font-serif text-xl">Mengunci layar pada device yang dipilih...</p>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#e7ede5] p-3 font-sans text-[#24382f] sm:p-5 lg:h-screen lg:overflow-hidden">
      <div className="mx-auto flex min-h-[calc(100vh-1.5rem)] max-w-[1680px] flex-col gap-3 sm:min-h-[calc(100vh-2.5rem)] lg:h-full">
        <header className="flex items-center justify-between rounded-[24px] border border-white/80 bg-[#f7f8f3] px-5 py-3 shadow-[0_8px_30px_rgba(27,57,43,0.06)] sm:px-7">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#203b30] text-[#e2c491]">
              <Coffee size={23} strokeWidth={1.8} />
            </div>
            <div>
              <p className="font-serif text-xl font-bold tracking-tight text-[#233b30] sm:text-2xl">
                Baraja Coffee
              </p>
              <p className="text-[9px] font-semibold uppercase tracking-[0.24em] text-[#8a9a8d]">
                Customer display
              </p>
            </div>
          </div>
          <div className="flex items-center gap-4 sm:gap-7">
            <div className="hidden text-right sm:block">
              <p className="text-xs font-medium text-[#718176]">
                {clock.toLocaleDateString('id-ID', {
                  weekday: 'long',
                  day: 'numeric',
                  month: 'long'
                })}
              </p>
              <p className="font-serif text-lg font-semibold text-[#294337]">
                {clock.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}
              </p>
            </div>
            <div
              className={`flex items-center gap-2 rounded-full px-3 py-2 text-[10px] font-bold uppercase tracking-[0.12em] ${
                connected ? 'bg-[#e2efe5] text-[#477657]' : 'bg-[#f8e9df] text-[#aa6848]'
              }`}
              aria-live="polite"
            >
              {connected ? <Wifi size={14} /> : <WifiOff size={14} />}
              <span>{connected ? 'Terhubung' : 'Menyambungkan'}</span>
            </div>
          </div>
        </header>

        <section className="grid flex-1 gap-3 lg:min-h-0 lg:grid-cols-[0.88fr_1.12fr]">
          <aside className="relative flex min-h-[330px] flex-col justify-between overflow-hidden rounded-[30px] bg-[#203b30] p-7 text-[#f5f2e9] shadow-[0_18px_55px_rgba(28,56,42,0.14)] sm:p-10 lg:min-h-0">
            <div className="pointer-events-none absolute -right-20 -top-20 h-80 w-80 rounded-full border border-white/10" />
            <div className="pointer-events-none absolute -right-6 -top-6 h-52 w-52 rounded-full border border-white/10" />
            <div className="pointer-events-none absolute -bottom-36 -left-28 h-96 w-96 rounded-full bg-[#a7b49b]/10 blur-2xl" />

            <div className="relative">
              <div className="mb-12 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.07] px-3.5 py-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#d9c596]">
                <Sparkles size={13} />
                Crafted with care
              </div>
              <div className="mb-7 flex h-16 w-16 items-center justify-center rounded-[22px] border border-[#d9c596]/30 bg-[#d9c596]/10 text-[#e5cea0]">
                <Coffee size={34} strokeWidth={1.35} />
              </div>
              <p className="mb-3 text-xs font-semibold uppercase tracking-[0.28em] text-[#b8c5b5]">
                Selamat datang
              </p>
              <h1 className="max-w-lg font-serif text-4xl font-medium leading-[1.12] tracking-tight sm:text-5xl xl:text-6xl">
                Cerita baik
                <br />
                dimulai dari
                <br />
                <span className="italic text-[#dfc795]">secangkir kopi.</span>
              </h1>
              <p className="mt-6 max-w-sm text-sm leading-6 text-[#c2cfc3]">
                Diracik hangat, disajikan dengan hati. Nikmati momen Anda bersama Baraja.
              </p>
            </div>

            <div className="relative mt-10 flex items-end justify-between border-t border-white/15 pt-5">
              <div className="flex items-center gap-3 text-[#c6d1c5]">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-[#dfc795]">
                  <Leaf size={18} />
                </div>
                <div>
                  <p className="text-xs font-semibold text-white">Freshly prepared</p>
                  <p className="mt-0.5 text-[10px] text-[#aebdae]">For your everyday moments</p>
                </div>
              </div>
              <span className="hidden text-[10px] font-medium uppercase tracking-[0.2em] text-[#9caf9f] sm:inline">
                Good coffee, good company
              </span>
            </div>
          </aside>

          <section className="flex min-h-[560px] flex-col overflow-hidden rounded-[30px] border border-white/80 bg-[#fafaf6] shadow-[0_18px_55px_rgba(28,56,42,0.08)] lg:min-h-0">
            <div className="flex items-center justify-between border-b border-[#e7ebe3] px-6 py-5 sm:px-8">
              <div>
                <div className="flex items-center gap-2">
                  <ReceiptText size={17} className="text-[#748a77]" />
                  <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-[#819084]">
                    Ringkasan
                  </p>
                </div>
                <h2 className="mt-1 font-serif text-2xl font-semibold text-[#263d32] sm:text-3xl">
                  Pesanan Anda
                </h2>
              </div>
              <div className="text-right">
                <p className="text-[9px] font-semibold uppercase tracking-[0.18em] text-[#9aa69a]">
                  Terminal
                </p>
                <p className="mt-1 max-w-[140px] truncate text-xs font-semibold text-[#536759]">
                  {deviceId}
                </p>
              </div>
            </div>

            <div className="flex min-h-0 flex-1 flex-col px-6 pb-5 sm:px-8">
              {items.length > 0 ? (
                <div className="min-h-0 flex-1 overflow-y-auto py-3">
                  <div className="mb-2 flex items-center justify-between px-1 text-[9px] font-bold uppercase tracking-[0.17em] text-[#a0a99e]">
                    <span>Item</span>
                    <span>Jumlah</span>
                  </div>
                  <div className="divide-y divide-[#edf0e9]">
                    {items.map((item, index) => {
                      const quantity = getItemQuantity(item);
                      const price = getItemPrice(item);
                      return (
                        <article
                          key={item.id ?? item._id ?? `${item.name}-${index}`}
                          className="flex items-center justify-between gap-4 py-3.5"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#edf1e9] text-[#718773]">
                              <UtensilsCrossed size={16} />
                            </span>
                            <div className="min-w-0">
                              <p className="truncate text-sm font-semibold text-[#304539]">
                                {item.name ?? item.product_name ?? 'Menu'}
                              </p>
                              <p className="mt-1 text-[11px] text-[#98a397]">
                                {formatMoney(price)}
                              </p>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-5">
                            <span className="rounded-full bg-[#edf1e9] px-2.5 py-1 text-xs font-bold text-[#5b735f]">
                              ×{quantity}
                            </span>
                            <span className="w-24 text-right text-sm font-semibold text-[#3d5143]">
                              {formatMoney(price * quantity)}
                            </span>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="flex min-h-[220px] flex-1 flex-col items-center justify-center py-8 text-center">
                  <div className="mb-5 flex h-[76px] w-[76px] items-center justify-center rounded-[26px] bg-[#edf1e9] text-[#829582]">
                    <Coffee size={32} strokeWidth={1.5} />
                  </div>
                  <h3 className="font-serif text-2xl font-semibold text-[#354b3c]">
                    {display.message || 'Pesanan Anda akan tampil di sini'}
                  </h3>
                  <p className="mt-2 max-w-xs text-sm leading-6 text-[#8b988c]">
                    Silakan sampaikan pesanan Anda kepada barista kami.
                  </p>
                </div>
              )}

              {items.length > 0 && (
                <div className="mt-auto border-t border-[#e7ebe3] pt-4">
                  <div className="ml-auto max-w-sm space-y-2">
                    <div className="flex justify-between text-xs text-[#8b988c]">
                      <span>Subtotal</span>
                      <span>{formatMoney(display.subTotal || calculatedSubtotal)}</span>
                    </div>
                    {Number(display.tax) > 0 && (
                      <div className="flex justify-between text-xs text-[#8b988c]">
                        <span>Pajak</span>
                        <span>{formatMoney(display.tax)}</span>
                      </div>
                    )}
                    {Number(display.discount) > 0 && (
                      <div className="flex justify-between text-xs text-[#8b988c]">
                        <span>Diskon</span>
                        <span>-{formatMoney(display.discount)}</span>
                      </div>
                    )}
                    <div className="flex items-end justify-between border-t border-dashed border-[#dfe5dc] pt-3">
                      <span className="text-xs font-bold uppercase tracking-[0.16em] text-[#607364]">
                        Total
                      </span>
                      <span className="font-serif text-2xl font-bold text-[#263d32]">
                        {formatMoney(orderTotal)}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {isPayment && (
                <div className="mt-4 flex flex-col items-center gap-4 rounded-[22px] bg-[#eff3ec] p-4 sm:flex-row sm:justify-between sm:px-6">
                  <div className="flex items-center gap-3 text-center sm:text-left">
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-[#54765e] shadow-sm">
                      <QrCode size={19} />
                    </span>
                    <div>
                      <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#416149]">
                        {providerName}
                      </p>
                      <p className="mt-1 text-[11px] text-[#7b8b7d]">
                        Scan untuk menyelesaikan pembayaran
                      </p>
                    </div>
                  </div>
                  <div className="rounded-2xl bg-white p-2.5 shadow-[0_6px_18px_rgba(35,59,45,0.10)]">
                    {qrImage ? (
                      <img
                        src={qrImage}
                        width="132"
                        height="132"
                        alt={`${providerName} payment QR code`}
                      />
                    ) : (
                      <div className="flex h-[132px] w-[132px] items-center justify-center text-center text-[10px] text-[#819084]">
                        {qrError || 'Menyiapkan QR...'}
                      </div>
                    )}
                  </div>
                  <p className="font-serif text-xl font-bold text-[#294337] sm:text-right">
                    {formatMoney(display.amount ?? orderTotal)}
                  </p>
                </div>
              )}

              {isPaid && (
                <div className="mt-4 flex items-center gap-4 rounded-[22px] bg-[#e6f1e7] px-5 py-4 text-[#376848]">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#4b8a5c] text-white shadow-[0_5px_15px_rgba(65,126,78,0.2)]">
                    <Check size={24} strokeWidth={3} />
                  </span>
                  <div>
                    <p className="font-serif text-xl font-semibold">Pembayaran berhasil</p>
                    <p className="mt-1 text-xs text-[#66816a]">
                      Terima kasih, pesanan Anda sedang diproses.
                    </p>
                  </div>
                </div>
              )}

              {isExpired && (
                <div className="mt-4 rounded-[22px] border border-[#f1d8cd] bg-[#fff5f0] px-5 py-4 text-center text-sm text-[#9b5b43]">
                  {display.message || 'QR pembayaran telah kedaluwarsa.'} Silakan minta kasir
                  membuat QR baru.
                </div>
              )}

              {items.length > 0 && !isPayment && !isPaid && !isExpired && (
                <div className="mt-4 flex items-center justify-center gap-2 rounded-full bg-[#f1f3ee] py-2.5 text-[10px] font-semibold uppercase tracking-[0.15em] text-[#7f8d80]">
                  <Clock3 size={13} />
                  Menunggu pilihan pembayaran di kasir
                </div>
              )}
            </div>
          </section>
        </section>

        <footer className="flex items-center justify-center gap-2 pb-0.5 text-[9px] font-medium uppercase tracking-[0.2em] text-[#8b998c]">
          <span>Made for good moments</span>
          <span className="h-1 w-1 rounded-full bg-[#b4c0b4]" />
          <span>Baraja Coffee</span>
        </footer>
      </div>
    </main>
  );
}
