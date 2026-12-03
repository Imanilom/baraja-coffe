import { useCallback, useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import axios from '@/lib/axios';
import { useSelector } from 'react-redux';
import PrepUnitScanPanel from './PrepUnitScanPanel';

const errorText = (error) =>
  error.response?.data?.message || error.message || 'Permintaan gagal diproses';

const outletIdOf = (outlet) => outlet?._id || outlet?.outletId?._id || outlet?.outletId || '';

export default function PrepTrackingPage() {
  const { currentUser } = useSelector((state) => state.user);
  const [outlets, setOutlets] = useState([]);
  const [products, setProducts] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [definitions, setDefinitions] = useState([]);
  const [batches, setBatches] = useState([]);
  const [selectedOutletId, setSelectedOutletId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [labelSet, setLabelSet] = useState([]);
  const [labelImages, setLabelImages] = useState({});
  const [showDefinitionForm, setShowDefinitionForm] = useState(false);
  const [definitionForm, setDefinitionForm] = useState({
    code: '',
    name: '',
    outputProductId: '',
    standardOutputQuantity: '',
    outputUnit: '',
    portionQuantity: '',
    portionUnit: '',
    shelfLifeHours: '24',
    inputs: [{ productId: '', quantity: '', unit: '' }]
  });
  const [batchForm, setBatchForm] = useState({
    prepDefinitionId: '',
    warehouseId: '',
    batchNumber: '',
    inputQuantity: ''
  });

  const selectedOutlet = useMemo(
    () => outlets.find((outlet) => outlet._id === selectedOutletId),
    [outlets, selectedOutletId]
  );
  const isOutletEnabled = Boolean(selectedOutlet?.prepTracking?.enabled);
  const role = String(currentUser?.role?.name || currentUser?.role || '').toLowerCase();
  const canEnableTracking = ['admin', 'superadmin'].includes(role);

  const loadWorkspace = useCallback(async () => {
    if (!selectedOutletId) return;
    setBusy(true);
    setError('');
    try {
      const [definitionResponse, batchResponse] = await Promise.all([
        axios.get('/api/product/prep/definitions', { params: { outletId: selectedOutletId } }),
        axios.get('/api/product/prep/batches', { params: { outletId: selectedOutletId } })
      ]);
      setDefinitions(definitionResponse.data.data || []);
      setBatches(batchResponse.data.data || []);
    } catch (requestError) {
      setError(errorText(requestError));
    } finally {
      setBusy(false);
    }
  }, [selectedOutletId]);

  useEffect(() => {
    let active = true;
    Promise.all([
      axios.get('/api/outlet?isActive=true'),
      axios.get('/api/marketlist/products'),
      axios.get('/api/warehouses?isActive=true&limit=100')
    ]).then(([outletResponse, productResponse, warehouseResponse]) => {
      if (!active) return;
      const outletsFromApi = outletResponse.data.data || [];
      const userRole = String(currentUser?.role?.name || currentUser?.role || '').toLowerCase();
      const allowedOutletIds = (currentUser?.outlet || []).map(outletIdOf);
      const availableOutlets = ['admin', 'superadmin'].includes(userRole)
        ? outletsFromApi
        : outletsFromApi.filter((outlet) => allowedOutletIds.includes(outlet._id));
      setOutlets(availableOutlets);
      setProducts(productResponse.data.data || []);
      setWarehouses(warehouseResponse.data.data || []);
      const userOutletId = outletIdOf(currentUser?.outlet?.[0]);
      setSelectedOutletId(
        availableOutlets.some((outlet) => outlet._id === userOutletId)
          ? userOutletId
          : availableOutlets[0]?._id || ''
      );
    }).catch((requestError) => {
      if (active) setError(errorText(requestError));
    });
    return () => { active = false; };
  }, [currentUser?.outlet, currentUser?.role]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  useEffect(() => {
    if (batches.some((batch) => batch.status === 'APPROVED')) {
      const timer = window.setInterval(loadWorkspace, 3000);
      return () => window.clearInterval(timer);
    }
    return undefined;
  }, [batches, loadWorkspace]);

  useEffect(() => {
    let active = true;
    Promise.all(labelSet.map(async (unit) => [
      unit._id,
      await QRCode.toDataURL(unit.qrToken, { width: 180, margin: 1 })
    ])).then((entries) => {
      if (active) setLabelImages(Object.fromEntries(entries));
    }).catch((generationError) => {
      if (active) setError(errorText(generationError));
    });
    return () => { active = false; };
  }, [labelSet]);

  const run = async (action) => {
    setBusy(true);
    setError('');
    try {
      await action();
      await loadWorkspace();
    } catch (requestError) {
      setError(errorText(requestError));
    } finally {
      setBusy(false);
    }
  };

  const updateInput = (index, field, value) => {
    setDefinitionForm((form) => ({
      ...form,
      inputs: form.inputs.map((input, inputIndex) =>
        inputIndex === index ? { ...input, [field]: value } : input)
    }));
  };

  const createDefinition = (event) => {
    event.preventDefault();
    run(async () => {
      await axios.post('/api/product/prep/definitions', {
        outletId: selectedOutletId,
        code: definitionForm.code,
        name: definitionForm.name,
        outputProductId: definitionForm.outputProductId,
        standardOutputQuantity: Number(definitionForm.standardOutputQuantity),
        outputUnit: definitionForm.outputUnit,
        portionQuantity: Number(definitionForm.portionQuantity),
        portionUnit: definitionForm.portionUnit,
        shelfLifeHours: Number(definitionForm.shelfLifeHours),
        inputIngredients: definitionForm.inputs.map((input) => ({
          productId: input.productId,
          quantity: Number(input.quantity),
          unit: input.unit
        }))
      });
      setShowDefinitionForm(false);
      setDefinitionForm({
        code: '', name: '', outputProductId: '', standardOutputQuantity: '',
        outputUnit: '', portionQuantity: '', portionUnit: '', shelfLifeHours: '24',
        inputs: [{ productId: '', quantity: '', unit: '' }]
      });
    });
  };

  const createBatch = (event) => {
    event.preventDefault();
    const definition = definitions.find((item) => item._id === batchForm.prepDefinitionId);
    if (!definition) return;
    run(async () => {
      await axios.post('/api/product/prep/batches', {
        outletId: selectedOutletId,
        prepDefinitionId: definition._id,
        warehouseId: batchForm.warehouseId,
        batchNumber: batchForm.batchNumber,
        inputs: definition.inputIngredients.map((input, index) => ({
          productId: input.productId?._id || input.productId,
          quantity: Number(index === 0 && batchForm.inputQuantity
            ? batchForm.inputQuantity
            : input.quantity),
          unit: input.unit
        }))
      });
      setBatchForm({ prepDefinitionId: '', warehouseId: '', batchNumber: '', inputQuantity: '' });
    });
  };

  const submitBatch = (batch) => {
    const quantity = window.prompt(`Hasil aktual (${batch.outputUnit})`);
    if (!quantity) return;
    run(() => axios.post(`/api/product/prep/batches/${batch._id}/submit`, {
      actualOutputQuantity: Number(quantity)
    }));
  };

  const approveBatch = (batch) => run(() => axios.post(
    `/api/product/prep/batches/${batch._id}/decision`,
    { decision: 'approve' }
  ));

  const rejectBatch = (batch) => {
    const reason = window.prompt('Alasan penolakan batch');
    if (!reason) return;
    run(() => axios.post(`/api/product/prep/batches/${batch._id}/decision`, {
      decision: 'reject',
      reason
    }));
  };

  const postBatch = (batch) => run(() =>
    axios.post(`/api/product/prep/batches/${batch._id}/post`));

  const showLabels = (batch) => run(async () => {
    const response = await axios.get(`/api/product/prep/batches/${batch._id}/labels`);
    setLabelSet(response.data.data || []);
  });

  const enableOutlet = () => run(async () => {
    await axios.patch(`/api/outlet/${selectedOutletId}/prep-tracking`, { enabled: true });
    setOutlets((current) => current.map((outlet) =>
      outlet._id === selectedOutletId
        ? { ...outlet, prepTracking: { ...outlet.prepTracking, enabled: true } }
        : outlet
    ));
  });

  const enableUnitTracking = (product) => run(async () => {
    if (!window.confirm(`Aktifkan unit tracking untuk ${product.name}?`)) return;
    await axios.patch(`/api/marketlist/product/${product._id}`, { trackingMode: 'UNIT' });
    setProducts((current) => current.map((item) =>
      item._id === product._id ? { ...item, trackingMode: 'UNIT' } : item
    ));
  });

  return (
    <div className="space-y-6 p-4 md:p-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">Inventory</p>
          <h1 className="text-2xl font-bold text-slate-900">Prep batch & unit stock</h1>
          <p className="mt-1 text-sm text-slate-500">Produksi, persetujuan, posting stok, dan label QR unit.</p>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor="prep-outlet" className="text-sm font-medium text-slate-600">Outlet</label>
          <select
            id="prep-outlet"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            value={selectedOutletId}
            onChange={(event) => setSelectedOutletId(event.target.value)}
          >
            {outlets.map((outlet) => (
              <option key={outlet._id} value={outlet._id}>{outlet.name}</option>
            ))}
          </select>
        </div>
      </header>

      {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {!isOutletEnabled && selectedOutlet && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
          <span>Prep tracking belum aktif untuk outlet ini.</span>
          {canEnableTracking && <button className="rounded-lg bg-amber-700 px-4 py-2 text-white" onClick={enableOutlet}>Aktifkan</button>}
        </div>
      )}

      {isOutletEnabled && (
        <>
          <PrepUnitScanPanel outletId={selectedOutletId} enabled={isOutletEnabled} />
          <section className="grid gap-6 xl:grid-cols-2">
            <div className="rounded-xl border bg-white p-5 shadow-sm">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-lg font-semibold">Definisi prep</h2>
                <button className="rounded-lg bg-emerald-700 px-3 py-2 text-sm font-medium text-white" onClick={() => setShowDefinitionForm((shown) => !shown)}>
                  {showDefinitionForm ? 'Tutup' : 'Tambah definisi'}
                </button>
              </div>
              {showDefinitionForm && (
                <form className="space-y-3 border-b pb-5" onSubmit={createDefinition}>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <input required placeholder="Kode" className="rounded border p-2" value={definitionForm.code} onChange={(e) => setDefinitionForm({ ...definitionForm, code: e.target.value })} />
                    <input required placeholder="Nama" className="rounded border p-2" value={definitionForm.name} onChange={(e) => setDefinitionForm({ ...definitionForm, name: e.target.value })} />
                  </div>
                  <label className="block text-sm font-medium">Produk output (harus UNIT)</label>
                  <div className="flex gap-2">
                    <select required className="min-w-0 flex-1 rounded border p-2" value={definitionForm.outputProductId} onChange={(e) => {
                      const product = products.find((item) => item._id === e.target.value);
                      setDefinitionForm({
                        ...definitionForm,
                        outputProductId: e.target.value,
                        outputUnit: product?.unit || definitionForm.outputUnit,
                        portionUnit: product?.unit || definitionForm.portionUnit
                      });
                    }}>
                      <option value="">Pilih produk</option>
                      {products.map((product) => <option key={product._id} value={product._id}>{product.name} · {product.sku} ({product.trackingMode || 'NONE'})</option>)}
                    </select>
                    {products.find((item) => item._id === definitionForm.outputProductId)?.trackingMode !== 'UNIT' &&
                      products.some((item) => item._id === definitionForm.outputProductId) && (
                        <button type="button" className="rounded border px-3 text-xs" onClick={() => enableUnitTracking(products.find((item) => item._id === definitionForm.outputProductId))}>Set UNIT</button>
                      )}
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <input required type="number" min="0.000001" step="any" placeholder="Hasil standar" className="rounded border p-2" value={definitionForm.standardOutputQuantity} onChange={(e) => setDefinitionForm({ ...definitionForm, standardOutputQuantity: e.target.value })} />
                    <input required placeholder="Satuan output" className="rounded border p-2" value={definitionForm.outputUnit} onChange={(e) => setDefinitionForm({ ...definitionForm, outputUnit: e.target.value })} />
                    <input required type="number" min="0.000001" step="any" placeholder="Kuantitas per unit" className="rounded border p-2" value={definitionForm.portionQuantity} onChange={(e) => setDefinitionForm({ ...definitionForm, portionQuantity: e.target.value })} />
                    <input required placeholder="Satuan per unit" className="rounded border p-2" value={definitionForm.portionUnit} onChange={(e) => setDefinitionForm({ ...definitionForm, portionUnit: e.target.value })} />
                    <input required type="number" min="0.01" step="any" placeholder="Masa simpan (jam)" className="rounded border p-2" value={definitionForm.shelfLifeHours} onChange={(e) => setDefinitionForm({ ...definitionForm, shelfLifeHours: e.target.value })} />
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between"><span className="text-sm font-semibold">Bahan input</span>
                      <button type="button" className="text-sm text-emerald-700" onClick={() => setDefinitionForm((form) => ({ ...form, inputs: [...form.inputs, { productId: '', quantity: '', unit: '' }] }))}>Tambah bahan</button>
                    </div>
                    {definitionForm.inputs.map((input, index) => (
                      <div key={index} className="grid gap-2 sm:grid-cols-[1fr_100px_100px]">
                        <select required className="rounded border p-2" value={input.productId} onChange={(e) => {
                          const product = products.find((item) => item._id === e.target.value);
                          updateInput(index, 'productId', e.target.value);
                          updateInput(index, 'unit', product?.unit || '');
                        }}>
                          <option value="">Pilih bahan</option>
                          {products.map((product) => <option key={product._id} value={product._id}>{product.name} · {product.unit}</option>)}
                        </select>
                        <input required type="number" min="0.000001" step="any" placeholder="Qty" className="rounded border p-2" value={input.quantity} onChange={(e) => updateInput(index, 'quantity', e.target.value)} />
                        <input required placeholder="Satuan" className="rounded border p-2" value={input.unit} onChange={(e) => updateInput(index, 'unit', e.target.value)} />
                      </div>
                    ))}
                  </div>
                  <button disabled={busy} className="rounded-lg bg-emerald-700 px-4 py-2 text-white disabled:opacity-50">Simpan definisi</button>
                </form>
              )}
              <ul className="divide-y">
                {definitions.map((definition) => (
                  <li key={definition._id} className="py-3">
                    <div className="font-medium">{definition.name} <span className="text-xs text-slate-500">({definition.code})</span></div>
                    <div className="text-sm text-slate-500">{definition.standardOutputQuantity} {definition.outputUnit} · porsi {definition.portionQuantity} {definition.portionUnit} · shelf-life {definition.shelfLifeHours} jam</div>
                  </li>
                ))}
                {!definitions.length && <li className="py-4 text-sm text-slate-500">Belum ada definisi prep.</li>}
              </ul>
            </div>

            <div className="rounded-xl border bg-white p-5 shadow-sm">
              <h2 className="mb-4 text-lg font-semibold">Buat batch</h2>
              <form className="space-y-3" onSubmit={createBatch}>
                <select required className="w-full rounded border p-2" value={batchForm.prepDefinitionId} onChange={(e) => {
                  const definition = definitions.find((item) => item._id === e.target.value);
                  setBatchForm({ ...batchForm, prepDefinitionId: e.target.value, inputQuantity: definition?.inputIngredients?.[0]?.quantity || '' });
                }}>
                  <option value="">Pilih definisi prep</option>
                  {definitions.map((definition) => <option key={definition._id} value={definition._id}>{definition.name}</option>)}
                </select>
                <select required className="w-full rounded border p-2" value={batchForm.warehouseId} onChange={(e) => setBatchForm({ ...batchForm, warehouseId: e.target.value })}>
                  <option value="">Pilih gudang</option>
                  {warehouses.map((warehouse) => <option key={warehouse._id} value={warehouse._id}>{warehouse.name}</option>)}
                </select>
                <input required className="w-full rounded border p-2" placeholder="Nomor batch" value={batchForm.batchNumber} onChange={(e) => setBatchForm({ ...batchForm, batchNumber: e.target.value })} />
                {definitions.find((item) => item._id === batchForm.prepDefinitionId)?.inputIngredients?.length === 1 && (
                  <input type="number" min="0.000001" step="any" className="w-full rounded border p-2" placeholder="Kuantitas input" value={batchForm.inputQuantity} onChange={(e) => setBatchForm({ ...batchForm, inputQuantity: e.target.value })} />
                )}
                <button disabled={busy || !definitions.length} className="rounded-lg bg-emerald-700 px-4 py-2 text-white disabled:opacity-50">Simpan draft batch</button>
              </form>
            </div>
          </section>

          <section className="overflow-hidden rounded-xl border bg-white shadow-sm">
            <div className="flex items-center justify-between border-b p-5">
              <h2 className="text-lg font-semibold">Riwayat batch</h2>
              <button className="text-sm text-emerald-700" onClick={loadWorkspace}>{busy ? 'Memuat…' : 'Muat ulang'}</button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="bg-slate-50 text-slate-600"><tr><th className="p-3">Batch</th><th className="p-3">Definisi</th><th className="p-3">Status</th><th className="p-3">Hasil</th><th className="p-3">Aksi</th></tr></thead>
                <tbody className="divide-y">
                  {batches.map((batch) => (
                    <tr key={batch._id}>
                      <td className="p-3 font-medium">{batch.batchNumber}</td>
                      <td className="p-3">{batch.prepDefinitionId?.name || '—'}</td>
                      <td className="p-3"><span className="rounded-full bg-slate-100 px-2 py-1 text-xs">{batch.status}</span></td>
                      <td className="p-3">{batch.actualOutputQuantity ?? '—'} {batch.outputUnit}</td>
                      <td className="p-3">
                        <div className="flex flex-wrap gap-2">
                          {batch.status === 'DRAFT' && <button className="text-emerald-700" onClick={() => submitBatch(batch)}>Ajukan</button>}
                          {batch.status === 'PENDING_APPROVAL' && <><button className="text-emerald-700" onClick={() => approveBatch(batch)}>Setujui</button><button className="text-red-700" onClick={() => rejectBatch(batch)}>Tolak</button></>}
                          {batch.status === 'APPROVED' && <button className="text-emerald-700" onClick={() => postBatch(batch)}>Posting stok</button>}
                          {batch.status === 'POSTED' && <button className="text-blue-700" onClick={() => showLabels(batch)}>Lihat QR label</button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!batches.length && <tr><td className="p-5 text-slate-500" colSpan="5">Belum ada batch untuk outlet ini.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {labelSet.length > 0 && (
        <div className="fixed inset-0 z-[100] overflow-y-auto bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="QR labels">
          <div className="mx-auto max-w-3xl rounded-xl bg-white p-5">
            <div className="mb-4 flex justify-between"><h2 className="text-lg font-semibold">Label unit prep</h2><button onClick={() => setLabelSet([])}>Tutup</button></div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {labelSet.map((unit) => (
                <div key={unit._id} className="rounded border p-3 text-center">
                  {labelImages[unit._id] ? <img className="mx-auto" src={labelImages[unit._id]} alt={`QR ${unit.unitId}`} /> : <div className="h-[180px] animate-pulse bg-slate-100" />}
                  <div className="break-all text-xs font-semibold">{unit.unitId}</div>
                  <div className="text-xs text-slate-500">Exp {new Date(unit.expiryAt).toLocaleString()}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
