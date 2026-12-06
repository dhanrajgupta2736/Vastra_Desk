import React from 'react';
import {
  CheckCircle2,
  Cloud,
  Database,
  Download,
  Printer,
  RefreshCw,
  Upload,
} from 'lucide-react';
import type {
  AppDataSnapshot,
  ReceiptConfig,
  ReceiptPageSize,
  ReceiptTextSize,
  Sale,
  ShopSettings,
} from '../types';
import {
  exportActiveSnapshotJson,
  getSavedSupabaseConfig,
  resetLocalDemoData,
  restoreBackupSnapshot,
  saveSupabaseConfig,
} from '../lib/db';
import {
  listAvailablePrinters,
  printReceipt,
  type PrinterDevice,
} from '../lib/printerBridge';
import { getResolvedReceiptConfig } from '../lib/printLayouts';
import { ReceiptPreviewCard } from './ReceiptPreviewCard';

interface SettingsPageProps {
  data: AppDataSnapshot;
  storageMode: 'SUPABASE' | 'LOCAL';
  onSaveSettings: (settings: ShopSettings) => Promise<void>;
  onReloadAll: () => Promise<void>;
  onOpenMobileSync?: () => void;
}

const PAGE_SIZE_OPTIONS: Array<{
  id: ReceiptPageSize;
  title: string;
  subtitle: string;
}> = [
  { id: '2INCH', title: '2 Inch', subtitle: '58mm' },
  { id: '3INCH', title: '3 Inch', subtitle: '68mm' },
  { id: '4INCH', title: '4 Inch', subtitle: '88mm' },
  { id: 'CUSTOM', title: 'Custom', subtitle: '(Chars)' },
];

export const SettingsPage: React.FC<SettingsPageProps> = ({
  data,
  storageMode,
  onSaveSettings,
  onReloadAll,
  onOpenMobileSync,
}) => {
  const [form, setForm] = React.useState<ShopSettings>(data.settings);
  const [printers, setPrinters] = React.useState<PrinterDevice[]>([]);
  const savedCfg = getSavedSupabaseConfig();
  const [sbUrl, setSbUrl] = React.useState(savedCfg?.url ?? '');
  const [sbKey, setSbKey] = React.useState(savedCfg?.anonKey ?? '');
  const [msg, setMsg] = React.useState<string | null>(null);
  const jsonInputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    setForm(data.settings);
  }, [data.settings]);

  React.useEffect(() => {
    void listAvailablePrinters().then(setPrinters);
  }, []);

  const receiptCfg = getResolvedReceiptConfig(form);

  function updateReceiptCfg(patch: Partial<ReceiptConfig>) {
    setForm((prev) => ({
      ...prev,
      receiptConfig: {
        ...getResolvedReceiptConfig(prev),
        ...patch,
      },
    }));
  }

  function notify(text: string) {
    setMsg(text);
    setTimeout(() => setMsg((c) => (c === text ? null : c)), 4000);
  }

  const samplePreviewSale: Sale = React.useMemo(
    () => ({
      id: 'preview-receipt',
      docType: 'SALE',
      invoiceNo: `Inv${form.nextInvoiceNo}`,
      saleDate: new Date().toISOString(),
      customerName: 'Shree Sai Garments (Sample Party)',
      customerMobile: '9833333333',
      pricingMode: 'RETAIL',
      subtotal: 4099,
      itemDiscountTotal: 350,
      billDiscountValue: 0,
      billDiscountType: 'PERCENT',
      billDiscountAmount: 0,
      additionalCharges: 0,
      netTotal: 3749,
      amountReceived: 3749,
      balanceDue: 0,
      paymentMode: 'CASH',
      paymentSplit: [],
      remarks: '',
      items: [
        {
          barcode: 'VK3P2699',
          itemName: 'VICHITRA KALI 3 PIS',
          sizeRange: 'LXL',
          qty: 1,
          unit: 'PCS',
          unitPrice: 2699,
          mrp: 2699,
          discountValue: 0,
          discountType: 'FLAT',
          discountAmount: 0,
          lineTotal: 2699,
          purchasePriceSnapshot: 1450,
        },
        {
          barcode: 'ALP260',
          itemName: 'ALPHINE NIGHTY',
          sizeRange: 'M-XXL',
          qty: 2,
          unit: 'PCS',
          unitPrice: 700,
          mrp: 700,
          discountValue: 25,
          discountType: 'PERCENT',
          discountAmount: 350,
          lineTotal: 1050,
          purchasePriceSnapshot: 210,
        },
      ],
    }),
    [form.nextInvoiceNo]
  );

  const sampleContext = React.useMemo(
    () => ({
      customerAddress: 'Main Market, Demo City',
      partyCurrentBalance: 800,
    }),
    []
  );

  async function handleSaveShop(e: React.FormEvent) {
    e.preventDefault();
    await onSaveSettings({
      ...form,
      receiptConfig: receiptCfg,
    });
    notify('Shop & thermal receipt layout settings saved!');
  }

  async function handleTestReceipt() {
    const res = await printReceipt(
      samplePreviewSale,
      { ...form, receiptConfig: receiptCfg },
      true,
      sampleContext
    );
    notify(
      res.success
        ? `Sent test thermal receipt to ${form.printerName}`
        : `Print failed: ${res.failureReason || 'Check printer'}`
    );
  }

  async function handleConnectSupabase(e: React.FormEvent) {
    e.preventDefault();
    if (!sbUrl.trim() || !sbKey.trim()) {
      saveSupabaseConfig(null);
      await onReloadAll();
      notify('Switched back to Local Storage mode');
      return;
    }
    saveSupabaseConfig({ url: sbUrl.trim(), anonKey: sbKey.trim() });
    try {
      await onReloadAll();
      notify('Connected to Supabase PostgreSQL!');
    } catch (err) {
      saveSupabaseConfig(null);
      notify(
        `Connection failed (make sure 001_init.sql ran in Supabase SQL Editor): ${
          err instanceof Error ? err.message : 'Error'
        }`
      );
    }
  }

  function handleExportJson() {
    const json = exportActiveSnapshotJson(data);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `VastraDesk-POS_backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5 max-w-6xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Settings, Thermal Receipt & Cloud Sync</h1>
          <p className="text-xs text-slate-500">
            Configure your KST thermal receipt layout, printer dimensions, and shop details.
          </p>
        </div>
      </div>

      {msg && (
        <div className="px-4 py-2.5 rounded-lg bg-slate-900 text-white text-xs font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400" /> {msg}
        </div>
      )}

      {/* Shop Profile & Thermal Receipt Designer (2-Column: Controls + Live Paper Preview) */}
      <form
        onSubmit={handleSaveShop}
        className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden"
      >
        <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70">
          <div className="flex items-center gap-2">
            <Printer className="w-4 h-4 text-sky-600" />
            <h2 className="text-sm font-bold text-slate-900">
              Thermal Printer & Receipt Layout
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleTestReceipt()}
              className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" /> Test Receipt Print
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold cursor-pointer"
            >
              Save Shop Settings
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
          {/* Left Controls */}
          <div className="lg:col-span-6 p-5 space-y-5 text-xs">
            {/* Page Size & Text Size */}
            <div className="space-y-3">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Thermal Paper & Text Size
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1.5">Page Size</label>
                <div className="grid grid-cols-4 border border-slate-300 rounded-lg overflow-hidden divide-x divide-slate-300">
                  {PAGE_SIZE_OPTIONS.map((opt) => {
                    const active = receiptCfg.pageSize === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => updateReceiptCfg({ pageSize: opt.id })}
                        className={`px-2 py-2 text-center transition cursor-pointer ${
                          active
                            ? 'bg-sky-600 text-white font-bold'
                            : 'bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <div className="text-xs font-semibold leading-tight">{opt.title}</div>
                        {opt.id === 'CUSTOM' ? (
                          <div className="mt-1 flex flex-col items-center gap-0.5">
                            <input
                              type="number"
                              min={32}
                              max={80}
                              aria-label="Custom characters per line"
                              value={receiptCfg.customChars}
                              onClick={(ev) => ev.stopPropagation()}
                              onChange={(ev) =>
                                updateReceiptCfg({
                                  pageSize: 'CUSTOM',
                                  customChars: Math.max(32, Math.min(80, Number(ev.target.value) || 57)),
                                })
                              }
                              className="w-12 text-center py-0.5 rounded bg-white text-slate-900 font-bold text-xs border border-sky-200"
                            />
                            <span className={`text-[10px] ${active ? 'text-sky-100' : 'text-slate-500'}`}>
                              (Chars)
                            </span>
                          </div>
                        ) : (
                          <div className={`text-[11px] mt-0.5 ${active ? 'text-sky-100' : 'text-slate-500'}`}>
                            {opt.subtitle}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="receipt-text-size" className="block font-semibold text-slate-700 mb-1">
                    Invoice Text Size
                  </label>
                  <select
                    id="receipt-text-size"
                    value={receiptCfg.textSize}
                    onChange={(e) =>
                      updateReceiptCfg({ textSize: e.target.value as ReceiptTextSize })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
                  >
                    <option value="SMALL">Small</option>
                    <option value="MEDIUM">Medium</option>
                    <option value="LARGE">Large</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="receipt-title" className="block font-semibold text-slate-700 mb-1">
                    Receipt Heading
                  </label>
                  <input
                    id="receipt-title"
                    type="text"
                    value={receiptCfg.receiptTitle}
                    onChange={(e) => updateReceiptCfg({ receiptTitle: e.target.value })}
                    placeholder="Tax Invoice"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-semibold"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-x-4 gap-y-2 pt-1">
                <label className="flex items-center gap-1.5 cursor-pointer text-slate-700 font-medium">
                  <input
                    type="checkbox"
                    checked={receiptCfg.showLogo}
                    onChange={(e) => updateReceiptCfg({ showLogo: e.target.checked })}
                  />
                  Show Brand Logo
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer text-slate-700 font-medium">
                  <input
                    type="checkbox"
                    checked={receiptCfg.showCurrentBalance}
                    onChange={(e) => updateReceiptCfg({ showCurrentBalance: e.target.checked })}
                  />
                  Current Bal.
                </label>
              </div>
            </div>

            {/* Shop Details */}
            <div className="space-y-3 border-t border-slate-200 pt-4">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Shop Header & Printer Details
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="shop-name" className="block font-semibold text-slate-600 mb-1">
                    Shop Name
                  </label>
                  <input
                    id="shop-name"
                    type="text"
                    value={form.shopName}
                    onChange={(e) => setForm({ ...form, shopName: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-bold"
                  />
                </div>
                <div>
                  <label htmlFor="shop-phone" className="block font-semibold text-slate-600 mb-1">
                    Ph.No.
                  </label>
                  <input
                    id="shop-phone"
                    type="text"
                    value={form.shopPhone}
                    onChange={(e) => setForm({ ...form, shopPhone: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="shop-address" className="block font-semibold text-slate-600 mb-1">
                    Shop Address
                  </label>
                  <input
                    id="shop-address"
                    type="text"
                    value={form.shopAddress}
                    onChange={(e) => setForm({ ...form, shopAddress: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label htmlFor="shop-state" className="block font-semibold text-slate-600 mb-1">
                    State
                  </label>
                  <input
                    id="shop-state"
                    type="text"
                    value={receiptCfg.shopState}
                    onChange={(e) => updateReceiptCfg({ shopState: e.target.value })}
                    placeholder="27-Demo State"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label htmlFor="shop-email" className="block font-semibold text-slate-600 mb-1">
                    Email
                  </label>
                  <input
                    id="shop-email"
                    type="email"
                    value={receiptCfg.shopEmail}
                    onChange={(e) => updateReceiptCfg({ shopEmail: e.target.value })}
                    placeholder="billing@vastradesk.example"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="receipt-footer" className="block font-semibold text-slate-600 mb-1">
                    Receipt Footer
                  </label>
                  <input
                    id="receipt-footer"
                    type="text"
                    value={form.receiptFooter}
                    onChange={(e) => setForm({ ...form, receiptFooter: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="wa-group-url" className="block font-semibold text-slate-600 mb-1">
                    WhatsApp Group Invite Link (Included in Customer WhatsApp Bill Message)
                  </label>
                  <input
                    id="wa-group-url"
                    type="url"
                    value={receiptCfg.waGroupInviteUrl ?? ''}
                    onChange={(e) => updateReceiptCfg({ waGroupInviteUrl: e.target.value })}
                    placeholder="https://chat.whatsapp.com/demo-shop-group"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="next-invoice-no" className="block font-semibold text-slate-600 mb-1">
                    Next Invoice No
                  </label>
                  <input
                    id="next-invoice-no"
                    type="number"
                    value={form.nextInvoiceNo}
                    onChange={(e) => setForm({ ...form, nextInvoiceNo: Number(e.target.value) || 1 })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-bold"
                  />
                </div>
                <div>
                  <label htmlFor="printer-name" className="block font-semibold text-slate-600 mb-1">
                    Thermal Printer Name {printers.length > 0 ? '(Detected)' : ''}
                  </label>
                  {printers.length > 0 ? (
                    <select
                      id="printer-name"
                      value={form.printerName}
                      onChange={(e) => setForm({ ...form, printerName: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
                    >
                      {printers.map((p) => (
                        <option key={p.name} value={p.name}>
                          {p.name} {p.isDefault ? '(Default)' : ''}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      id="printer-name"
                      type="text"
                      value={form.printerName}
                      onChange={(e) => setForm({ ...form, printerName: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-semibold"
                    />
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Right Live Thermal Receipt Preview */}
          <div className="lg:col-span-6 bg-slate-100/80 p-5 flex flex-col items-center justify-start">
            <div className="w-full flex items-center justify-between mb-3">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Live Thermal Receipt Preview
              </span>
              <span className="text-[11px] font-mono bg-white border border-slate-200 px-2 py-0.5 rounded text-slate-600">
                {receiptCfg.pageSize === 'CUSTOM'
                  ? `Custom ${receiptCfg.customChars} Chars`
                  : receiptCfg.pageSize}{' '}
                · {receiptCfg.textSize}
              </span>
            </div>
            <ReceiptPreviewCard
              sale={samplePreviewSale}
              settings={{ ...form, receiptConfig: receiptCfg }}
              context={sampleContext}
            />
          </div>
        </div>
      </form>

      {/* Cloud PostgreSQL (Supabase) Connection */}
      <form
        onSubmit={handleConnectSupabase}
        className="bg-white rounded-xl border border-slate-200 p-5 space-y-3 shadow-xs"
      >
        <div className="flex items-center justify-between border-b border-slate-200 pb-2">
          <div className="flex items-center gap-2">
            {storageMode === 'SUPABASE' ? (
              <Cloud className="w-4 h-4 text-emerald-600" />
            ) : (
              <Database className="w-4 h-4 text-amber-600" />
            )}
            <h2 className="text-sm font-bold text-slate-900">
              PostgreSQL Cloud Sync (Supabase — Anywhere Mobile Access)
            </h2>
          </div>
          <span
            className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
              storageMode === 'SUPABASE'
                ? 'bg-emerald-100 text-emerald-700'
                : 'bg-amber-100 text-amber-800'
            }`}
          >
            {storageMode === 'SUPABASE' ? 'Connected to PostgreSQL' : 'Currently Running Locally'}
          </span>
        </div>

        <p className="text-xs text-slate-600">
          When you&apos;re ready for Mobile access anywhere over the internet, run{' '}
          <code className="bg-slate-100 px-1.5 py-0.5 rounded">supabase/migrations/001_init.sql</code> in a free
          Supabase project SQL Editor and enter your Project URL &amp; Anon Key below:
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Supabase Project URL</label>
            <input
              type="url"
              value={sbUrl}
              onChange={(e) => setSbUrl(e.target.value)}
              placeholder="https://xxxxx.supabase.co"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
            />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Supabase Anon Public Key</label>
            <input
              type="password"
              value={sbKey}
              onChange={(e) => setSbKey(e.target.value)}
              placeholder="eyJhbGci..."
              className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
            />
          </div>
        </div>

        <div className="flex flex-wrap justify-between items-center gap-2 pt-1">
          <span className="text-[11px] text-slate-500">
            Leave both blank and click Save to stay in Local Mode.
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {onOpenMobileSync && (
              <button
                type="button"
                onClick={onOpenMobileSync}
                className="px-3.5 py-2 rounded-lg border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-800 text-xs font-bold cursor-pointer"
              >
                Open Mobile QR Pairing &amp; 24/7 Sync →
              </button>
            )}
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
            >
              Save & Test Connection
            </button>
          </div>
        </div>
      </form>

      {/* Local Backups & Future Roadmap Status */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <h3 className="text-sm font-bold text-slate-900">
            Full Shop Backup &amp; Restore ({storageMode === 'SUPABASE' ? 'Cloud + Local' : 'Local'})
          </h3>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleExportJson}
              className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Export Backup JSON
            </button>
            <input
              ref={jsonInputRef}
              type="file"
              accept=".json"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                  const txt = await file.text();
                  await restoreBackupSnapshot(txt);
                  await onReloadAll();
                  notify(
                    storageMode === 'SUPABASE'
                      ? 'Restored backup and synced to Supabase Cloud!'
                      : 'Restored local backup successfully'
                  );
                } catch (err) {
                  notify(err instanceof Error ? err.message : 'Backup restore failed');
                } finally {
                  e.target.value = '';
                }
              }}
            />
            <button
              type="button"
              onClick={() => jsonInputRef.current?.click()}
              className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" /> Restore JSON
            </button>
            <button
              type="button"
              onClick={async () => {
                if (confirm('Clear sample items & start with a blank shop database?')) {
                  resetLocalDemoData();
                  await onReloadAll();
                  notify('Cleared sample data');
                }
              }}
              className="px-3 py-1.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Start Blank
            </button>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2">
          <h3 className="text-sm font-bold text-slate-900">Future Modules (Schema Ready)</h3>
          <ul className="text-xs text-slate-600 space-y-1">
            <li>• <b>Phase 1.5 — Garment Exchanges (Active):</b> 48-hour exchange bills, no-refund lower-value exchanges &amp; automatic ± stock adjustment.</li>
            <li>• <b>Phase 2 (2–3 yrs) — GST Billing:</b> Dormant `tax_rate` & `enable_gst` ready (`OFF`).</li>
            <li>• <b>Phase 2 (2–3 yrs) — Loyalty & Estimates:</b> Dormant `loyalty_points` & `doc_type` ready (`OFF`).</li>
          </ul>
        </div>
      </div>
    </div>
  );
};
