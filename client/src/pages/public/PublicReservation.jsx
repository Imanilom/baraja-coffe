import { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import QRCode from 'qrcode';
import { CalendarDays, Clock3, MapPin, Minus, Plus, Users } from 'lucide-react';

const formatCurrency = (amount) => new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0
}).format(amount || 0);

const getToday = () => {
    const now = new Date();
    const offset = now.getTimezoneOffset() * 60000;
    return new Date(now.getTime() - offset).toISOString().slice(0, 10);
};

const getArray = (response) => {
    const data = response?.data?.data;
    return Array.isArray(data) ? data : [];
};

export default function PublicReservation() {
    const [mode, setMode] = useState('reservation');
    const [areas, setAreas] = useState([]);
    const [menuItems, setMenuItems] = useState([]);
    const [tables, setTables] = useState([]);
    const [selectedTables, setSelectedTables] = useState([]);
    const [quantities, setQuantities] = useState({});
    const [customerName, setCustomerName] = useState('');
    const [customerPhone, setCustomerPhone] = useState('');
    const [customerEmail, setCustomerEmail] = useState('');
    const [date, setDate] = useState(getToday());
    const [time, setTime] = useState('12:00');
    const [areaId, setAreaId] = useState('');
    const [guestCount, setGuestCount] = useState(2);
    const [notes, setNotes] = useState('');
    const [loadingOptions, setLoadingOptions] = useState(true);
    const [loadingTables, setLoadingTables] = useState(false);
    const [tableError, setTableError] = useState('');
    const [pageError, setPageError] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [submissionUncertain, setSubmissionUncertain] = useState(false);
    const [booking, setBooking] = useState(null);
    const [qrImage, setQrImage] = useState('');
    const [paymentStatus, setPaymentStatus] = useState('pending');
    const [paymentStatusMessage, setPaymentStatusMessage] = useState('');

    useEffect(() => {
        let active = true;
        Promise.all([
            axios.get('/api/areas'),
            axios.get('/api/menu/menu-items/available')
        ]).then(([areaResponse, menuResponse]) => {
            if (!active) return;
            const areaData = getArray(areaResponse);
            const menuData = getArray(menuResponse).filter(item =>
                item.isActive !== false &&
                ['makanan', 'dessert', 'snack', 'instan'].includes(item.mainCategory)
            );
            setAreas(areaData);
            setMenuItems(menuData);
            if (areaData.length > 0) setAreaId(areaData[0]._id);
        }).catch((error) => {
            if (!active) return;
            setPageError(error.response?.data?.message || 'Data reservasi tidak dapat dimuat. Silakan coba lagi nanti.');
        }).finally(() => {
            if (active) setLoadingOptions(false);
        });

        return () => {
            active = false;
        };
    }, []);

    useEffect(() => {
        if (!areaId || !date || !time || mode !== 'reservation') {
            setTables([]);
            setSelectedTables([]);
            return undefined;
        }

        let active = true;
        setLoadingTables(true);
        setTableError('');
        axios.get(`/api/areas/${areaId}/tables`, { params: { date, time } })
            .then((response) => {
                if (!active) return;
                const availableTables = response.data?.data?.tables || [];
                setTables(availableTables);
                setSelectedTables((current) => current.filter(id =>
                    availableTables.some(table => table._id === id && table.is_available_for_time)
                ));
            })
            .catch((error) => {
                if (!active) return;
                setTables([]);
                setTableError(error.response?.data?.message || 'Ketersediaan meja tidak dapat diperiksa.');
            })
            .finally(() => {
                if (active) setLoadingTables(false);
            });

        return () => {
            active = false;
        };
    }, [areaId, date, time, mode]);

    useEffect(() => {
        if (!booking?.orderId || !booking?.referenceNo || paymentStatus !== 'pending') {
            return undefined;
        }

        let active = true;
        let timer;
        const checkStatus = async () => {
            try {
                const response = await axios.post('/api/btn-qris/query', {
                    orderId: booking.orderId,
                    referenceNo: booking.referenceNo
                });
                if (!active) return;

                const status = String(response.data?.status || '');
                if (status === '00') {
                    setPaymentStatus('paid');
                    setPaymentStatusMessage('Pembayaran berhasil. Reservasi Anda telah dikonfirmasi.');
                    return;
                }
                if (['04', '05', '06'].includes(status)) {
                    setPaymentStatus('failed');
                    setPaymentStatusMessage(response.data?.statusDesc || 'Pembayaran tidak berhasil. Hubungi outlet sebelum membuat reservasi baru.');
                    return;
                }
                setPaymentStatusMessage('Menunggu konfirmasi pembayaran BTN...');
            } catch (error) {
                if (!active) return;
                setPaymentStatusMessage(error.response?.data?.message || 'Status belum dapat diperiksa. QR tetap dapat digunakan; periksa kembali beberapa saat lagi.');
            }

            if (active) timer = window.setTimeout(checkStatus, 10000);
        };

        checkStatus();
        return () => {
            active = false;
            window.clearTimeout(timer);
        };
    }, [booking, paymentStatus]);

    const selectedMenuItems = useMemo(() => menuItems
        .filter(item => (quantities[item._id] || 0) > 0)
        .map(item => ({ ...item, quantity: quantities[item._id] })), [menuItems, quantities]);
    const foodTotal = selectedMenuItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
    const downPayment = foodTotal > 0 ? Math.round(foodTotal * 0.3) : 100000;
    const selectedCapacity = tables
        .filter(table => selectedTables.includes(table._id))
        .reduce((sum, table) => sum + Number(table.seats || 0), 0);

    const toggleTable = (tableId) => {
        setSelectedTables(current => current.includes(tableId)
            ? current.filter(id => id !== tableId)
            : [...current, tableId]);
    };

    const updateQuantity = (itemId, difference) => {
        setQuantities(current => {
            const next = Math.max(0, (current[itemId] || 0) + difference);
            const updated = { ...current };
            if (next === 0) delete updated[itemId];
            else updated[itemId] = next;
            return updated;
        });
    };

    const submitReservation = async (event) => {
        event.preventDefault();
        setPageError('');
        if (selectedCapacity < guestCount) {
            setPageError('Pilih meja dengan kapasitas yang cukup untuk jumlah tamu.');
            return;
        }

        setSubmitting(true);
        setSubmissionUncertain(true);
        try {
            const response = await axios.post('/api/reservations-gro/public/with-order', {
                reservation_date: date,
                reservation_time: time,
                area_id: areaId,
                table_ids: selectedTables,
                guest_count: Number(guestCount),
                customer_name: customerName.trim(),
                customer_phone: customerPhone.trim(),
                customer_email: customerEmail.trim(),
                guest_number: customerPhone.trim(),
                notes: notes.trim(),
                order_items: selectedMenuItems.map(item => ({
                    menuItem: item._id,
                    quantity: item.quantity,
                    subtotal: item.price * item.quantity
                })),
                total_amount: foodTotal,
                payment_type: 'partial',
                payment_method: 'BTN_QRIS',
                require_dp: true
            });

            const data = response.data?.data || {};
            const payment = data.payment || {};
            const nextBooking = {
                reservationCode: data.reservation?.reservation_code,
                orderId: data.order?.order_id,
                referenceNo: payment.referenceNo,
                amount: payment.amount || data.order?.down_payment_amount,
                qrString: payment.qrString
            };
            setBooking(nextBooking);
            setSubmissionUncertain(false);
            if (nextBooking.qrString) {
                try {
                    setQrImage(await QRCode.toDataURL(nextBooking.qrString, { width: 260, margin: 1 }));
                } catch {
                    setPaymentStatusMessage('QR terbentuk, tetapi gambar QR tidak dapat ditampilkan. Jangan kirim ulang reservasi; hubungi outlet untuk bantuan.');
                }
            }
        } catch (error) {
            const data = error.response?.data;
            if ([400, 409, 429].includes(error.response?.status)) {
                setSubmissionUncertain(false);
            }
            if (data?.reservationCode || data?.orderId) {
                setBooking({
                    reservationCode: data.reservationCode,
                    orderId: data.orderId,
                    paymentError: data.message || 'Reservasi tersimpan, tetapi QR belum berhasil dibuat.'
                });
                setPageError(data.message || 'Reservasi tersimpan tetapi pembayaran belum dapat dibuat. Jangan kirim ulang.');
            } else {
                setPageError(data?.message || 'Permintaan mungkin sudah diterima server. Jangan kirim ulang dahulu; hubungi outlet untuk memastikan statusnya.');
            }
        } finally {
            setSubmitting(false);
        }
    };

    if (loadingOptions) {
        return <div className="min-h-screen flex items-center justify-center text-gray-600">Memuat informasi reservasi...</div>;
    }

    if (booking) {
        return (
            <main className="min-h-screen bg-amber-50 px-4 py-10">
                <section className="mx-auto max-w-xl rounded-2xl bg-white p-6 shadow-lg sm:p-8">
                    <h1 className="text-2xl font-bold text-gray-900">Reservasi Baraja Coffee</h1>
                    <p className="mt-2 text-gray-600">Kode reservasi: <strong>{booking.reservationCode || 'tersimpan'}</strong></p>
                    {booking.paymentError ? (
                        <div className="mt-5 rounded-xl bg-amber-50 p-4 text-amber-900">
                            {booking.paymentError} Jangan kirim ulang reservasi.
                        </div>
                    ) : (
                        <>
                            <p className="mt-5 font-semibold">Bayar DP {formatCurrency(booking.amount)} dengan QRIS BTN</p>
                            {qrImage && <img className="mx-auto mt-4 w-64 rounded-lg border p-2" src={qrImage} alt="QRIS pembayaran reservasi" />}
                            <p className="mt-4 text-center text-sm text-gray-600">
                                {paymentStatusMessage || 'Menunggu pembayaran QRIS BTN...'}
                            </p>
                            {paymentStatus === 'paid' && (
                                <div className="mt-4 rounded-lg bg-green-50 p-4 text-center font-semibold text-green-800">
                                    Reservasi terkonfirmasi.
                                </div>
                            )}
                        </>
                    )}
                    <p className="mt-6 text-xs text-gray-500">BTN VA belum tersedia. Pembayaran reservasi online saat ini hanya melalui QRIS BTN.</p>
                </section>
            </main>
        );
    }

    return (
        <main className="min-h-screen bg-amber-50 px-4 py-8 sm:py-12">
            <div className="mx-auto max-w-4xl">
                <header className="mb-8 text-center">
                    <p className="text-sm font-semibold uppercase tracking-[0.2em] text-amber-800">Baraja Coffee</p>
                    <h1 className="mt-2 text-3xl font-bold text-gray-900 sm:text-4xl">Reservasi Meja</h1>
                    <p className="mt-3 text-gray-600">Reservasi online tanpa perlu login, atau datang langsung sebagai walk-in.</p>
                </header>

                <div className="mb-6 grid grid-cols-2 rounded-xl bg-white p-1 shadow-sm">
                    <button type="button" onClick={() => setMode('reservation')}
                        className={`rounded-lg px-4 py-3 font-semibold ${mode === 'reservation' ? 'bg-amber-800 text-white' : 'text-gray-600'}`}>
                        Reservasi
                    </button>
                    <button type="button" onClick={() => setMode('walkin')}
                        className={`rounded-lg px-4 py-3 font-semibold ${mode === 'walkin' ? 'bg-amber-800 text-white' : 'text-gray-600'}`}>
                        On the Spot
                    </button>
                </div>

                {mode === 'walkin' ? (
                    <section className="rounded-2xl bg-white p-6 shadow-sm sm:p-8">
                        <div className="flex items-start gap-4">
                            <MapPin className="mt-1 h-6 w-6 shrink-0 text-amber-800" />
                            <div>
                                <h2 className="text-xl font-bold text-gray-900">Datang langsung (walk-in)</h2>
                                <p className="mt-2 text-gray-600">
                                    Tidak perlu membuat reservasi atau membayar DP online. Ketersediaan meja mengikuti kondisi outlet saat Anda tiba.
                                </p>
                            </div>
                        </div>
                    </section>
                ) : (
                    <form onSubmit={submitReservation} className="space-y-6 rounded-2xl bg-white p-5 shadow-sm sm:p-8">
                        {pageError && <div role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-800">{pageError}</div>}

                        <section>
                            <h2 className="mb-4 text-lg font-bold text-gray-900">Jadwal dan meja</h2>
                            <div className="grid gap-4 sm:grid-cols-2">
                                <label className="block text-sm font-medium text-gray-700">
                                    <span className="mb-2 flex items-center gap-2"><CalendarDays size={16} />Tanggal</span>
                                    <input required type="date" min={getToday()} value={date} onChange={event => setDate(event.target.value)}
                                        className="w-full rounded-lg border border-gray-300 p-3" />
                                </label>
                                <label className="block text-sm font-medium text-gray-700">
                                    <span className="mb-2 flex items-center gap-2"><Clock3 size={16} />Waktu</span>
                                    <input required type="time" value={time} onChange={event => setTime(event.target.value)}
                                        className="w-full rounded-lg border border-gray-300 p-3" />
                                </label>
                                <label className="block text-sm font-medium text-gray-700">
                                    Area
                                    <select required value={areaId} onChange={event => { setAreaId(event.target.value); setSelectedTables([]); }}
                                        className="mt-2 w-full rounded-lg border border-gray-300 bg-white p-3">
                                        {areas.map(area => <option key={area._id} value={area._id}>{area.area_name}</option>)}
                                    </select>
                                </label>
                                <label className="block text-sm font-medium text-gray-700">
                                    <span className="mb-2 flex items-center gap-2"><Users size={16} />Jumlah tamu</span>
                                    <input required type="number" min="1" max="100" value={guestCount}
                                        onChange={event => setGuestCount(Number(event.target.value))}
                                        className="w-full rounded-lg border border-gray-300 p-3" />
                                </label>
                            </div>
                            <div className="mt-4">
                                <p className="mb-2 text-sm font-medium text-gray-700">Pilih meja yang tersedia</p>
                                {loadingTables ? <p className="text-sm text-gray-500">Memeriksa meja...</p> : null}
                                {tableError && <p role="alert" className="text-sm text-red-700">{tableError}</p>}
                                {!loadingTables && !tableError && tables.length === 0 && (
                                    <p className="text-sm text-gray-500">Tidak ada meja aktif di area ini.</p>
                                )}
                                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                                    {tables.map(table => {
                                        const available = table.is_available_for_time;
                                        const selected = selectedTables.includes(table._id);
                                        return (
                                            <button key={table._id} type="button" disabled={!available}
                                                onClick={() => toggleTable(table._id)}
                                                className={`rounded-lg border p-3 text-left text-sm ${selected ? 'border-amber-800 bg-amber-50' : 'border-gray-200'} ${!available ? 'cursor-not-allowed opacity-40' : 'hover:border-amber-600'}`}>
                                                <span className="block font-semibold">Meja {table.table_number}</span>
                                                <span className="text-gray-500">{table.seats} kursi{!available ? ' · penuh' : ''}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                                {selectedTables.length > 0 && selectedCapacity < guestCount && (
                                    <p className="mt-2 text-sm text-red-700">Kapasitas meja terpilih {selectedCapacity} kursi, kurang dari {guestCount} tamu.</p>
                                )}
                            </div>
                        </section>

                        <section className="border-t pt-6">
                            <h2 className="mb-4 text-lg font-bold text-gray-900">Data pemesan</h2>
                            <div className="grid gap-4 sm:grid-cols-2">
                                <label className="text-sm font-medium text-gray-700">
                                    Nama
                                    <input required minLength="2" maxLength="100" value={customerName} onChange={event => setCustomerName(event.target.value)}
                                        className="mt-2 w-full rounded-lg border border-gray-300 p-3" />
                                </label>
                                <label className="text-sm font-medium text-gray-700">
                                    Nomor WhatsApp/telepon
                                    <input required type="tel" maxLength="20" value={customerPhone} onChange={event => setCustomerPhone(event.target.value)}
                                        className="mt-2 w-full rounded-lg border border-gray-300 p-3" />
                                </label>
                                <label className="text-sm font-medium text-gray-700 sm:col-span-2">
                                    Email (opsional)
                                    <input type="email" maxLength="254" value={customerEmail} onChange={event => setCustomerEmail(event.target.value)}
                                        className="mt-2 w-full rounded-lg border border-gray-300 p-3" />
                                </label>
                            </div>
                        </section>

                        <section className="border-t pt-6">
                            <h2 className="mb-1 text-lg font-bold text-gray-900">Pesan makanan <span className="text-sm font-normal text-gray-500">(opsional)</span></h2>
                            <p className="mb-4 text-sm text-gray-500">DP adalah 30% dari total makanan. Jika tidak memesan makanan, DP reservasi Rp100.000.</p>
                            <div className="max-h-80 space-y-2 overflow-y-auto rounded-lg border p-3">
                                {menuItems.length === 0 ? <p className="text-sm text-gray-500">Menu belum tersedia.</p> : menuItems.map(item => (
                                    <div key={item._id} className="flex items-center justify-between gap-3 border-b py-2 last:border-0">
                                        <div>
                                            <p className="font-medium text-gray-800">{item.name}</p>
                                            <p className="text-sm text-gray-500">{formatCurrency(item.price)}</p>
                                        </div>
                                        <div className="flex items-center gap-3">
                                            <button type="button" aria-label={`Kurangi ${item.name}`} onClick={() => updateQuantity(item._id, -1)}
                                                className="rounded-full border p-1.5 text-gray-700"><Minus size={15} /></button>
                                            <span className="w-5 text-center">{quantities[item._id] || 0}</span>
                                            <button type="button" aria-label={`Tambah ${item.name}`} onClick={() => updateQuantity(item._id, 1)}
                                                className="rounded-full border p-1.5 text-gray-700"><Plus size={15} /></button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                            <label className="mt-4 block text-sm font-medium text-gray-700">
                                Catatan (opsional)
                                <textarea rows="3" maxLength="500" value={notes} onChange={event => setNotes(event.target.value)}
                                    className="mt-2 w-full rounded-lg border border-gray-300 p-3" />
                            </label>
                        </section>

                        <section className="rounded-xl bg-amber-50 p-4">
                            <div className="flex justify-between gap-4 text-sm text-gray-700">
                                <span>Total makanan</span><strong>{formatCurrency(foodTotal)}</strong>
                            </div>
                            <div className="mt-2 flex justify-between gap-4 text-base font-bold text-gray-900">
                                <span>DP QRIS BTN</span><span>{formatCurrency(downPayment)}</span>
                            </div>
                            <p className="mt-2 text-xs text-gray-600">
                                {foodTotal > 0 ? 'Sisa makanan dan pajak dibayar di outlet.' : 'DP reservasi tanpa pesanan makanan.'}
                                {' '}BTN VA sedang menunggu spesifikasi dan aktivasi sandbox dari BTN.
                            </p>
                        </section>

                        <button type="submit" disabled={submitting || submissionUncertain || loadingTables || selectedCapacity < guestCount || !areaId}
                            className="w-full rounded-xl bg-amber-800 px-5 py-3.5 font-bold text-white transition hover:bg-amber-900 disabled:cursor-not-allowed disabled:opacity-50">
                            {submitting ? 'Membuat reservasi dan QR...' : 'Reservasi dan buat QRIS BTN'}
                        </button>
                        <p className="text-center text-xs text-gray-500">Jangan kirim ulang jika permintaan mengalami timeout atau error. Pastikan order/payment diperiksa dahulu.</p>
                    </form>
                )}
            </div>
        </main>
    );
}
