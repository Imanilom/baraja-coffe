import { useCallback, useEffect, useMemo, useState } from 'react';
import axios from '@/lib/axios';
import { useSelector } from 'react-redux';
import { Check, ClipboardCheck, PackageCheck, RefreshCw, X } from 'lucide-react';

const receiptStatuses = [
  'submitted',
  'verified',
  'pending_approval',
  'approved',
  'posted',
  'rejected'
];

const formatError = (error) =>
  error.response?.data?.message || error.message || 'Permintaan gagal diproses';

export default function ReceivingIntegrationPage() {
  const { currentUser } = useSelector((state) => state.user);
  const role = String(currentUser?.role?.name || currentUser?.role || '').toLowerCase();
  const canApprove = ['leader', 'supervisor', 'admin', 'superadmin'].includes(role);
  const canReceive = ['inventory', 'operational', 'admin', 'superadmin'].includes(role);
  const canPost = canReceive;
  const canManageMappings = ['admin', 'superadmin'].includes(role);
  const [statusFilter, setStatusFilter] = useState('');
  const [receipts, setReceipts] = useState([]);
  const [selected, setSelected] = useState(null);
  const [warehouses, setWarehouses] = useState([]);
  const [mappings, setMappings] = useState([]);
  const [tab, setTab] = useState('receipts');
  const [draftItems, setDraftItems] = useState([]);
  const [mappingDraft, setMappingDraft] = useState({
    entityType: 'PRODUCT',
    externalId: '',
    internalId: '',
    inventoryUnit: '',
    conversionFactor: '1'
  });
  const [rejectionReason, setRejectionReason] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const fetchReceipts = useCallback(async () => {
    const params = new URLSearchParams({ limit: '100' });
    if (statusFilter) params.set('status', statusFilter);
    const response = await axios.get(`/api/integration/receivings?${params.toString()}`);
    setReceipts(response.data.data.receipts || []);
  }, [statusFilter]);

  const fetchMappings = useCallback(async () => {
    const response = await axios.get('/api/integration/mappings');
    setMappings(response.data.data || []);
  }, []);

  const fetchWarehouses = useCallback(async () => {
    const response = await axios.get('/api/warehouses?isActive=true&limit=100');
    setWarehouses(response.data.data || []);
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      await Promise.all([fetchReceipts(), fetchWarehouses()]);
      if (canManageMappings) await fetchMappings();
    } catch (requestError) {
      setError(formatError(requestError));
    } finally {
      setLoading(false);
    }
  }, [canManageMappings, fetchMappings, fetchReceipts, fetchWarehouses]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const selectReceipt = async (receiptId) => {
    setLoading(true);
    setError('');
    try {
      const response = await axios.get(`/api/integration/receivings/${receiptId}`);
      const receipt = response.data.data;
      setSelected(receipt);
      setDraftItems((receipt.items || []).map((item) => ({
        item_id: item._id,
        accepted_qty: item.acceptedQty,
        rejected_qty: item.rejectedQty,
        warehouse_id: item.warehouseId?._id || item.warehouseId || '',
        conversion_factor: item.conversionFactor || 1,
        inventory_unit: item.inventoryUnit || item.productId?.unit || '',
        notes: item.notes || ''
      })));
    } catch (requestError) {
      setError(formatError(requestError));
    } finally {
      setLoading(false);
    }
  };

  const updateDraft = (itemId, field, value) => {
    setDraftItems((items) => items.map((item) =>
      item.item_id === itemId ? { ...item, [field]: value } : item
    ));
  };

  const runAction = async (action, body = {}) => {
    if (!selected) return;
    setLoading(true);
    setError('');
    try {
      await axios.post(`/api/integration/receivings/${selected._id}/${action}`, body);
      await Promise.all([loadData(), selectReceipt(selected._id)]);
    } catch (requestError) {
      setError(formatError(requestError));
    } finally {
      setLoading(false);
    }
  };

  const statusCounts = useMemo(() => receipts.reduce((counts, receipt) => {
    counts[receipt.status] = (counts[receipt.status] || 0) + 1;
    return counts;
  }, {}), [receipts]);

  const saveMapping = async (event) => {
    event.preventDefault();
    setLoading(true);
    setError('');
    try {
      await axios.put('/api/integration/mappings', {
        ...mappingDraft,
        conversionFactor: Number(mappingDraft.conversionFactor),
        internalId: mappingDraft.entityType === 'UNIT' ? undefined : mappingDraft.internalId
      });
      setMappingDraft((current) => ({ ...current, externalId: '', internalId: '' }));
      await fetchMappings();
    } catch (requestError) {
      setError(formatError(requestError));
    } finally {
      setLoading(false);
    }
  };

  const deactivateMapping = async (id) => {
    setLoading(true);
    setError('');
    try {
      await axios.delete(`/api/integration/mappings/${id}`);
      await fetchMappings();
    } catch (requestError) {
      setError(formatError(requestError));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Goods Receiving</h1>
          <p className="mt-1 text-sm text-slate-500">
            Verifikasi penerimaan Baraja Store, approval, dan posting stok gudang.
          </p>
        </div>
        <button
          type="button"
          onClick={loadData}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg border bg-white px-3 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50"
        >
          <RefreshCw className="h-4 w-4" /> Muat ulang
        </button>
      </div>

      <div className="flex gap-2 border-b">
        <button
          type="button"
          onClick={() => setTab('receipts')}
          className={`border-b-2 px-4 py-2 text-sm font-semibold ${tab === 'receipts' ? 'border-emerald-600 text-emerald-700' : 'border-transparent text-slate-500'}`}
        >
          Penerimaan
        </button>
        {canManageMappings && (
          <button
            type="button"
            onClick={() => setTab('mappings')}
            className={`border-b-2 px-4 py-2 text-sm font-semibold ${tab === 'mappings' ? 'border-emerald-600 text-emerald-700' : 'border-transparent text-slate-500'}`}
          >
            Mapping Integrasi
          </button>
        )}
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {tab === 'mappings' && canManageMappings ? (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
          <form onSubmit={saveMapping} className="space-y-4 rounded-xl border bg-white p-5 shadow-sm">
            <h2 className="font-bold text-slate-900">Tambah / ubah mapping</h2>
            <label className="block text-sm font-medium text-slate-700">
              Jenis
              <select
                value={mappingDraft.entityType}
                onChange={(event) => setMappingDraft({ ...mappingDraft, entityType: event.target.value })}
                className="mt-1 w-full rounded-lg border px-3 py-2"
              >
                {['PRODUCT', 'WAREHOUSE', 'SUPPLIER', 'UNIT'].map((type) => <option key={type}>{type}</option>)}
              </select>
            </label>
            <label className="block text-sm font-medium text-slate-700">
              ID eksternal Baraja Store
              <input
                required
                value={mappingDraft.externalId}
                onChange={(event) => setMappingDraft({ ...mappingDraft, externalId: event.target.value })}
                className="mt-1 w-full rounded-lg border px-3 py-2"
              />
            </label>
            {mappingDraft.entityType !== 'UNIT' && (
              <label className="block text-sm font-medium text-slate-700">
                ID internal Amphitheater
                <input
                  required
                  value={mappingDraft.internalId}
                  onChange={(event) => setMappingDraft({ ...mappingDraft, internalId: event.target.value })}
                  className="mt-1 w-full rounded-lg border px-3 py-2"
                />
              </label>
            )}
            {mappingDraft.entityType === 'UNIT' && (
              <label className="block text-sm font-medium text-slate-700">
                Satuan stok Amphitheater
                <input
                  required
                  value={mappingDraft.inventoryUnit}
                  onChange={(event) => setMappingDraft({ ...mappingDraft, inventoryUnit: event.target.value })}
                  className="mt-1 w-full rounded-lg border px-3 py-2"
                />
              </label>
            )}
            <label className="block text-sm font-medium text-slate-700">
              Faktor konversi
              <input
                type="number"
                min="0.000000001"
                step="any"
                required
                value={mappingDraft.conversionFactor}
                onChange={(event) => setMappingDraft({ ...mappingDraft, conversionFactor: event.target.value })}
                className="mt-1 w-full rounded-lg border px-3 py-2"
              />
            </label>
            <button disabled={loading} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
              Simpan mapping
            </button>
          </form>

          <div className="overflow-hidden rounded-xl border bg-white shadow-sm">
            <div className="border-b px-5 py-4">
              <h2 className="font-bold text-slate-900">Mapping aktif / nonaktif</h2>
            </div>
            <div className="divide-y">
              {mappings.map((mapping) => (
                <div key={mapping._id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
                  <div>
                    <p className="font-semibold text-slate-800">{mapping.entityType} · {mapping.externalId}</p>
                    <p className="text-xs text-slate-500">
                      Tujuan: {mapping.internalId || mapping.inventoryUnit} · Faktor: {mapping.conversionFactor}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!mapping.isActive || loading}
                    onClick={() => deactivateMapping(mapping._id)}
                    className="rounded-md border px-2 py-1 text-xs font-semibold text-rose-700 disabled:opacity-40"
                  >
                    Nonaktifkan
                  </button>
                </div>
              ))}
              {!mappings.length && <p className="p-5 text-sm text-slate-500">Belum ada mapping.</p>}
            </div>
          </div>
        </div>
      ) : (
        <div className="grid gap-6 xl:grid-cols-[minmax(280px,0.8fr)_minmax(0,2fr)]">
          <section className="overflow-hidden rounded-xl border bg-white shadow-sm">
            <div className="space-y-3 border-b p-4">
              <div className="flex items-center justify-between">
                <h2 className="font-bold text-slate-900">Daftar penerimaan</h2>
                <span className="text-xs text-slate-500">{receipts.length} dokumen</span>
              </div>
              <select
                value={statusFilter}
                onChange={(event) => setStatusFilter(event.target.value)}
                className="w-full rounded-lg border px-3 py-2 text-sm"
              >
                <option value="">Semua status</option>
                {receiptStatuses.map((status) => <option key={status} value={status}>{status} ({statusCounts[status] || 0})</option>)}
              </select>
            </div>
            <div className="max-h-[70vh] divide-y overflow-y-auto">
              {receipts.map((receipt) => (
                <button
                  key={receipt._id}
                  type="button"
                  onClick={() => selectReceipt(receipt._id)}
                  className={`w-full px-4 py-3 text-left hover:bg-slate-50 ${selected?._id === receipt._id ? 'bg-emerald-50' : ''}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-bold text-slate-800">{receipt.receiptNumber}</span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-600">{receipt.status}</span>
                  </div>
                  <span className="mt-1 block text-xs text-slate-500">{new Date(receipt.receivedAt).toLocaleString()}</span>
                </button>
              ))}
              {!receipts.length && (
                <p className="p-5 text-sm text-slate-500">{loading ? 'Memuat...' : 'Belum ada penerimaan.'}</p>
              )}
            </div>
          </section>

          {!selected ? (
            <section className="flex min-h-60 items-center justify-center rounded-xl border border-dashed bg-white p-8 text-center text-sm text-slate-500">
              Pilih dokumen untuk verifikasi, approval, atau melihat ledger stok.
            </section>
          ) : (
            <section className="space-y-5 rounded-xl border bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-900">{selected.receiptNumber}</h2>
                  <p className="text-xs text-slate-500">
                    Marketlist {selected.source.externalMarketlistId} · Diterima {new Date(selected.receivedAt).toLocaleString()}
                  </p>
                </div>
                <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold uppercase text-emerald-800">{selected.status}</span>
              </div>

              {selected.rejectionReason && (
                <p className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">Alasan penolakan: {selected.rejectionReason}</p>
              )}

              <div className="space-y-3">
                {(selected.items || []).map((item) => {
                  const draft = draftItems.find((line) => line.item_id === item._id) || {};
                  return (
                    <div key={item._id} className="rounded-lg border p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h3 className="font-bold text-slate-800">{item.productId?.name || item.source.externalProductId}</h3>
                          <p className="text-xs text-slate-500">
                            Terima {item.receivedQty} {item.sourceUnit} · Dibeli {item.purchasedQty} · Sisa {item.remainingQty}
                            {item.receivedWasteQty > 0 && ` · Waste saat penerimaan ${item.receivedWasteQty} ${item.sourceUnit}`}
                          </p>
                        </div>
                        {item.movementId && (
                          <span className="rounded bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-700">
                            Ledger {item.movementId._id || item.movementId}
                          </span>
                        )}
                      </div>

                      {['submitted', 'rejected'].includes(selected.status) ? (
                        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                          <label className="text-xs font-semibold text-slate-600">
                            Diterima layak
                            <input
                              type="number"
                              min="0"
                              max={Math.max(
                                0,
                                item.receivedQty -
                                  Number(draft.rejected_qty ?? item.rejectedQty) -
                                  (item.receivedWasteQty || 0)
                              )}
                              step="any"
                              value={draft.accepted_qty ?? ''}
                              onChange={(event) => updateDraft(item._id, 'accepted_qty', Number(event.target.value))}
                              className="mt-1 w-full rounded border px-2 py-2 text-sm"
                            />
                          </label>
                          <label className="text-xs font-semibold text-slate-600">
                            Ditolak
                            <input
                              type="number"
                              min="0"
                              max={Math.max(
                                0,
                                item.receivedQty -
                                  Number(draft.accepted_qty ?? item.acceptedQty) -
                                  (item.receivedWasteQty || 0)
                              )}
                              step="any"
                              value={draft.rejected_qty ?? ''}
                              onChange={(event) => updateDraft(item._id, 'rejected_qty', Number(event.target.value))}
                              className="mt-1 w-full rounded border px-2 py-2 text-sm"
                            />
                          </label>
                          <label className="text-xs font-semibold text-slate-600">
                            Gudang
                            <select
                              value={draft.warehouse_id || ''}
                              onChange={(event) => updateDraft(item._id, 'warehouse_id', event.target.value)}
                              className="mt-1 w-full rounded border px-2 py-2 text-sm"
                            >
                              <option value="">Pilih gudang</option>
                              {warehouses.map((warehouse) => (
                                <option key={warehouse._id} value={warehouse._id}>{warehouse.name} ({warehouse.code})</option>
                              ))}
                            </select>
                          </label>
                          <label className="text-xs font-semibold text-slate-600">
                            Satuan stok
                            <input
                              value={draft.inventory_unit || ''}
                              onChange={(event) => updateDraft(item._id, 'inventory_unit', event.target.value)}
                              className="mt-1 w-full rounded border px-2 py-2 text-sm"
                            />
                          </label>
                          <label className="text-xs font-semibold text-slate-600">
                            Faktor konversi
                            <input
                              type="number"
                              min="0.000000001"
                              step="any"
                              value={draft.conversion_factor ?? 1}
                              onChange={(event) => updateDraft(item._id, 'conversion_factor', Number(event.target.value))}
                              className="mt-1 w-full rounded border px-2 py-2 text-sm"
                            />
                          </label>
                        </div>
                      ) : (
                        <div className="mt-3 flex flex-wrap gap-4 text-xs text-slate-600">
                          <span>Layak: {item.acceptedQty} {item.sourceUnit}</span>
                          {item.receivedWasteQty > 0 && (
                            <span className="font-semibold text-amber-700">
                              Waste penerimaan: {item.receivedWasteQty} {item.sourceUnit}
                            </span>
                          )}
                          <span>Ditolak: {item.rejectedQty} {item.sourceUnit}</span>
                          <span>Stok: {item.postedQty} {item.inventoryUnit}</span>
                          <span>Gudang: {item.warehouseId?.name || '-'}</span>
                          {item.movementId?.balanceBefore !== undefined && (
                            <span>Saldo: {item.movementId.balanceBefore} → {item.movementId.balanceAfter}</span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap gap-2 border-t pt-4">
                {['submitted', 'rejected'].includes(selected.status) && canReceive && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => runAction('verify', { items: draftItems })}
                    className="inline-flex items-center gap-2 rounded-lg bg-sky-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
                  >
                    <ClipboardCheck className="h-4 w-4" /> Verifikasi
                  </button>
                )}
                {selected.status === 'verified' && canReceive && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => runAction('submit-approval')}
                    className="rounded-lg bg-indigo-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
                  >
                    Ajukan approval
                  </button>
                )}
                {selected.status === 'pending_approval' && canApprove && (
                  <>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => runAction('approve')}
                      className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
                    >
                      <Check className="h-4 w-4" /> Approve
                    </button>
                    <button
                      type="button"
                      disabled={loading || !rejectionReason.trim()}
                      onClick={() => runAction('reject', { reason: rejectionReason })}
                      className="inline-flex items-center gap-2 rounded-lg border border-rose-200 px-4 py-2 text-sm font-bold text-rose-700 disabled:opacity-50"
                    >
                      <X className="h-4 w-4" /> Reject
                    </button>
                    <input
                      value={rejectionReason}
                      onChange={(event) => setRejectionReason(event.target.value)}
                      placeholder="Alasan penolakan"
                      className="min-w-52 rounded-lg border px-3 py-2 text-sm"
                    />
                  </>
                )}
                {selected.status === 'approved' && canPost && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => runAction('post')}
                    className="inline-flex items-center gap-2 rounded-lg bg-emerald-800 px-4 py-2 text-sm font-bold text-white disabled:opacity-50"
                  >
                    <PackageCheck className="h-4 w-4" /> Posting ke stok & ledger
                  </button>
                )}
              </div>

              {selected.history?.length > 0 && (
                <div className="border-t pt-4">
                  <h3 className="mb-2 text-sm font-bold text-slate-800">Riwayat</h3>
                  <div className="space-y-1">
                    {selected.history.map((entry, index) => (
                      <p key={`${entry.action}-${index}`} className="text-xs text-slate-500">
                        {new Date(entry.at).toLocaleString()} · {entry.action} {entry.notes ? `· ${entry.notes}` : ''}
                      </p>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
