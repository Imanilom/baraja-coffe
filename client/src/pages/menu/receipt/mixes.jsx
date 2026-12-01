import React, { useEffect, useMemo, useState } from "react";
import { FaArrowLeft, FaCheckCircle, FaFlask, FaPlus, FaSearch, FaTrash } from "react-icons/fa";
import Select from "react-select";
import { Link } from "react-router-dom";
import axios from "@/lib/axios";

const mixTemplates = [
    {
        name: "BUMBU MERAH",
        ingredients: [
            ["Bawang merah", 150, "gr"],
            ["Bawang putih", 150, "gr"],
            ["Kemiri", 100, "gr"],
            ["Ebi", 150, "gr"],
            ["Cabe merah besar", 500, "gr"],
            ["Gula merah", "", ""],
            ["Sereh", "", ""],
            ["Daun salam", "", ""]
        ]
    },
    {
        name: "BUMBU PUTIH",
        ingredients: [
            ["Bawang merah", 250, "gr"],
            ["Bawang putih", 150, "gr"],
            ["Kemiri", 80, "gr"],
            ["Lengkuas", 100, "gr"]
        ]
    },
    {
        name: "BUMBU RAWON",
        ingredients: [
            ["Kluwek", 300, "gr"],
            ["Bawang merah", 30, "gr"],
            ["Kemiri", 30, "gr"],
            ["Kunyit", 15, "gr"],
            ["Daun salam", 3, "lembar"],
            ["Sereh", 2, "ruas"],
            ["Daun jeruk", 20, "gr"],
            ["Kayu manis", 10, "gr"],
            ["Kapulaga", 10, "gr"]
        ]
    },
    {
        name: "BUMBU KUNING",
        ingredients: [
            ["Bawang merah", 200, "gr"],
            ["Bawang putih", 150, "gr"],
            ["Kemiri", 100, "gr"],
            ["Kunyit", 100, "gr"],
            ["Lengkuas", 150, "gr"]
        ]
    },
    {
        name: "BUMBU TONGSENG KAMBING",
        ingredients: [
            ["Bawang merah", "", ""],
            ["Bawang putih", "", ""],
            ["Kemiri", "", ""],
            ["Kunyit", "", ""],
            ["Air", "", ""],
            ["Lengkuas", "", ""],
            ["Kecap / gula merah (tentukan yang dipakai)", "", ""],
            ["Santan", "", ""],
            ["Daun salam", "", ""]
        ]
    },
    {
        name: "KUAH TOMYAM",
        ingredients: [
            ["Tomyam pasta", 100, "gr"],
            ["Air", 2500, "ml"],
            ["Daun jeruk", 10, "gr"],
            ["Garam", 25, "gr"],
            ["Micin", 20, "gr"],
            ["Chikpow", 30, "gr"],
            ["Gula", 40, "gr"]
        ]
    },
    {
        name: "KUAH MIE KOCLOK",
        ingredients: [
            ["Bawang putih", 10, "gr"],
            ["Air", 250, "ml"],
            ["Minyak (konfirmasi takaran)", 15, "secukupnya"],
            ["Santan", 25, "gr"],
            ["Maizena", 15, "gr"],
            ["Lada", 10, "gr"],
            ["Chikpow", 20, "gr"],
            ["Garam", 15, "gr"],
            ["Micin", 15, "gr"]
        ]
    }
];

const emptyIngredient = () => ({
    productId: "",
    productName: "",
    productSku: "",
    quantity: "",
    unit: ""
});

const getProductCategory = (product) => {
    if (typeof product.category === "string") return product.category;
    if (Array.isArray(product.category)) {
        return product.category.map((category) => category?.name || category).filter(Boolean).join(", ");
    }
    return product.category?.name || "";
};

const productSelectStyles = {
    control: (provided, state) => ({
        ...provided,
        minHeight: "40px",
        borderColor: state.isFocused ? "#005429" : "#d1d5db",
        boxShadow: state.isFocused ? "0 0 0 1px #005429" : "none",
        "&:hover": { borderColor: "#005429" }
    }),
    menu: (provided) => ({ ...provided, zIndex: 30 })
};

const RecipeMixes = () => {
    const [mixes, setMixes] = useState([]);
    const [products, setProducts] = useState([]);
    const [search, setSearch] = useState("");
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [editingId, setEditingId] = useState("");
    const [error, setError] = useState("");
    const [form, setForm] = useState({
        name: "",
        outputQuantity: "",
        outputUnit: "",
        ingredients: [emptyIngredient()]
    });

    const loadData = async () => {
        setLoading(true);
        try {
            const [mixesResponse, productsResponse] = await Promise.all([
                axios.get("/api/product/recipe-mixes"),
                axios.get("/api/marketlist/products")
            ]);
            setMixes(mixesResponse.data?.data || []);
            setProducts(productsResponse.data?.data || []);
            setError("");
        } catch (loadError) {
            setError(loadError.response?.data?.message || "Gagal memuat bumbu campuran dan bahan baku.");
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        loadData();
    }, []);

    const productOptions = useMemo(() => products.map((product) => ({
        value: product._id,
        label: product.name,
        name: product.name,
        sku: product.sku || "",
        unit: product.recipeUnit || product.unit || "",
        category: getProductCategory(product)
    })), [products]);

    const filteredMixes = useMemo(() => {
        const query = search.trim().toLowerCase();
        if (!query) return mixes;
        return mixes.filter((mix) =>
            mix.name.toLowerCase().includes(query) ||
            (mix.ingredients || []).some((ingredient) =>
                ingredient.productName?.toLowerCase().includes(query) ||
                ingredient.productSku?.toLowerCase().includes(query)
            )
        );
    }, [mixes, search]);

    const resetForm = () => {
        setEditingId("");
        setError("");
        setForm({
            name: "",
            outputQuantity: "",
            outputUnit: "",
            ingredients: [emptyIngredient()]
        });
    };

    const startFromTemplate = (template) => {
        setEditingId("");
        setError("");
        setForm({
            name: template.name,
            outputQuantity: "",
            outputUnit: "",
            ingredients: template.ingredients.map(([productName, quantity, unit]) => ({
                productId: "",
                productName,
                productSku: "",
                quantity,
                unit
            }))
        });
    };

    const editMix = (mix) => {
        setEditingId(mix._id);
        setError("");
        const ingredients = (mix.ingredients || []).map((ingredient) => ({
            productId: ingredient.productId?._id || ingredient.productId || "",
            productName: ingredient.productName || ingredient.productId?.name || "",
            productSku: ingredient.productSku || ingredient.productId?.sku || "",
            quantity: ingredient.quantity ?? "",
            unit: ingredient.unit || ""
        }));
        setForm({
            name: mix.name || "",
            outputQuantity: mix.outputQuantity ?? "",
            outputUnit: mix.outputUnit || "",
            ingredients: ingredients.length ? ingredients : [emptyIngredient()]
        });
    };

    const updateIngredient = (index, field, value) => {
        setForm((current) => ({
            ...current,
            ingredients: current.ingredients.map((ingredient, ingredientIndex) =>
                ingredientIndex === index
                    ? { ...ingredient, [field]: value }
                    : ingredient
            )
        }));
    };

    const saveMix = async (event) => {
        event.preventDefault();
        if (saving) return;
        setSaving(true);
        setError("");

        const payload = {
            name: form.name,
            outputQuantity: form.outputQuantity,
            outputUnit: form.outputUnit,
            ingredients: form.ingredients.map((ingredient) => ({
                ...ingredient,
                quantity: ingredient.quantity === "" ? null : Number(ingredient.quantity)
            }))
        };

        try {
            const response = editingId
                ? await axios.put(`/api/product/recipe-mixes/${editingId}`, payload)
                : await axios.post("/api/product/recipe-mixes", payload);
            await loadData();
            editMix(response.data.data);
        } catch (saveError) {
            setError(saveError.response?.data?.message || "Gagal menyimpan bumbu campuran.");
        } finally {
            setSaving(false);
        }
    };

    const deleteMix = async (mix) => {
        if (!window.confirm(`Hapus bumbu campuran "${mix.name}"?`)) return;
        setError("");
        try {
            await axios.delete(`/api/product/recipe-mixes/${mix._id}`);
            if (editingId === mix._id) resetForm();
            await loadData();
        } catch (deleteError) {
            setError(deleteError.response?.data?.message || "Gagal menghapus bumbu campuran.");
        }
    };

    const unusedTemplates = mixTemplates.filter((template) =>
        !mixes.some((mix) => mix.name.toLowerCase() === template.name.toLowerCase())
    );

    return (
        <div className="w-full space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
                <div>
                    <Link to="/admin/menu" className="mb-2 inline-flex items-center gap-2 text-sm font-semibold text-slate-500 hover:text-[#005429]">
                        <FaArrowLeft /> Kembali ke menu
                    </Link>
                    <h1 className="text-2xl font-bold text-slate-800">Resep Bumbu Campuran</h1>
                    <p className="mt-1 text-sm text-slate-500">
                        Simpan bumbu sebagai subresep, lalu pilih dari resep menu utama.
                    </p>
                </div>
                <button
                    type="button"
                    onClick={resetForm}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#005429] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#004220]"
                >
                    <FaPlus /> Bumbu baru
                </button>
            </div>

            {error && (
                <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                    {error}
                </div>
            )}

            {unusedTemplates.length > 0 && (
                <section className="rounded-xl border border-emerald-100 bg-emerald-50/60 p-4">
                    <h2 className="font-semibold text-slate-800">Mulai dari resep yang diberikan</h2>
                    <p className="mt-1 text-sm text-slate-600">
                        Contoh disimpan sebagai draft. Pilih bahan master dan lengkapi hasil batch sebelum dipakai ke menu.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                        {unusedTemplates.map((template) => (
                            <button
                                key={template.name}
                                type="button"
                                onClick={() => startFromTemplate(template)}
                                className="rounded-full border border-emerald-200 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                            >
                                {template.name}
                            </button>
                        ))}
                    </div>
                </section>
            )}

            <div className="grid gap-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
                <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                        <h2 className="font-semibold text-slate-800">Daftar bumbu campuran</h2>
                        <div className="relative w-full sm:max-w-xs">
                            <FaSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-slate-400" />
                            <input
                                type="search"
                                value={search}
                                onChange={(event) => setSearch(event.target.value)}
                                placeholder="Cari nama bumbu atau bahan..."
                                className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm outline-none focus:border-[#005429]"
                            />
                        </div>
                    </div>
                    {loading ? (
                        <p className="py-8 text-center text-sm text-slate-500">Memuat resep campuran...</p>
                    ) : filteredMixes.length ? (
                        <div className="divide-y divide-slate-100">
                            {filteredMixes.map((mix) => (
                                <div key={mix._id} className="flex items-start justify-between gap-3 py-3">
                                    <button
                                        type="button"
                                        onClick={() => editMix(mix)}
                                        className="min-w-0 flex-1 text-left"
                                    >
                                        <span className="flex flex-wrap items-center gap-2 font-semibold text-slate-800">
                                            {mix.name}
                                            {mix.isDraft ? (
                                                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">Draft</span>
                                            ) : (
                                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                                                    <FaCheckCircle /> Siap dipakai
                                                </span>
                                            )}
                                        </span>
                                        <span className="mt-1 block text-xs text-slate-500">
                                            {(mix.ingredients || []).length} bahan
                                            {mix.outputQuantity ? ` · Hasil ${mix.outputQuantity} ${mix.outputUnit}` : " · Hasil batch belum diisi"}
                                        </span>
                                        {mix.isDraft && mix.draftErrors?.length > 0 && (
                                            <span className="mt-1 block text-xs text-amber-700">{mix.draftErrors[0]}</span>
                                        )}
                                    </button>
                                    <div className="flex shrink-0 gap-2">
                                        <button
                                            type="button"
                                            onClick={() => editMix(mix)}
                                            className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                                        >
                                            Edit
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => deleteMix(mix)}
                                            aria-label={`Hapus ${mix.name}`}
                                            className="rounded-md border border-red-100 p-2 text-red-600 hover:bg-red-50"
                                        >
                                            <FaTrash />
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <p className="py-8 text-center text-sm text-slate-500">
                            {search ? "Tidak ada bumbu yang cocok." : "Belum ada bumbu campuran."}
                        </p>
                    )}
                </section>

                <form onSubmit={saveMix} className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                    <div className="flex items-center gap-2">
                        <FaFlask className="text-[#005429]" />
                        <h2 className="font-semibold text-slate-800">
                            {editingId ? "Edit bumbu campuran" : "Buat bumbu campuran"}
                        </h2>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                        <label className="text-sm font-medium text-slate-700 sm:col-span-2">
                            Nama bumbu
                            <input
                                required
                                value={form.name}
                                onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
                                placeholder="Contoh: BUMBU MERAH"
                                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-[#005429]"
                            />
                        </label>
                        <label className="text-sm font-medium text-slate-700">
                            Hasil batch
                            <input
                                type="number"
                                min="0"
                                step="0.001"
                                value={form.outputQuantity}
                                onChange={(event) => setForm((current) => ({ ...current, outputQuantity: event.target.value }))}
                                placeholder="Contoh: 1000"
                                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-[#005429]"
                            />
                        </label>
                        <label className="text-sm font-medium text-slate-700">
                            Satuan hasil
                            <input
                                value={form.outputUnit}
                                onChange={(event) => setForm((current) => ({ ...current, outputUnit: event.target.value }))}
                                placeholder="Contoh: gr"
                                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-[#005429]"
                            />
                        </label>

                        <div className="sm:col-span-2">
                            <div className="mb-2 flex items-center justify-between gap-2">
                                <h3 className="text-sm font-semibold text-slate-800">Bahan dalam batch</h3>
                                <button
                                    type="button"
                                    onClick={() => setForm((current) => ({
                                        ...current,
                                        ingredients: [...current.ingredients, emptyIngredient()]
                                    }))}
                                    className="text-xs font-semibold text-[#005429] hover:underline"
                                >
                                    + Tambah bahan
                                </button>
                            </div>

                            <div className="space-y-3">
                                {form.ingredients.map((ingredient, index) => {
                                    const selectedProduct = productOptions.find((option) =>
                                        String(option.value) === String(ingredient.productId)
                                    ) || null;
                                    return (
                                        <div key={index} className="grid gap-2 rounded-lg border border-slate-100 bg-slate-50 p-3 sm:grid-cols-[minmax(0,1fr)_6rem_6rem_auto]">
                                            <div className="min-w-0">
                                                {ingredient.productName && !ingredient.productId && (
                                                    <p className="mb-1 text-[11px] text-slate-500">
                                                        Dari template: {ingredient.productName}
                                                    </p>
                                                )}
                                                <Select
                                                    options={productOptions}
                                                    value={selectedProduct}
                                                    onChange={(selected) => setForm((current) => ({
                                                        ...current,
                                                        ingredients: current.ingredients.map((row, rowIndex) =>
                                                            rowIndex === index
                                                                ? {
                                                                    ...row,
                                                                    productId: selected?.value || "",
                                                                    productName: selected?.name || row.productName,
                                                                    productSku: selected?.sku || "",
                                                                    unit: row.unit || selected?.unit || ""
                                                                }
                                                                : row
                                                        )
                                                    }))}
                                                    filterOption={(candidate, inputValue) => {
                                                        const query = inputValue.toLowerCase();
                                                        const product = candidate.data;
                                                        return [product.name, product.sku, product.category, product.unit]
                                                            .some((value) => value.toLowerCase().includes(query));
                                                    }}
                                                    formatOptionLabel={(product, { context }) => (
                                                        <div className="flex items-center justify-between gap-2">
                                                            <span className="min-w-0 truncate">
                                                                {product.name}
                                                                {context === "menu" && (
                                                                    <span className="ml-2 text-xs text-slate-500">
                                                                        {[product.sku, product.category].filter(Boolean).join(" · ")}
                                                                    </span>
                                                                )}
                                                            </span>
                                                            <span className="shrink-0 text-xs text-slate-500">{product.unit}</span>
                                                        </div>
                                                    )}
                                                    styles={productSelectStyles}
                                                    placeholder="Cari bahan baku..."
                                                    isClearable
                                                />
                                            </div>
                                            <input
                                                type="number"
                                                min="0"
                                                step="0.001"
                                                value={ingredient.quantity}
                                                onChange={(event) => updateIngredient(index, "quantity", event.target.value)}
                                                placeholder="Jumlah"
                                                aria-label={`Jumlah bahan baris ${index + 1}`}
                                                className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm outline-none focus:border-[#005429]"
                                            />
                                            <input
                                                value={ingredient.unit}
                                                onChange={(event) => updateIngredient(index, "unit", event.target.value)}
                                                placeholder="Satuan"
                                                aria-label={`Satuan bahan baris ${index + 1}`}
                                                className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm outline-none focus:border-[#005429]"
                                            />
                                            <button
                                                type="button"
                                                onClick={() => setForm((current) => ({
                                                    ...current,
                                                    ingredients: current.ingredients.length > 1
                                                        ? current.ingredients.filter((_, rowIndex) => rowIndex !== index)
                                                        : [emptyIngredient()]
                                                }))}
                                                aria-label={`Hapus bahan baris ${index + 1}`}
                                                className="rounded-lg border border-red-100 px-3 py-2 text-red-600 hover:bg-red-50"
                                            >
                                                <FaTrash />
                                            </button>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    </div>

                    <p className="rounded-lg bg-amber-50 p-3 text-xs leading-5 text-amber-800">
                        Bumbu yang belum memiliki takaran bahan atau hasil batch akan tersimpan sebagai draft dan belum bisa dipakai di menu.
                    </p>

                    <div className="flex justify-end gap-2">
                        <button
                            type="button"
                            onClick={resetForm}
                            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                        >
                            Kosongkan
                        </button>
                        <button
                            type="submit"
                            disabled={saving}
                            className="rounded-lg bg-[#005429] px-5 py-2 text-sm font-semibold text-white hover:bg-[#004220] disabled:opacity-60"
                        >
                            {saving ? "Menyimpan..." : editingId ? "Simpan perubahan" : "Simpan bumbu"}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
};

export default RecipeMixes;
