import { useEffect, useMemo, useState } from "react";
import axios from "@/lib/axios";
import { Link, useNavigate } from "react-router-dom";
import { FaChevronRight, FaBoxes, FaSearch, FaSave } from "react-icons/fa";
import { useSelector } from "react-redux";

const CreateStockOpname = () => {
    const navigate = useNavigate();
    const currentUser = useSelector((state) => state.user?.currentUser);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [warehouses, setWarehouses] = useState([]);
    const [warehouseId, setWarehouseId] = useState("");
    const [rows, setRows] = useState([]);
    const [search, setSearch] = useState("");
    const [category, setCategory] = useState("");
    const [error, setError] = useState("");
    const [success, setSuccess] = useState("");

    const categoryName = (value) => {
        if (typeof value === "string") return value;
        if (Array.isArray(value)) return value.map(categoryName).filter(Boolean).join(", ");
        return value?.name || "";
    };

    const loadWarehouseStock = async (selectedWarehouseId) => {
        if (!selectedWarehouseId) {
            setRows([]);
            return;
        }
        setLoading(true);
        setError("");
        try {
            const [stockResponse, productResponse] = await Promise.all([
                axios.get(`/api/product/stock?warehouseId=${selectedWarehouseId}&limit=100`),
                axios.get("/api/marketlist/products")
            ]);
            const stockRows = stockResponse.data.data || [];
            const products = productResponse.data.data || [];
            const stockByProduct = new Map(
                stockRows
                    .filter((stock) => stock.productId)
                    .map((stock) => [stock.productId._id?.toString() || stock.productId.toString(), stock])
            );

            setRows(products.map((product) => {
                const stock = stockByProduct.get(product._id.toString());
                const systemStock = Number(stock?.currentStock) || 0;
                return {
                    productId: product._id,
                    name: product.name,
                    sku: product.sku || "",
                    category: categoryName(product.category),
                    unit: product.unit || "",
                    systemStock,
                    actualStock: String(systemStock)
                };
            }).sort((a, b) => a.name.localeCompare(b.name, "id")));
        } catch (loadError) {
            setError(loadError.response?.data?.message || "Gagal memuat stok bahan baku.");
            setRows([]);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        let active = true;
        (async () => {
            setLoading(true);
            try {
                const response = await axios.get("/api/warehouses?limit=100&isActive=true");
                if (!active) return;
                const list = response.data.data || [];
                setWarehouses(list);
                if (list.length > 0) {
                    setWarehouseId(list[0]._id);
                    await loadWarehouseStock(list[0]._id);
                }
            } catch (loadError) {
                if (active) setError(loadError.response?.data?.message || "Gagal memuat gudang.");
            } finally {
                if (active) setLoading(false);
            }
        })();
        return () => {
            active = false;
        };
    }, []);

    const categories = useMemo(() => {
        return [...new Set(rows.map((row) => row.category).filter(Boolean))]
            .sort((a, b) => a.localeCompare(b, "id"));
    }, [rows]);

    const filteredRows = useMemo(() => {
        const term = search.trim().toLowerCase();
        return rows.filter((row) => {
            const matchesCategory = !category || row.category === category;
            const matchesSearch = !term ||
                row.name.toLowerCase().includes(term) ||
                row.sku.toLowerCase().includes(term);
            return matchesCategory && matchesSearch;
        });
    }, [rows, search, category]);

    const changedCount = rows.filter((row) =>
        Number(row.actualStock) !== row.systemStock
    ).length;

    const updateActualStock = (productId, value) => {
        setRows((current) => current.map((row) =>
            row.productId === productId ? { ...row, actualStock: value } : row
        ));
    };

    const handleSubmit = async (event) => {
        event.preventDefault();
        if (!warehouseId) {
            setError("Pilih gudang terlebih dahulu.");
            return;
        }
        const changedItems = rows.filter((row) =>
            row.actualStock !== "" &&
            Number.isFinite(Number(row.actualStock)) &&
            Number(row.actualStock) >= 0 &&
            Number(row.actualStock) !== row.systemStock
        ).map((row) => ({
            productId: row.productId,
            actualStock: Number(row.actualStock)
        }));
        if (changedItems.length === 0) {
            setError("Tidak ada perubahan stok untuk disimpan.");
            return;
        }
        setSaving(true);
        setError("");
        setSuccess("");
        try {
            await axios.post("/api/report/stock-opname", {
                warehouseId,
                handledBy: currentUser?.name || currentUser?.username || currentUser?.email || "Admin",
                items: changedItems
            });
            setSuccess(`${changedItems.length} penyesuaian stok berhasil disimpan.`);
            await loadWarehouseStock(warehouseId);
        } catch (saveError) {
            setError(saveError.response?.data?.message || "Gagal menyimpan stock opname.");
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="min-h-screen bg-gray-50 pb-24">
            <div className="flex items-center px-6 py-4 text-sm text-gray-500 bg-white border-b">
                <FaBoxes className="mr-2" />
                <span>Inventori</span>
                <FaChevronRight className="mx-2 text-[10px]" />
                <Link to="/admin/inventory/stockopname" className="hover:text-green-900">Stok Opname</Link>
                <FaChevronRight className="mx-2 text-[10px]" />
                <span className="font-semibold text-green-900">Opname Harian</span>
            </div>

            <main className="p-4 sm:p-6 space-y-4">
                <div className="rounded-lg border border-gray-200 bg-white p-4">
                    <div className="grid gap-3 md:grid-cols-3">
                        <div>
                            <label className="mb-1 block text-xs font-semibold text-gray-600">Tanggal</label>
                            <input
                                type="text"
                                value={new Date().toLocaleDateString("id-ID")}
                                disabled
                                className="w-full rounded border border-gray-200 bg-gray-50 px-3 py-2 text-sm"
                            />
                        </div>
                        <div>
                            <label className="mb-1 block text-xs font-semibold text-gray-600">Gudang</label>
                            <select
                                value={warehouseId}
                                onChange={(event) => {
                                    setWarehouseId(event.target.value);
                                    loadWarehouseStock(event.target.value);
                                }}
                                className="w-full rounded border border-gray-300 px-3 py-2 text-sm"
                            >
                                <option value="">Pilih gudang</option>
                                {warehouses.map((warehouse) => (
                                    <option key={warehouse._id} value={warehouse._id}>
                                        {warehouse.name} {warehouse.code ? `(${warehouse.code})` : ""}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div>
                            <label className="mb-1 block text-xs font-semibold text-gray-600">Status</label>
                            <div className="rounded border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">
                                {changedCount} stok berubah
                            </div>
                        </div>
                    </div>
                </div>

                {error && <div className="rounded border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{error}</div>}
                {success && <div className="rounded border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">{success}</div>}

                <div className="grid gap-3 rounded-lg border border-gray-200 bg-white p-4 sm:grid-cols-2">
                    <div className="relative">
                        <FaSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-gray-400" />
                        <input
                            type="search"
                            value={search}
                            onChange={(event) => setSearch(event.target.value)}
                            placeholder="Cari nama atau SKU bahan..."
                            className="w-full rounded border border-gray-300 py-2 pl-9 pr-3 text-sm"
                        />
                    </div>
                    <select
                        value={category}
                        onChange={(event) => setCategory(event.target.value)}
                        className="w-full rounded border border-gray-300 px-3 py-2 text-sm"
                    >
                        <option value="">Semua kategori</option>
                        {categories.map((item) => (
                            <option key={item} value={item}>{item}</option>
                        ))}
                    </select>
                </div>

                <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
                    {loading ? (
                        <div className="p-10 text-center text-sm text-gray-500">Memuat stok bahan baku...</div>
                    ) : (
                        <div className="overflow-x-auto">
                            <table className="w-full min-w-[780px] text-left text-xs">
                                <thead className="bg-gray-50 text-[10px] uppercase text-gray-500">
                                    <tr>
                                        <th className="px-4 py-3">Bahan Baku</th>
                                        <th className="px-4 py-3">Kategori</th>
                                        <th className="px-4 py-3 text-right">Stok Sistem</th>
                                        <th className="px-4 py-3 text-right">Stok Fisik</th>
                                        <th className="px-4 py-3 text-right">Selisih</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100">
                                    {filteredRows.map((row) => {
                                        const actual = Number(row.actualStock);
                                        const difference = Number.isFinite(actual) ? actual - row.systemStock : 0;
                                        return (
                                            <tr key={row.productId}>
                                                <td className="px-4 py-3">
                                                    <div className="font-semibold text-gray-800">{row.name}</div>
                                                    <div className="text-[10px] text-gray-400">{row.sku || "-"}</div>
                                                </td>
                                                <td className="px-4 py-3 text-gray-600">{row.category || "-"}</td>
                                                <td className="px-4 py-3 text-right text-gray-700">
                                                    {row.systemStock} {row.unit}
                                                </td>
                                                <td className="px-4 py-3">
                                                    <input
                                                        type="number"
                                                        min="0"
                                                        step="0.001"
                                                        value={row.actualStock}
                                                        onChange={(event) => updateActualStock(row.productId, event.target.value)}
                                                        className="ml-auto block w-28 rounded border border-gray-300 px-2 py-1 text-right"
                                                    />
                                                </td>
                                                <td className={`px-4 py-3 text-right font-bold ${difference > 0 ? "text-emerald-700" : difference < 0 ? "text-rose-700" : "text-gray-500"}`}>
                                                    {difference > 0 ? "+" : ""}{difference} {row.unit}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                    {filteredRows.length === 0 && (
                                        <tr>
                                            <td colSpan={5} className="py-12 text-center text-gray-400">
                                                Tidak ada bahan baku sesuai pencarian.
                                            </td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            </main>

            <form onSubmit={handleSubmit} className="fixed bottom-0 left-64 right-0 z-40 flex items-center justify-between border-t bg-white px-6 py-3">
                <span className="text-xs text-gray-500">
                    Hanya stok yang berubah akan dicatat sebagai adjustment.
                </span>
                <div className="flex gap-2">
                    <Link
                        to="/admin/inventory/stockopname"
                        className="rounded border border-green-800 px-4 py-2 text-sm text-green-800"
                    >
                        Batal
                    </Link>
                    <button
                        type="submit"
                        disabled={saving || !warehouseId || changedCount === 0}
                        className="flex items-center gap-2 rounded bg-[#005429] px-4 py-2 text-sm text-white disabled:opacity-50"
                    >
                        <FaSave />
                        {saving ? "Menyimpan..." : "Simpan Opname"}
                    </button>
                </div>
            </form>
        </div>
    );
};

export default CreateStockOpname;
