import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Coffee, MapPin, Monitor, Search, Wifi } from 'lucide-react';
import { getLockedCustomerDisplayDevice, lockCustomerDisplayDevice } from './deviceLock';

export default function CustomerDisplayDevicePicker() {
  const navigate = useNavigate();
  const [devices, setDevices] = useState([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const lockedDeviceId = getLockedCustomerDisplayDevice();

  useEffect(() => {
    if (lockedDeviceId) {
      navigate(`/customer-display/${encodeURIComponent(lockedDeviceId)}`, { replace: true });
    }
  }, [lockedDeviceId, navigate]);

  useEffect(() => {
    if (lockedDeviceId) return undefined;

    let cancelled = false;
    const loadDevices = async () => {
      setLoading(true);
      setError('');
      try {
        const response = await fetch('/api/devices?isActive=true&limit=200');
        if (!response.ok) {
          throw new Error(`Gagal memuat daftar device (${response.status})`);
        }
        const result = await response.json();
        if (!result.success || !Array.isArray(result.data)) {
          throw new Error(result.message || 'Daftar device tidak tersedia.');
        }
        if (!cancelled) {
          setDevices(result.data.filter((device) => device.isActive !== false && device.deviceId));
        }
      } catch (loadError) {
        console.error('Unable to load customer display devices:', loadError);
        if (!cancelled) setError(loadError.message || 'Gagal memuat daftar device.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadDevices();
    return () => {
      cancelled = true;
    };
  }, [lockedDeviceId]);

  const filteredDevices = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return devices;
    return devices.filter((device) => [
      device.deviceId,
      device.deviceName,
      device.location,
      device.outlet?.name,
      device.deviceType
    ].some((value) => String(value || '').toLowerCase().includes(query)));
  }, [devices, search]);

  const enterDisplay = (deviceId) => {
    lockCustomerDisplayDevice(deviceId);
    navigate(`/customer-display/${encodeURIComponent(deviceId)}`, { replace: true });
  };

  if (lockedDeviceId) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#e7ede5] p-6 text-[#294337]">
        <p className="font-serif text-xl">Membuka layar pesanan...</p>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#e7ede5] px-4 py-10 text-[#24382f] sm:px-8">
      <div className="mx-auto max-w-5xl">
        <header className="mb-9 flex items-center gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-[20px] bg-[#203b30] text-[#e2c491] shadow-lg">
            <Coffee size={27} />
          </div>
          <div>
            <p className="font-serif text-2xl font-bold text-[#233b30]">Baraja Coffee</p>
            <p className="mt-1 text-[10px] font-semibold uppercase tracking-[0.24em] text-[#829184]">
              Customer display setup
            </p>
          </div>
        </header>

        <section className="rounded-[30px] border border-white/80 bg-[#fafaf6] p-6 shadow-[0_18px_55px_rgba(28,56,42,0.08)] sm:p-9">
          <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
            <div>
              <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.22em] text-[#849285]">
                Langkah 1 dari 1
              </p>
              <h1 className="font-serif text-3xl font-semibold text-[#263d32] sm:text-4xl">
                Pilih device untuk display
              </h1>
              <p className="mt-2 max-w-xl text-sm leading-6 text-[#839084]">
                Pilih device yang akan mengirim pesanan ke layar ini. Setelah masuk, layar akan
                terkunci pada device ini dan tidak kembali ke pemilihan.
              </p>
            </div>
            <label className="relative block w-full sm:max-w-xs">
              <Search
                size={17}
                className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#91a092]"
              />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Cari nama, lokasi, atau ID"
                className="w-full rounded-2xl border border-[#e1e8df] bg-white py-3 pl-10 pr-4 text-sm outline-none transition focus:border-[#78927c] focus:ring-4 focus:ring-[#78927c]/10"
              />
            </label>
          </div>

          {loading && (
            <div className="mt-8 rounded-2xl bg-[#eff3ec] px-5 py-8 text-center text-sm text-[#738376]">
              Memuat device aktif...
            </div>
          )}

          {!loading && error && (
            <div className="mt-8 rounded-2xl border border-[#f1d8cd] bg-[#fff5f0] px-5 py-6 text-sm text-[#9b5b43]">
              {error}
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="ml-3 font-semibold underline underline-offset-2"
              >
                Coba lagi
              </button>
            </div>
          )}

          {!loading && !error && filteredDevices.length === 0 && (
            <div className="mt-8 rounded-2xl bg-[#eff3ec] px-5 py-8 text-center text-sm text-[#738376]">
              {devices.length
                ? 'Tidak ada device yang cocok dengan pencarian.'
                : 'Belum ada device aktif yang tersedia.'}
            </div>
          )}

          {!loading && !error && filteredDevices.length > 0 && (
            <div className="mt-8 grid gap-3 sm:grid-cols-2">
              {filteredDevices.map((device) => (
                <button
                  type="button"
                  key={device._id || device.deviceId}
                  onClick={() => enterDisplay(device.deviceId)}
                  className="group flex w-full items-center gap-4 rounded-[22px] border border-[#e5ebe2] bg-white p-4 text-left transition hover:-translate-y-0.5 hover:border-[#9aaf9b] hover:shadow-[0_12px_30px_rgba(35,59,45,0.09)] focus:outline-none focus:ring-4 focus:ring-[#78927c]/15 sm:p-5"
                >
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#edf1e9] text-[#58735d]">
                    <Monitor size={21} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-[#304539]">
                      {device.deviceName || device.deviceId}
                    </span>
                    <span className="mt-1 flex items-center gap-1.5 truncate text-xs text-[#8b988c]">
                      <MapPin size={12} />
                      {device.location || 'Lokasi tidak diatur'}
                      {device.outlet?.name ? ` · ${device.outlet.name}` : ''}
                    </span>
                    <span className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-[#f0f3ed] px-2.5 py-1 text-[10px] font-semibold text-[#69806c]">
                      <Wifi size={11} />
                      ID: {device.deviceId}
                    </span>
                  </span>
                  <ArrowRight
                    size={18}
                    className="shrink-0 text-[#9baa9c] transition group-hover:translate-x-1 group-hover:text-[#45664d]"
                  />
                </button>
              ))}
            </div>
          )}
        </section>

        <p className="mt-5 text-center text-[10px] font-medium uppercase tracking-[0.18em] text-[#8b998c]">
          Pilihan device akan dikunci pada browser ini
        </p>
      </div>
    </main>
  );
}
