import { useCallback, useEffect, useMemo, useState } from 'react';
import {
    AlertCircle,
    ArrowDownCircle,
    ArrowUpCircle,
    Calendar,
    CheckCircle,
    RefreshCw,
    Search
} from 'lucide-react';
import { getSalesIngredientReconciliation } from '../../utils/api';

const dateValue = (date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
};
const quantity = (value) => Number(value || 0).toLocaleString('id-ID', { maximumFractionDigits: 4 });
const emptyItems = [];

const StockReconciliation = () => {
    const [searchTerm, setSearchTerm] = useState('');
    const [selectedTab, setSelectedTab] = useState('all');
    const [endDate, setEndDate] = useState(() => dateValue(new Date()));
    const [startDate, setStartDate] = useState(() => {
        const date = new Date();
        date.setDate(date.getDate() - 6);
        return dateValue(date);
    });
    const [report, setReport] = useState(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    const loadReport = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            setReport(await getSalesIngredientReconciliation({
                start_date: startDate,
                end_date: endDate
            }));
        } catch (requestError) {
            setError(requestError.response?.data?.message || requestError.message || 'Gagal memuat rekonsiliasi penjualan.');
        } finally {
            setLoading(false);
        }
    }, [startDate, endDate]);

    useEffect(() => {
        loadReport();
    }, [loadReport]);

    const items = report?.items || emptyItems;
    const matchingItems = useMemo(() => items.filter((item) => {
        const matchesSearch = `${item.name} ${item.sku}`.toLowerCase().includes(searchTerm.toLowerCase());
        return matchesSearch && (selectedTab === 'all' || item.status === selectedTab);
    }), [items, searchTerm, selectedTab]);
    const stats = useMemo(() => ({
        total: items.length,
        match: items.filter((item) => item.status === 'match').length,
        shortage: items.filter((item) => item.status === 'shortage').length,
        surplus: items.filter((item) => item.status === 'surplus').length,
        unitMismatch: items.filter((item) => item.status === 'unit_mismatch').length,
        unmapped: items.filter((item) => item.status === 'unmapped').length
    }), [items]);

    const statusClass = {
        match: 'bg-green-100 text-green-800',
        shortage: 'bg-red-100 text-red-800',
        surplus: 'bg-orange-100 text-orange-800',
        unit_mismatch: 'bg-amber-100 text-amber-800',
        unmapped: 'bg-slate-100 text-slate-700'
    };

    return (
        <div className="min-h-screen bg-gray-50 p-6">
            <div className="mx-auto max-w-7xl space-y-6">
                <header>
                    <h1 className="text-3xl font-bold text-gray-900">Rekonsiliasi Penjualan & Stok Bahan</h1>
                    <p className="mt-2 text-gray-600">
                        Membandingkan pemakaian bahan dari menu terjual dengan movement stok Baraja Coffee.
                    </p>
                </header>

                <section className="flex flex-wrap items-end gap-4 rounded-lg bg-white p-4 shadow">
                    <Calendar className="mb-2 h-5 w-5 text-gray-600" />
                    <label className="text-sm font-medium text-gray-700">
                        Dari tanggal
                        <input
                            type="date"
                            value={startDate}
                            max={endDate}
                            onChange={(event) => setStartDate(event.target.value)}
                            className="mt-1 block rounded-lg border border-gray-300 px-3 py-2"
                        />
                    </label>
                    <label className="text-sm font-medium text-gray-700">
                        Sampai tanggal
                        <input
                            type="date"
                            value={endDate}
                            min={startDate}
                            onChange={(event) => setEndDate(event.target.value)}
                            className="mt-1 block rounded-lg border border-gray-300 px-3 py-2"
                        />
                    </label>
                    <button
                        type="button"
                        onClick={loadReport}
                        disabled={loading}
                        className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                    >
                        <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
                        Muat ulang
                    </button>
                </section>

                {report && (
                    <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                        <div className="rounded-lg bg-white p-4 shadow">
                            <p className="text-sm text-gray-600">Order selesai</p>
                            <p className="text-2xl font-bold text-gray-900">{report.orders_count}</p>
                            <p className="text-xs text-gray-500">{report.sales_lines} baris menu terjual</p>
                        </div>
                        <div className="rounded-lg bg-white p-4 shadow">
                            <p className="text-sm text-gray-600">Bahan yang diperiksa</p>
                            <p className="text-2xl font-bold text-gray-900">{stats.total}</p>
                            <p className="text-xs text-gray-500">Sesuai: {stats.match}</p>
                        </div>
                        <div className="rounded-lg bg-white p-4 shadow">
                            <p className="text-sm text-gray-600">Movement kurang / lebih</p>
                            <p className="text-2xl font-bold text-red-600">{stats.shortage} / {stats.surplus}</p>
                            <p className="text-xs text-gray-500">Dibanding pemakaian resep</p>
                        </div>
                        <div className="rounded-lg bg-white p-4 shadow">
                            <p className="text-sm text-gray-600">Penjualan belum terverifikasi</p>
                            <p className="text-2xl font-bold text-amber-600">
                                {report.sales_lines_without_recipe + report.unmatched_option_selections + report.unit_mismatch_count + report.unmapped_product_count}
                            </p>
                            <p className="text-xs text-gray-500">
                                {report.sales_lines_without_recipe} tanpa resep · {report.unmatched_option_selections} opsi tak cocok · {report.unit_mismatch_count} beda satuan · {report.unmapped_product_count} bahan hilang
                            </p>
                        </div>
                    </section>
                )}

                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                    Perhitungan memakai resep yang berlaku saat ini karena riwayat versi resep belum tersedia. Produk dengan satuan resep berbeda dari satuan stok tidak dibandingkan, dan produk yang hilang dari master ditandai terpisah. Movement penjualan dibaca dari catatan stok per order.
                </div>

                {error && (
                    <div role="alert" className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                        <AlertCircle className="h-5 w-5 shrink-0" />
                        {error}
                    </div>
                )}

                <section className="overflow-hidden rounded-lg bg-white shadow">
                    <div className="border-b p-4">
                        <div className="relative mb-4">
                            <Search className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" />
                            <input
                                type="search"
                                placeholder="Cari nama bahan atau SKU..."
                                value={searchTerm}
                                onChange={(event) => setSearchTerm(event.target.value)}
                                className="w-full rounded-lg border border-gray-300 py-2 pl-10 pr-4"
                            />
                        </div>
                        <div className="flex flex-wrap gap-2">
                            {[
                                ['all', `Semua (${stats.total})`],
                                ['match', `Sesuai (${stats.match})`],
                                ['shortage', `Movement kurang (${stats.shortage})`],
                                ['surplus', `Movement lebih (${stats.surplus})`]
                            ].map(([tab, label]) => (
                                <button
                                    key={tab}
                                    onClick={() => setSelectedTab(tab)}
                                    className={`rounded-lg px-4 py-2 text-sm font-medium ${
                                        selectedTab === tab ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                                    }`}
                                >
                                    {label}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="overflow-x-auto">
                        <table className="w-full">
                            <thead className="border-b bg-gray-50">
                                <tr>
                                    <th className="px-5 py-3 text-left text-xs font-semibold uppercase text-gray-500">SKU / Bahan</th>
                                    <th className="px-5 py-3 text-right text-xs font-semibold uppercase text-gray-500">Pakai resep</th>
                                    <th className="px-5 py-3 text-right text-xs font-semibold uppercase text-gray-500">Movement tercatat</th>
                                    <th className="px-5 py-3 text-right text-xs font-semibold uppercase text-gray-500">Selisih</th>
                                    <th className="px-5 py-3 text-right text-xs font-semibold uppercase text-gray-500">Stok sekarang</th>
                                    <th className="px-5 py-3 text-center text-xs font-semibold uppercase text-gray-500">Status</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                                {loading && (
                                    <tr><td colSpan="6" className="p-8 text-center text-sm text-gray-500">Memuat rekonsiliasi...</td></tr>
                                )}
                                {!loading && matchingItems.map((item) => (
                                    <tr key={item.product_id} className="hover:bg-gray-50">
                                        <td className="px-5 py-4">
                                            <div className="font-semibold text-gray-900">{item.name}</div>
                                            <div className="text-xs text-gray-500">{item.sku || 'Tanpa SKU'}</div>
                                        </td>
                                        <td className="px-5 py-4 text-right text-sm text-gray-700">
                                            {quantity(item.expected_consumption)} {item.unit}
                                        </td>
                                        <td className="px-5 py-4 text-right text-sm text-gray-700">
                                            {quantity(item.recorded_consumption)} {item.unit}
                                            <div className="text-xs text-gray-400">{item.movement_count} movement</div>
                                        </td>
                                        <td className={`px-5 py-4 text-right text-sm font-bold ${
                                            item.variance === null || item.variance === 0 ? 'text-gray-600' : item.variance < 0 ? 'text-red-600' : 'text-orange-600'
                                        }`}>
                                            {item.variance === null ? `Tidak dibandingkan (${item.unit} / ${item.stock_unit || '—'})` : `${item.variance > 0 ? '+' : ''}${quantity(item.variance)} ${item.unit}`}
                                        </td>
                                        <td className="px-5 py-4 text-right text-sm text-gray-700">
                                            {item.current_stock === null ? '—' : `${quantity(item.current_stock)} ${item.unit}`}
                                        </td>
                                        <td className="px-5 py-4 text-center">
                                            <span className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold ${statusClass[item.status]}`}>
                                                {item.status === 'match' && <CheckCircle className="h-4 w-4" />}
                                                {item.status === 'shortage' && <ArrowDownCircle className="h-4 w-4" />}
                                                {item.status === 'surplus' && <ArrowUpCircle className="h-4 w-4" />}
                                                {item.status === 'match'
                                                    ? 'Sesuai'
                                                    : item.status === 'shortage'
                                                        ? 'Kurang'
                                                        : item.status === 'surplus'
                                                            ? 'Lebih'
                                                            : item.status === 'unit_mismatch'
                                                                ? 'Satuan berbeda'
                                                                : 'Produk tidak ditemukan'}
                                            </span>
                                        </td>
                                    </tr>
                                ))}
                                {!loading && matchingItems.length === 0 && (
                                    <tr>
                                        <td colSpan="6" className="p-8 text-center text-sm text-gray-500">
                                            {error ? 'Data tidak dapat dimuat.' : 'Tidak ada bahan untuk filter ini.'}
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </section>
            </div>
        </div>
    );
};

export default StockReconciliation;
