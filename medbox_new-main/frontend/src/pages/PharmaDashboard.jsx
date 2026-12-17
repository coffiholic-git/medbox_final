import { useCallback, useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Download, LogOut, Moon, Plus, QrCode, Sun, Trash2, Factory, PackageCheck, Search, Printer, Boxes, ShieldCheck, CalendarDays, ClipboardPlus, History, Tags } from "lucide-react";
import { useStore } from "../store/useStore";
import { sound } from "../utils/audio";
import { logOutFirebase } from "../config/firebase";
import {
  createPharmaProductAPI,
  deletePharmaProductAPI,
  fetchPharmaProductsAPI,
} from "../utils/api";
import { downloadDataUrl, qrFileName, renderQrLabel } from "../utils/qr";
import ToastHost from "../components/ToastHost";
import Modal from "../components/Modal";

const FORMS = ["Tablet", "Capsule", "Syrup", "Injection", "Softgel", "Ointment", "Drops", "Inhaler", "Other"];
const EMPTY = { name: "", strength: "", form: "Tablet", batchNumber: "", quantity: 1, mfgDate: "", expiry: "", instructions: "" };

/** "2028-11" (month input) -> "11/2028", the format the patient app already parses. */
const monthToLabel = (v) => (v && /^\d{4}-\d{2}$/.test(v) ? `${v.slice(5)}/${v.slice(0, 4)}` : "");

const isExpiringSoon = (expiry) => {
  const match = /^([01]\d)\/(\d{4})$/.exec(expiry || "");
  if (!match) return false;
  const endOfExpiry = new Date(Number(match[2]), Number(match[1]), 0);
  const days = (endOfExpiry - new Date()) / 86400000;
  return days >= 0 && days <= 180;
};

function QrPreview({ product }) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    let alive = true;
    renderQrLabel(product, { qrSize: 360 })
      .then((url) => alive && setSrc(url))
      .catch(() => alive && setSrc(null));
    return () => {
      alive = false;
    };
  }, [product]);
  if (!src) return <div className="grid h-40 w-40 place-items-center rounded-xl bg-white/10 text-[11px] text-muted">QR…</div>;
  return (
    <img
      src={src}
      alt={`QR code for ${product.name} ${product.strength}`}
      className="h-40 w-40 shrink-0 rounded-xl bg-white object-contain"
    />
  );
}

export default function PharmaDashboard() {
  const user = useStore((s) => s.user);
  const logoutUser = useStore((s) => s.logoutUser);
  const pushToast = useStore((s) => s.pushToast);
  const soundEnabled = useStore((s) => s.soundEnabled);
  const activeTheme = useStore((s) => s.activeTheme);
  const setTheme = useStore((s) => s.setTheme);

  const [form, setForm] = useState(EMPTY);
  const [products, setProducts] = useState(null); // null = loading
  const [saving, setSaving] = useState(false);
  const [medicineFilter, setMedicineFilter] = useState("");
  const [batchFilter, setBatchFilter] = useState("");
  const [addedDateFilter, setAddedDateFilter] = useState("");
  const [section, setSection] = useState("history");
  const [addOpen, setAddOpen] = useState(false);
  const [sortBy, setSortBy] = useState("newest");
  const [selectedProductId, setSelectedProductId] = useState("");
  const [labelQuantity, setLabelQuantity] = useState(1);
  const [qrOpen, setQrOpen] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.theme = activeTheme;
  }, [activeTheme]);

  const load = useCallback(async () => {
    const rows = await fetchPharmaProductsAPI();
    if (rows === null) {
      pushToast("Could not load your medicines. Check the connection and try again.", "error");
      setProducts((prev) => prev ?? []);
      return;
    }
    setProducts(rows);
  }, [pushToast]);

  useEffect(() => {
    load();
  }, [load]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const visibleProducts = useMemo(() => {
    const medicine = medicineFilter.trim().toLowerCase();
    const batch = batchFilter.trim().toLowerCase();
    return (products || []).filter((product) =>
      (!medicine || product.name?.toLowerCase().includes(medicine))
      && (!batch || product.batchNumber?.toLowerCase().includes(batch))
      && (!addedDateFilter || new Date(product.createdAt || 0).toISOString().slice(0, 10) === addedDateFilter),
    );
  }, [products, medicineFilter, batchFilter, addedDateFilter]);

  const expiringSoon = useMemo(() => (products || []).filter((p) => isExpiringSoon(p.expiry)).length, [products]);
  const historyProducts = useMemo(() => [...visibleProducts].sort((a, b) => {
    if (sortBy === "name") return a.name.localeCompare(b.name);
    if (sortBy === "batch") return (a.batchNumber || "").localeCompare(b.batchNumber || "");
    if (sortBy === "quantity") return (b.quantity || 1) - (a.quantity || 1);
    return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
  }), [visibleProducts, sortBy]);
  const selectedProduct = useMemo(
    () => (products || []).find((product) => product.id === selectedProductId) || (products || [])[0] || null,
    [products, selectedProductId],
  );

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    const isDuplicate = (products || []).some((product) =>
      product.name?.trim().toLowerCase() === form.name.trim().toLowerCase()
      && (product.strength || "").trim().toLowerCase() === form.strength.trim().toLowerCase()
      && (product.form || "Tablet").trim().toLowerCase() === (form.form || "Tablet").trim().toLowerCase()
      && (product.batchNumber || "").trim().toLowerCase() === form.batchNumber.trim().toLowerCase(),
    );
    if (isDuplicate) {
      pushToast("This medicine batch is already registered. Use a different batch number to add a new batch.", "error");
      return;
    }
    setSaving(true);
    sound.playClick(soundEnabled);
    const result = await createPharmaProductAPI({
      name: form.name,
      strength: form.strength,
      form: form.form,
      batchNumber: form.batchNumber,
      quantity: Number(form.quantity),
      mfgDate: monthToLabel(form.mfgDate),
      expiry: monthToLabel(form.expiry),
      instructions: form.instructions,
    });
    setSaving(false);
    if (!result || result._error) {
      pushToast(result?._detail || "Could not create the QR code.", "error");
      return;
    }
    setProducts((prev) => [result, ...(prev || [])]);
    setSelectedProductId(result.id);
    setLabelQuantity(result.quantity || 1);
    setForm(EMPTY);
    setSection("history");
    setAddOpen(false);
    sound.playChime(soundEnabled);
    pushToast(`${result.name} saved with ${result.quantity} QR labels.`, "success");
  };

  const openLabelStudio = (product) => {
    setSelectedProductId(product.id);
    setLabelQuantity(product.quantity || 1);
    setSection("labels");
    setQrOpen(true);
  };

  const handleDownload = async (p) => {
    try {
      downloadDataUrl(await renderQrLabel(p), qrFileName(p));
      sound.playClick(soundEnabled);
    } catch {
      pushToast("Could not generate the QR image.", "error");
    }
  };

  const handlePrint = async (p, quantity = 1) => {
    try {
      const label = await renderQrLabel(p, { qrSize: 800 });
      const printWindow = window.open("", "_blank", "noopener,noreferrer");
      if (!printWindow) throw new Error("Popup blocked");
      const labels = Array.from({ length: Math.max(1, Math.min(250, Number(quantity) || 1)) }, () => `<img src="${label}" alt="Printable MedBox QR label">`).join("");
      printWindow.document.write(`<title>MedBox QR labels</title><style>body{margin:0;padding:12mm;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8mm}img{width:100%;height:auto;break-inside:avoid}@media print{body{padding:8mm;gap:6mm}}</style>${labels}`);
      printWindow.document.close();
      printWindow.onload = () => printWindow.print();
      sound.playClick(soundEnabled);
    } catch {
      pushToast("Could not open the print label. Check your pop-up settings.", "error");
    }
  };

  const handleDelete = async (p) => {
    if (!window.confirm(`Delete ${p.name} ${p.strength}? Any printed QR codes for it will stop working.`)) return;
    const res = await deletePharmaProductAPI(p.id);
    if (!res) {
      pushToast("Could not delete that medicine.", "error");
      return;
    }
    setProducts((prev) => prev.filter((x) => x.id !== p.id));
    pushToast(`${p.name} removed.`, "success");
  };

  const handleLogout = async () => {
    sound.playClick(soundEnabled);
    await logOutFirebase();
    logoutUser();
  };

  const cycleTheme = () => {
    const themes = ["midnight", "emerald", "light"];
    setTheme(themes[(themes.indexOf(activeTheme) + 1) % themes.length]);
  };

  return (
    <div className="relative min-h-screen text-ink">
      <a className="skip-link" href="#main">Skip to main content</a>
      <div className="ambient" style={{ width: 500, height: 500, background: "#3b82f6", top: -180, left: -160, opacity: 0.1 }} />
      <div className="ambient" style={{ width: 420, height: 420, background: "#8b5cf6", bottom: -80, right: -180, opacity: 0.12 }} />

      <header
        className="relative z-10 flex h-[72px] items-center justify-between px-5 sm:px-8"
        style={{ background: "var(--sidebar-bg)", borderBottom: "1px solid var(--sidebar-border)", backdropFilter: "blur(28px)" }}
      >
        <div className="flex items-center gap-2.5 text-[20px] font-extrabold tracking-tight">
          <span className="brand-gradient grid h-8 w-8 place-items-center rounded-xl text-xl font-black text-white">+</span>
          med<span className="brand-gradient-text">box</span>
          <span className="rounded-full border border-mint/30 bg-mint/10 px-2 py-0.5 font-mono text-[10px] text-mint">PHARMA</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="mr-2 hidden text-right sm:block">
            <strong className="block text-[13px]">{user?.displayName}</strong>
            <small className="block font-mono text-[10.5px] text-mint">{user?.email}</small>
          </div>
          <button onClick={cycleTheme} title="Change theme" className="grid h-9 w-9 place-items-center rounded-full border border-line text-ink hover:border-mint">
            {activeTheme === "light" ? <Sun size={16} /> : <Moon size={16} />}
          </button>
          <button onClick={handleLogout} title="Sign out" className="grid h-9 w-9 place-items-center rounded-full border border-line text-muted hover:border-coral hover:text-coral">
            <LogOut size={16} />
          </button>
        </div>
      </header>

      {/* Dedicated workspace panel — separate from the page content on desktop. */}
      <aside
        aria-label="Pharma portal pages"
        className="fixed inset-y-0 left-0 z-20 hidden w-60 flex-col border-r border-line px-3 pt-24 md:flex"
        style={{ background: "var(--sidebar-bg)", backdropFilter: "blur(28px)" }}
      >
        <span className="px-3 font-mono text-[10px] uppercase tracking-wide text-muted">Workspace</span>
        <nav className="mt-3 space-y-1">
          {[
            { id: "history", label: "Add medicine", icon: ClipboardPlus },
            { id: "labels", label: "Generate QR", icon: Tags },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setSection(id)}
              className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-[13px] font-extrabold transition ${section === id ? "brand-gradient text-white shadow-lg" : "text-muted hover:bg-mint/10 hover:text-ink"}`}
            >
              <Icon size={17} /> {label}
            </button>
          ))}
        </nav>
      </aside>

      <main id="main" tabIndex={-1} className="relative z-10 mx-auto max-w-6xl px-5 pb-20 pt-8 sm:px-8 md:ml-60 md:mr-0 md:max-w-none">
        <span className="font-mono text-[11px] uppercase tracking-wide text-mint">Manufacturer Portal</span>
        <h1 className="mt-1 text-[30px] font-extrabold tracking-tight">Medicine QR Codes</h1>
        <p className="mt-1 max-w-2xl text-[14px] text-muted">
          Register a medicine batch, download its QR code and print it on the packaging. When a patient scans it in the
          MedBox app, they instantly hear and see the medicine name and batch details you entered here.
        </p>

        <section aria-label="Portal overview" className="mt-6 grid gap-3 sm:grid-cols-3">
          {[
            { label: "Registered batches", value: products?.length ?? "—", icon: Boxes, detail: "Ready for QR labelling" },
            { label: "QR labels active", value: products?.length ?? "—", icon: ShieldCheck, detail: "Scannable in MedBox" },
            { label: "Expiry review", value: expiringSoon, icon: CalendarDays, detail: expiringSoon ? "Within the next 6 months" : "No near expiry batches" },
          ].map(({ label, value, icon: Icon, detail }) => (
            <div key={label} className="glass-card rounded-2xl p-4">
              <div className="flex items-start justify-between"><span className="font-mono text-[10px] uppercase tracking-wide text-muted">{label}</span><Icon size={16} className="text-mint" /></div>
              <strong className="mt-2 block text-[26px] leading-none">{value}</strong>
              <span className="mt-2 block text-[11px] text-muted">{detail}</span>
            </div>
          ))}
        </section>

        <nav aria-label="Pharma portal pages" className="mt-7 flex gap-1 rounded-2xl border border-line bg-navy-900/60 p-1.5 md:hidden">
          {[
            { id: "history", label: "Add medicine", icon: ClipboardPlus },
            { id: "labels", label: "Generate QR", icon: Tags },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setSection(id)}
              className={`flex flex-1 items-center gap-2 rounded-xl px-3 py-2 text-[12.5px] font-extrabold transition sm:px-4 ${section === id ? "brand-gradient text-white shadow-lg" : "text-muted hover:text-ink"}`}
            >
              <Icon size={15} /> {label}
            </button>
          ))}
        </nav>

        <div className="mt-5 min-w-0">
        <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Add medicine batch" labelledBy="addMedicineTitle" width="max-w-xl">
          {/* Create form */}
          <motion.form
            onSubmit={handleCreate}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="glass-card-bright h-fit space-y-3.5 rounded-[24px] p-5"
          >
            <div className="flex items-center gap-2 text-[15px] font-extrabold">
              <Factory size={17} className="text-mint" /> Add medicine batch
            </div>

            <div>
              <label htmlFor="ph-name" className="block font-mono text-[11px] uppercase text-muted">Medicine name *</label>
              <input id="ph-name" className="input mt-1" value={form.name} onChange={set("name")} placeholder="Paracetamol" required maxLength={120} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="ph-strength" className="block font-mono text-[11px] uppercase text-muted">Strength</label>
                <input id="ph-strength" className="input mt-1" value={form.strength} onChange={set("strength")} placeholder="500 mg" maxLength={60} />
              </div>
              <div>
                <label htmlFor="ph-form" className="block font-mono text-[11px] uppercase text-muted">Form</label>
                <select id="ph-form" className="input mt-1" value={form.form} onChange={set("form")}>
                  {FORMS.map((f) => (
                    <option key={f} value={f} className="text-black">{f}</option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label htmlFor="ph-batch" className="block font-mono text-[11px] uppercase text-muted">Batch number</label>
              <input id="ph-batch" className="input mt-1" value={form.batchNumber} onChange={set("batchNumber")} placeholder="B-20931" maxLength={60} />
            </div>
            <div>
              <label htmlFor="ph-quantity" className="block font-mono text-[11px] uppercase text-muted">QR label quantity *</label>
              <input id="ph-quantity" type="number" min="1" max="250" className="input mt-1" value={form.quantity} onChange={set("quantity")} required />
              <p className="mt-1 text-[10.5px] text-muted">This number of identical QR labels will be generated for this batch.</p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="ph-mfg" className="block font-mono text-[11px] uppercase text-muted">Mfg date</label>
                <input id="ph-mfg" type="month" className="input mt-1" value={form.mfgDate} onChange={set("mfgDate")} />
              </div>
              <div>
                <label htmlFor="ph-exp" className="block font-mono text-[11px] uppercase text-muted">Expiry</label>
                <input id="ph-exp" type="month" className="input mt-1" value={form.expiry} onChange={set("expiry")} />
              </div>
            </div>
            <div>
              <label htmlFor="ph-ins" className="block font-mono text-[11px] uppercase text-muted">Usage instructions</label>
              <textarea id="ph-ins" className="input mt-1 min-h-[70px]" value={form.instructions} onChange={set("instructions")} placeholder="1 tablet after meals" maxLength={300} />
            </div>

            <button type="submit" disabled={saving || !form.name.trim()} className="brand-btn flex w-full items-center justify-center gap-2 rounded-full py-3 text-[14px] font-extrabold disabled:opacity-50">
              <Plus size={16} /> {saving ? "Saving…" : "Save medicine batch"}
            </button>
          </motion.form>

          {false && <section aria-label="Your registered medicines" className="space-y-4">
            <div className="glass-card flex flex-col gap-3 rounded-2xl p-3 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <h2 className="text-[15px] font-extrabold">Batch registry</h2>
                <p className="text-[11.5px] text-muted">Filter by medicine name or batch number.</p>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 lg:w-[410px]">
                <label className="relative block">
                  <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                  <input value={medicineFilter} onChange={(e) => setMedicineFilter(e.target.value)} className="input py-2 pl-9 text-[12px]" placeholder="Medicine name" aria-label="Filter by medicine name" />
                </label>
                <label className="relative block">
                  <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                  <input value={batchFilter} onChange={(e) => setBatchFilter(e.target.value)} className="input py-2 pl-9 text-[12px]" placeholder="Batch number" aria-label="Filter by batch number" />
                </label>
              </div>
            </div>
            {products === null && <p className="text-[14px] text-muted">Loading…</p>}

            {products?.length === 0 && (
              <div className="glass-card grid place-items-center gap-2 rounded-[24px] p-10 text-center">
                <QrCode size={34} className="text-mint" />
                <p className="text-[14px] font-bold">No QR codes yet</p>
                <p className="max-w-xs text-[12.5px] text-muted">Fill in the form to register your first medicine and get a downloadable QR code.</p>
              </div>
            )}

            {products?.length > 0 && visibleProducts.length === 0 && (
              <div className="glass-card rounded-[24px] p-8 text-center text-[13px] text-muted">No batches match the selected medicine name and batch filters.</div>
            )}

            {visibleProducts.map((p) => (
              <motion.article
                key={p.id}
                layout
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="glass-card flex flex-col gap-4 rounded-[24px] p-4 sm:flex-row sm:items-center"
              >
                <QrPreview product={p} />
                <div className="min-w-0 flex-1">
                  <h2 className="flex items-center gap-2 truncate text-[18px] font-extrabold">
                    <PackageCheck size={17} className="shrink-0 text-mint" />
                    {p.name} <span className="font-medium text-muted">{p.strength}</span>
                  </h2>
                  <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[12.5px]">
                    <dt className="text-muted">Form</dt><dd>{p.form || "—"}</dd>
                    <dt className="text-muted">Batch</dt><dd className="font-mono">{p.batchNumber || "—"}</dd>
                    <dt className="text-muted">Mfg</dt><dd className="font-mono">{p.mfgDate || "—"}</dd>
                    <dt className="text-muted">Expiry</dt><dd className="font-mono">{p.expiry || "—"}</dd>
                  </dl>
                  {isExpiringSoon(p.expiry) && <span className="mt-2 inline-flex rounded-full border border-coral/30 bg-coral/10 px-2 py-0.5 font-mono text-[10px] text-coral">Expiry review due</span>}
                  {p.instructions && <p className="mt-1.5 text-[12.5px] text-muted">{p.instructions}</p>}
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button onClick={() => handleDownload(p)} className="brand-btn inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[12.5px] font-extrabold">
                      <Download size={14} /> Download QR (PNG)
                    </button>
                    <button onClick={() => handlePrint(p, p.quantity)} className="inline-flex items-center gap-1.5 rounded-full border border-mint/35 px-4 py-2 text-[12.5px] font-bold text-mint transition hover:bg-mint/10">
                      <Printer size={14} /> Print {p.quantity || 1} labels
                    </button>
                    <button onClick={() => handleDelete(p)} className="inline-flex items-center gap-1.5 rounded-full border border-line px-4 py-2 text-[12.5px] font-bold text-muted transition hover:border-coral hover:text-coral">
                      <Trash2 size={14} /> Delete
                    </button>
                  </div>
                </div>
              </motion.article>
            ))}
          </section>}
        </Modal>

        {section === "history" && (
          <section className="glass-card-bright rounded-[24px] p-5 sm:p-6">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <span className="font-mono text-[11px] uppercase tracking-wide text-mint">Medicine registry</span>
                <h2 className="mt-1 text-[22px] font-extrabold">Add and manage medicine batches</h2>
                <p className="mt-1 text-[13px] text-muted">Use Add medicine to register a new batch. Each form field is recorded in the registry below.</p>
              </div>
              <button onClick={() => setAddOpen(true)} className="brand-btn inline-flex shrink-0 items-center justify-center gap-2 rounded-full px-4 py-2.5 text-[12.5px] font-extrabold"><Plus size={15} /> Add medicine</button>
            </div>
            <div className="mt-5 overflow-x-auto rounded-2xl border border-line">
              <table className="w-full min-w-[1080px] text-left text-[12px]"><thead className="bg-navy-900/50 font-mono text-[10px] uppercase text-muted"><tr><th className="p-3">Medicine</th><th className="p-3">Strength</th><th className="p-3">Form</th><th className="p-3">Batch</th><th className="p-3">Quantity</th><th className="p-3">Mfg</th><th className="p-3">Expiry</th><th className="p-3">Instructions</th></tr></thead><tbody>
                {(products || []).map((product) => <tr key={product.id} className="border-t border-line"><td className="p-3 font-bold">{product.name}</td><td className="p-3">{product.strength || "—"}</td><td className="p-3">{product.form || "—"}</td><td className="p-3 font-mono">{product.batchNumber || "—"}</td><td className="p-3">{product.quantity || 1}</td><td className="p-3">{product.mfgDate || "—"}</td><td className="p-3">{product.expiry || "—"}</td><td className="max-w-56 truncate p-3" title={product.instructions}>{product.instructions || "—"}</td></tr>)}
                {products !== null && products.length === 0 && <tr><td colSpan="8" className="p-8 text-center text-muted">No medicine batches have been added.</td></tr>}
              </tbody></table>
            </div>
          </section>
        )}

        {section === "labels" && (
          <section className="glass-card-bright rounded-[24px] p-5 sm:p-6">
            <span className="font-mono text-[11px] uppercase tracking-wide text-mint">Generate QR</span>
            <h2 className="mt-1 text-[22px] font-extrabold">Choose a medicine batch</h2>
            <p className="mt-1 text-[13px] text-muted">Use the filters to find a batch, then use its QR action to open the label-generation popup.</p>
            <div className="mt-5 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              <input value={medicineFilter} onChange={(e) => setMedicineFilter(e.target.value)} className="input py-2 text-[12px]" placeholder="Medicine name" aria-label="Filter QR records by medicine name" />
              <input value={batchFilter} onChange={(e) => setBatchFilter(e.target.value)} className="input py-2 text-[12px]" placeholder="Batch number" aria-label="Filter QR records by batch number" />
              <input type="date" value={addedDateFilter} onChange={(e) => setAddedDateFilter(e.target.value)} className="input py-2 text-[12px]" aria-label="Filter QR records by date added" />
              <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} className="input py-2 text-[12px]" aria-label="Sort QR records"><option value="newest" className="text-black">Newest added</option><option value="name" className="text-black">Medicine name</option><option value="batch" className="text-black">Batch number</option><option value="quantity" className="text-black">Quantity</option></select>
            </div>
            <div className="mt-5 overflow-x-auto rounded-2xl border border-line"><table className="w-full min-w-[760px] text-left text-[12.5px]"><thead className="bg-navy-900/50 font-mono text-[10px] uppercase text-muted"><tr><th className="p-3">Medicine</th><th className="p-3">Batch</th><th className="p-3">Quantity</th><th className="p-3">Added</th><th className="p-3">Expiry</th><th className="p-3">QR</th></tr></thead><tbody>
              {historyProducts.map((product) => <tr key={product.id} className="border-t border-line"><td className="p-3 font-bold">{product.name} <span className="font-normal text-muted">{product.strength}</span></td><td className="p-3 font-mono">{product.batchNumber || "—"}</td><td className="p-3">{product.quantity || 1}</td><td className="p-3">{product.createdAt ? new Date(product.createdAt).toLocaleDateString() : "—"}</td><td className="p-3">{product.expiry || "—"}</td><td className="p-3"><button onClick={() => openLabelStudio(product)} className="brand-btn inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[12px] font-bold"><QrCode size={13} /> Generate QR</button></td></tr>)}
              {products !== null && historyProducts.length === 0 && <tr><td colSpan="6" className="p-8 text-center text-muted">No batches match these filters.</td></tr>}
            </tbody></table></div>
          </section>
        )}
        <Modal open={qrOpen} onClose={() => setQrOpen(false)} title="Generate QR labels" labelledBy="generateQrTitle" width="max-w-2xl">
          {selectedProduct && <div className="grid gap-5 sm:grid-cols-[1fr_200px]"><div><p className="text-[13px] text-muted">{selectedProduct.name} {selectedProduct.strength} · Batch {selectedProduct.batchNumber || "—"}</p><label className="mt-5 block font-mono text-[11px] uppercase text-muted" htmlFor="label-quantity">QR label quantity</label><input id="label-quantity" type="number" min="1" max="250" value={labelQuantity} onChange={(e) => setLabelQuantity(Math.max(1, Math.min(250, Number(e.target.value) || 1)))} className="input mt-1" /><p className="mt-2 text-[11.5px] text-muted">Saved quantity: {selectedProduct.quantity || 1}. Adjust this print run if required.</p><button onClick={() => handlePrint(selectedProduct, labelQuantity)} className="brand-btn mt-5 flex w-full items-center justify-center gap-2 rounded-full py-3 text-[13px] font-extrabold"><Printer size={15} /> Print {labelQuantity} labels</button><button onClick={() => handleDownload(selectedProduct)} className="mt-3 w-full text-[12px] font-bold text-mint hover:underline">Download one PNG label</button></div><div className="flex justify-center"><QrPreview product={selectedProduct} /></div></div>}
        </Modal>
        </div>
      </main>
      <ToastHost />
    </div>
  );
}
