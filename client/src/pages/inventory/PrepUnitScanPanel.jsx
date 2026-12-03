import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import PropTypes from 'prop-types';
import axios from '@/lib/axios';

const errorText = (error) =>
  error.response?.data?.message || error.message || 'Scan QR prep gagal.';

function getScannerDeviceId() {
  const key = 'baraja-prep-web-device-id';
  let deviceId = window.localStorage.getItem(key);
  if (!deviceId) {
    deviceId = window.crypto?.randomUUID?.() ||
      `web-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(key, deviceId);
  }
  return deviceId;
}

export default function PrepUnitScanPanel({ outletId, enabled }) {
  const [orders, setOrders] = useState([]);
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [selectedItemId, setSelectedItemId] = useState('');
  const [scanValue, setScanValue] = useState('');
  const [loading, setLoading] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const inputRef = useRef(null);
  const pendingRef = useRef(null);

  const selectedOrder = useMemo(
    () => orders.find((order) => order._id === selectedOrderId),
    [orders, selectedOrderId]
  );
  const selectedItems = selectedOrder?.items || [];

  const loadOrders = useCallback(async () => {
    if (!outletId || !enabled) {
      setOrders([]);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const response = await axios.get('/api/product/prep/orders', {
        params: { outletId }
      });
      const nextOrders = response.data.data || [];
      setOrders(nextOrders);
      setSelectedOrderId((current) =>
        nextOrders.some((order) => order._id === current)
          ? current
          : nextOrders[0]?._id || ''
      );
    } catch (requestError) {
      setError(errorText(requestError));
    } finally {
      setLoading(false);
    }
  }, [outletId, enabled]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  useEffect(() => {
    setSelectedItemId((current) =>
      selectedOrder?.items?.some((item) => item._id === current)
        ? current
        : selectedOrder?.items?.[0]?._id || ''
    );
  }, [selectedOrder]);

  const waitForAttempt = async (attemptId) => {
    for (let index = 0; index < 15; index += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 800));
      const response = await axios.get(`/api/product/prep/scans/${attemptId}`);
      const attempt = response.data.data;
      if (attempt.status === 'SYNCED' || attempt.status === 'REJECTED') return attempt;
    }
    throw new Error('Scan masih diproses. Kirim ulang kode yang sama untuk memeriksa status tanpa menggandakan konsumsi.');
  };

  const submitScan = async (event) => {
    event.preventDefault();
    const token = scanValue.trim();
    if (!token || !selectedOrderId || !selectedItemId || processing) return;
    setError('');
    setMessage('');
    setProcessing(true);
    const scanFingerprint = `${token}:${selectedOrderId}:${selectedItemId}`;
    if (pendingRef.current?.fingerprint !== scanFingerprint) {
      pendingRef.current = {
        fingerprint: scanFingerprint,
        idempotencyKey: window.crypto?.randomUUID?.() ||
          `scan-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
      };
    }

    try {
      const response = await axios.post('/api/product/prep/scans', {
        token,
        orderId: selectedOrderId,
        orderItemId: selectedItemId,
        outletId,
        deviceId: getScannerDeviceId(),
        idempotencyKey: pendingRef.current.idempotencyKey,
        scannedAt: new Date().toISOString()
      });
      const attemptId = response.data.data?.attempt?._id;
      if (!attemptId) throw new Error('Server tidak mengembalikan scan attempt.');
      const attempt = await waitForAttempt(attemptId);
      if (attempt.status === 'SYNCED') {
        setMessage(attempt.resultMessage || 'Unit berhasil dikonsumsi untuk item order.');
        await loadOrders();
      } else {
        setError(attempt.resultMessage || 'QR ditolak; stok prep tidak berubah.');
      }
      pendingRef.current = null;
      setScanValue('');
    } catch (requestError) {
      setError(errorText(requestError));
    } finally {
      setProcessing(false);
      window.setTimeout(() => inputRef.current?.focus(), 0);
    }
  };

  if (!enabled) return null;

  return (
    <section className="rounded-xl border border-blue-200 bg-white p-5 shadow-sm">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Scan QR untuk pemakaian prep</h2>
          <p className="mt-1 text-sm text-slate-500">
            Gunakan scanner USB/Bluetooth mode keyboard, fokuskan kolom scan, lalu arahkan scanner ke stiker. Scanner kamera tersedia di aplikasi staf.
          </p>
        </div>
        <button
          type="button"
          onClick={loadOrders}
          disabled={loading || processing}
          className="rounded-lg border px-3 py-2 text-sm text-slate-700 disabled:opacity-50"
        >
          {loading ? 'Memuat order…' : 'Muat ulang order'}
        </button>
      </div>

      {error && <div role="alert" className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {message && <div role="status" className="mb-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{message}</div>}

      <div className="grid gap-3 md:grid-cols-2">
        <label className="text-sm font-medium text-slate-700">
          Order
          <select
            value={selectedOrderId}
            onChange={(event) => setSelectedOrderId(event.target.value)}
            disabled={loading || processing || !orders.length}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2.5"
          >
            <option value="">Pilih order</option>
            {orders.map((order) => (
              <option key={order._id} value={order._id}>
                {order.order_id} · {order.status}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium text-slate-700">
          Item order
          <select
            value={selectedItemId}
            onChange={(event) => setSelectedItemId(event.target.value)}
            disabled={processing || !selectedItems.length}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2.5"
          >
            <option value="">Pilih item</option>
            {selectedItems.map((item) => (
              <option key={item._id} value={item._id}>
                {item.name} · qty {item.quantity}
              </option>
            ))}
          </select>
        </label>
      </div>

      <form onSubmit={submitScan} className="mt-4 flex flex-col gap-2 sm:flex-row">
        <input
          ref={inputRef}
          autoFocus
          value={scanValue}
          onChange={(event) => setScanValue(event.target.value)}
          placeholder="Fokuskan di sini, lalu scan QR unit prep"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          disabled={processing || !selectedOrderId || !selectedItemId}
          className="min-w-0 flex-1 rounded-lg border border-blue-300 p-3 font-mono text-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100"
        />
        <button
          type="submit"
          disabled={processing || !scanValue.trim() || !selectedOrderId || !selectedItemId}
          className="rounded-lg bg-blue-700 px-5 py-3 text-sm font-bold text-white disabled:opacity-50"
        >
          {processing ? 'Memproses scan…' : 'Gunakan unit'}
        </button>
      </form>

      {!loading && !orders.length && (
        <p className="mt-3 text-sm text-slate-500">Tidak ada order berjalan yang membutuhkan produk prep unit di outlet ini.</p>
      )}
    </section>
  );
}

PrepUnitScanPanel.propTypes = {
  outletId: PropTypes.string.isRequired,
  enabled: PropTypes.bool.isRequired
};
