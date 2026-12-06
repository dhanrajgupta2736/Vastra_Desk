import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FolderUp,
  Package,
  Receipt,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  Upload,
  Users,
  Wallet,
} from 'lucide-react';
import type { AppDataSnapshot } from '../types';
import { exportLocalSnapshotJson } from '../lib/db';
import { formatDateShort, formatInr } from '../lib/format';
import { formatPaymentModeLabel, getReceiptCustomerDisplay } from '../lib/printLayouts';
import {
  downloadVyaparSampleWorkbook,
  parseVyaparWorkbooksAsync,
  type ParsedVyaparBundle,
  type VyaparMigrationOptions,
  type VyaparMigrationResult,
  type VyaparSheetKind,
} from '../lib/vyaparImport';
import type { NavSection } from './Layout';

interface VyaparImportPageProps {
  data: AppDataSnapshot;
  storageMode: 'SUPABASE' | 'LOCAL';
  onCommitMigration: (
    bundle: ParsedVyaparBundle,
    options: VyaparMigrationOptions,
    onProgress?: (label: string) => void
  ) => Promise<VyaparMigrationResult>;
  onNavigate: (tab: NavSection) => void;
}

interface StagedFile {
  id: string;
  fileName: string;
  data: ArrayBuffer;
  forceKind?: VyaparSheetKind;
}

type PreviewTab = 'parties' | 'items' | 'sales' | 'purchases' | 'payments';

const KIND_LABELS: Record<VyaparSheetKind, { label: string; tone: string }> = {
  PARTIES: { label: 'Parties', tone: 'bg-indigo-100 text-indigo-800' },
  ITEMS: { label: 'Items & Stock', tone: 'bg-sky-100 text-sky-800' },
  SALES: { label: 'Sale Invoices', tone: 'bg-emerald-100 text-emerald-800' },
  SALE_ITEM_DETAILS: { label: 'Sale Item Details', tone: 'bg-teal-100 text-teal-800' },
  PURCHASES: { label: 'Purchase Bills', tone: 'bg-amber-100 text-amber-800' },
  PURCHASE_ITEM_DETAILS: { label: 'Purchase Item Details', tone: 'bg-orange-100 text-orange-800' },
  PAYMENTS: { label: 'Payments', tone: 'bg-violet-100 text-violet-800' },
  ALL_TRANSACTIONS: { label: 'All Transactions', tone: 'bg-blue-100 text-blue-800' },
  UNKNOWN: { label: 'Unrecognized', tone: 'bg-rose-100 text-rose-800' },
};

const STARTER_DEMO_BARCODES = new Set(['VK3P2699', 'ALP260', 'KIDS2232', 'KUR3438']);

export const VyaparImportPage: React.FC<VyaparImportPageProps> = ({
  data,
  storageMode,
  onCommitMigration,
  onNavigate,
}) => {
  const [stagedFiles, setStagedFiles] = React.useState<StagedFile[]>([]);
  const [dragActive, setDragActive] = React.useState(false);
  const [previewTab, setPreviewTab] = React.useState<PreviewTab>('parties');
  const [duplicateStrategy, setDuplicateStrategy] = React.useState<'UPDATE' | 'SKIP'>('UPDATE');
  const hasStarterDemo = React.useMemo(
    () =>
      data.sales.length === 0 &&
      data.items.some((i) => STARTER_DEMO_BARCODES.has(i.barcode.toUpperCase())),
    [data.items, data.sales.length]
  );
  const [clearStarterDemoData, setClearStarterDemoData] = React.useState(false);
  const [historicalMode, setHistoricalMode] = React.useState(true);
  const [enabledKinds, setEnabledKinds] = React.useState({
    parties: true,
    items: true,
    sales: true,
    purchases: true,
    payments: true,
  });

  const [parsedBundle, setParsedBundle] = React.useState<ParsedVyaparBundle | null>(null);
  const [parsing, setParsing] = React.useState(false);
  const [parseStatus, setParseStatus] = React.useState<string | null>(null);
  const [importing, setImporting] = React.useState(false);
  const [importProgress, setImportProgress] = React.useState<string | null>(null);
  const [importError, setImportError] = React.useState<string | null>(null);
  const [lastResult, setLastResult] = React.useState<VyaparMigrationResult | null>(null);
  const [toast, setToast] = React.useState<string | null>(null);

  const mainInputRef = React.useRef<HTMLInputElement>(null);
  const slotInputRefs = React.useRef<Record<string, HTMLInputElement | null>>({});

  function notify(msg: string) {
    setToast(msg);
    setTimeout(() => setToast((c) => (c === msg ? null : c)), 4000);
  }

  React.useEffect(() => {
    if (stagedFiles.length === 0) {
      setParsedBundle(null);
      setParsing(false);
      setParseStatus(null);
      return;
    }
    let cancelled = false;
    setParsing(true);
    setParseStatus(`Reading ${stagedFiles.length} Excel file${stagedFiles.length === 1 ? '' : 's'}...`);
    void parseVyaparWorkbooksAsync(
      stagedFiles.map((f) => ({
        fileName: f.fileName,
        data: f.data,
        forceKind: f.forceKind,
      })),
      (label) => {
        if (!cancelled) setParseStatus(label);
      }
    ).then(
      (res) => {
        if (cancelled) return;
        setParsedBundle(res);
        setParsing(false);
        setParseStatus(null);
      },
      (err) => {
        if (cancelled) return;
        setImportError(err instanceof Error ? err.message : 'Failed to parse Vyapar Excel files');
        setParsing(false);
        setParseStatus(null);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [stagedFiles]);

  // Automatically pick first non-empty preview tab whenever new files are added
  React.useEffect(() => {
    if (!parsedBundle) return;
    const order: Array<{ key: PreviewTab; count: number }> = [
      { key: 'parties', count: parsedBundle.parties.length },
      { key: 'items', count: parsedBundle.items.length },
      { key: 'sales', count: parsedBundle.sales.length },
      { key: 'purchases', count: parsedBundle.purchases.length },
      { key: 'payments', count: parsedBundle.payments.length },
    ];
    const current = order.find((o) => o.key === previewTab);
    if (!current || current.count === 0) {
      const firstNonEmpty = order.find((o) => o.count > 0);
      if (firstNonEmpty) setPreviewTab(firstNonEmpty.key);
    }
  }, [parsedBundle, previewTab]);

  async function addFiles(fileList: FileList | File[], forceKind?: VyaparSheetKind) {
    setImportError(null);
    setLastResult(null);
    const arr = Array.from(fileList);
    if (arr.length === 0) return;

    const loaded: StagedFile[] = [];
    for (const file of arr) {
      const buf = await file.arrayBuffer();
      loaded.push({
        id: `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        fileName: file.name,
        data: buf,
        forceKind,
      });
    }
    setStagedFiles((prev) => [...prev, ...loaded]);
  }

  function removeFile(id: string) {
    setStagedFiles((prev) => prev.filter((f) => f.id !== id));
    setLastResult(null);
  }

  function clearAllStaged() {
    setStagedFiles([]);
    setImportError(null);
    setLastResult(null);
  }

  function handleDownloadBackup() {
    const json = exportLocalSnapshotJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `KST_Safety_Backup_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify('Safety backup JSON downloaded');
  }

  async function handleRunMigration() {
    if (!parsedBundle || importing) return;
    setImportError(null);
    setImporting(true);
    setImportProgress('Preparing Vyapar import...');
    try {
      const res = await onCommitMigration(
        parsedBundle,
        {
          duplicateStrategy,
          clearStarterDemoData,
          adjustBalancesFromTransactions: !historicalMode,
          importParties: enabledKinds.parties,
          importItems: enabledKinds.items,
          importSales: enabledKinds.sales,
          importPurchases: enabledKinds.purchases,
          importPayments: enabledKinds.payments,
        },
        (label) => setImportProgress(label)
      );
      setLastResult(res);
      notify('Vyapar data imported successfully!');
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to import Vyapar data');
    } finally {
      setImporting(false);
      setImportProgress(null);
    }
  }

  const totalSelectedRecords = parsedBundle
    ? (enabledKinds.parties ? parsedBundle.parties.length : 0) +
      (enabledKinds.items ? parsedBundle.items.length : 0) +
      (enabledKinds.sales ? parsedBundle.sales.length : 0) +
      (enabledKinds.purchases ? parsedBundle.purchases.length : 0) +
      (enabledKinds.payments ? parsedBundle.payments.length : 0)
    : 0;

  const salesTotalAmount = React.useMemo(
    () => (parsedBundle ? parsedBundle.sales.reduce((sum, s) => sum + s.netTotal, 0) : 0),
    [parsedBundle]
  );
  const purchasesTotalAmount = React.useMemo(
    () => (parsedBundle ? parsedBundle.purchases.reduce((sum, p) => sum + p.totalAmount, 0) : 0),
    [parsedBundle]
  );

  return (
    <div className="space-y-4 max-w-6xl">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Import Old Data from Vyapar App</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Upload your exported Vyapar Excel (.xlsx / .xls) or CSV reports for Parties, Items, Sale
            Invoices (with Item Details), Purchase Bills, and Payments.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {storageMode === 'LOCAL' && (
            <button
              type="button"
              onClick={handleDownloadBackup}
              className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" /> Backup Existing Data
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              downloadVyaparSampleWorkbook();
              notify('Downloaded KST_Vyapar_Migration_Sample.xlsx');
            }}
            className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Download Sample Vyapar Excel
          </button>
        </div>
      </div>

      {toast && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg px-3.5 py-2 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          {toast}
        </div>
      )}

      {/* How to Export from Vyapar App (4-step quick cards with per-type uploaders) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          {
            key: 'parties',
            title: '1. Parties Details',
            path: 'Vyapar → Parties → Export Parties (Excel)',
            hint: 'Imports names, mobiles, addresses, GSTIN, receivable & payable balances.',
            kind: 'PARTIES' as VyaparSheetKind,
            icon: Users,
            accent: 'text-indigo-700 bg-indigo-50 border-indigo-200',
          },
          {
            key: 'items',
            title: '2. Items & Stock',
            path: 'Vyapar → Items → Export Items (Excel)',
            hint: 'Imports item codes, names, retail/wholesale/purchase rates, discounts & stock.',
            kind: 'ITEMS' as VyaparSheetKind,
            icon: Package,
            accent: 'text-sky-700 bg-sky-50 border-sky-200',
          },
          {
            key: 'sales',
            title: '3. Sale Invoices',
            path: 'Vyapar → Reports → Sale → Excel (tick Item Details)',
            hint: 'Imports old bills, dates, customer mobiles, payment modes & full line items.',
            kind: undefined,
            icon: Receipt,
            accent: 'text-emerald-700 bg-emerald-50 border-emerald-200',
          },
          {
            key: 'purchases',
            title: '4. Purchases & Payments',
            path: 'Vyapar → Reports → Purchase / All Transactions',
            hint: 'Imports supplier purchase bills and payment-in / payment-out history.',
            kind: undefined,
            icon: ShoppingBag,
            accent: 'text-amber-700 bg-amber-50 border-amber-200',
          },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.key}
              className="bg-white rounded-xl border border-[#dde3ec] p-3.5 flex flex-col justify-between gap-2.5"
            >
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <span className={`w-7 h-7 rounded-lg border flex items-center justify-center ${card.accent}`}>
                    <Icon className="w-3.5 h-3.5" />
                  </span>
                  <h2 className="text-xs font-bold text-slate-900">{card.title}</h2>
                </div>
                <div className="text-[11px] font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded px-2 py-1">
                  {card.path}
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed">{card.hint}</p>
              </div>

              <div>
                <input
                  ref={(el) => {
                    slotInputRefs.current[card.key] = el;
                  }}
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  multiple
                  aria-label={`Upload ${card.title} Excel file`}
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) void addFiles(e.target.files, card.kind);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => slotInputRefs.current[card.key]?.click()}
                  className="w-full py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-3 h-3" /> Upload File
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Unified Multi-File Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          if (e.dataTransfer.files?.length) {
            void addFiles(e.dataTransfer.files);
          }
        }}
        className={`rounded-xl border-2 border-dashed p-6 text-center transition ${
          dragActive
            ? 'border-sky-500 bg-sky-50/70'
            : 'border-slate-300 bg-white hover:border-slate-400'
        }`}
      >
        <input
          ref={mainInputRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          multiple
          aria-label="Choose Vyapar Excel or CSV files"
          className="hidden"
          onChange={(e) => {
            if (e.target.files) void addFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <div className="mx-auto w-11 h-11 rounded-full bg-slate-100 text-slate-700 flex items-center justify-center mb-2.5">
          <FolderUp className="w-5 h-5" />
        </div>
        <div className="text-sm font-bold text-slate-900">
          Drop all your Vyapar Excel / CSV files here at once
        </div>
        <p className="text-xs text-slate-500 mt-1 max-w-xl mx-auto">
          VastraDesk POS automatically detects Parties, Items, Sale Report + Item Details sheets,
          Purchase Bills, and All Transactions — even with Vyapar title banners above headers.
        </p>
        <div className="mt-3.5 flex flex-wrap justify-center gap-2">
          <button
            type="button"
            onClick={() => mainInputRef.current?.click()}
            className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" /> Choose Vyapar Files (.xlsx / .csv)
          </button>
          {stagedFiles.length > 0 && (
            <button
              type="button"
              onClick={clearAllStaged}
              className="px-3.5 py-2 rounded-lg bg-white border border-slate-300 hover:bg-rose-50 hover:text-rose-700 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" /> Clear Loaded Files
            </button>
          )}
        </div>
      </div>

      {/* Completion Result Banner */}
      {lastResult && (
        <div className="bg-emerald-50 border border-emerald-300 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
              <div>
                <h2 className="text-sm font-bold text-emerald-950">
                  Migration Complete! Old Vyapar Data Imported
                </h2>
                <p className="text-xs text-emerald-800">
                  Next POS Invoice Number automatically set to{' '}
                  <span className="font-bold">#{lastResult.nextInvoiceNo}</span>
                  {lastResult.demoCleared ? ' · Starter demo items & parties removed.' : ''}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={clearAllStaged}
              className="px-3 py-1.5 rounded-lg bg-white border border-emerald-300 hover:bg-emerald-100 text-emerald-900 text-xs font-bold cursor-pointer"
            >
              Import More Files
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs tabular-nums">
            {[
              { label: 'Parties', c: lastResult.parties, nav: 'parties' as NavSection },
              { label: 'Items', c: lastResult.items, nav: 'items' as NavSection },
              { label: 'Sale Invoices', c: lastResult.sales, nav: 'sales' as NavSection },
              { label: 'Purchase Bills', c: lastResult.purchases, nav: 'purchases' as NavSection },
              { label: 'Payments', c: lastResult.payments, nav: 'reports' as NavSection },
            ].map((stat) => (
              <button
                key={stat.label}
                type="button"
                onClick={() => onNavigate(stat.nav)}
                className="text-left bg-white rounded-lg border border-emerald-200 p-2.5 hover:border-emerald-400 transition cursor-pointer"
              >
                <div className="text-[11px] font-bold text-slate-600 flex items-center justify-between">
                  {stat.label}
                  <ArrowRight className="w-3 h-3 text-emerald-600" />
                </div>
                <div className="mt-1 text-xs font-bold text-emerald-800">
                  +{stat.c.added} added
                </div>
                <div className="text-[10px] text-slate-500">
                  {stat.c.updated} updated · {stat.c.skipped} skipped
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Parsing Progress Banner */}
      {parsing && (
        <div className="bg-sky-50 border border-sky-200 text-sky-900 rounded-xl px-4 py-3 text-xs font-semibold flex items-center gap-2.5">
          <RefreshCw className="w-4 h-4 text-sky-600 animate-spin shrink-0" />
          <span>{parseStatus || 'Parsing Vyapar Excel files...'}</span>
        </div>
      )}

      {/* Staged Files & Interactive Preview */}
      {parsedBundle && !parsing && (
        <div className="space-y-4">
          {/* Detected Sheets Bar */}
          <div className="bg-white rounded-xl border border-[#dde3ec] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                Loaded Files &amp; Auto-Detected Vyapar Sheets ({parsedBundle.sheets.length})
              </h2>
              <span className="text-[11px] text-slate-500">
                Upload additional files anytime — Sale Report &amp; Item Details link automatically.
              </span>
            </div>

            <div className="flex flex-wrap gap-2">
              {stagedFiles.map((f) => {
                const fileSheets = parsedBundle.sheets.filter((s) => s.fileName === f.fileName);
                return (
                  <div
                    key={f.id}
                    className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span className="font-semibold text-slate-800">{f.fileName}</span>
                    {fileSheets.map((s) => {
                      const meta = KIND_LABELS[s.detectedKind];
                      return (
                        <span
                          key={`${f.id}-${s.sheetName}`}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${meta.tone}`}
                        >
                          {s.sheetName}: {meta.label} ({s.rowCount})
                        </span>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => removeFile(f.id)}
                      aria-label={`Remove ${f.fileName}`}
                      className="text-slate-400 hover:text-rose-600 cursor-pointer ml-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>

            {parsedBundle.warnings.length > 0 && (
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-900 space-y-1">
                <div className="font-bold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  Parser Notices ({parsedBundle.warnings.length})
                </div>
                <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
                  {parsedBundle.warnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Toggleable Entity Selection Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
            {(
              [
                {
                  key: 'parties' as PreviewTab,
                  label: 'Parties',
                  count: parsedBundle.parties.length,
                  sub: 'Customers & Suppliers',
                  icon: Users,
                },
                {
                  key: 'items' as PreviewTab,
                  label: 'Items',
                  count: parsedBundle.items.length,
                  sub: 'Catalog & Stock',
                  icon: Package,
                },
                {
                  key: 'sales' as PreviewTab,
                  label: 'Sale Invoices',
                  count: parsedBundle.sales.length,
                  sub: salesTotalAmount > 0 ? formatInr(salesTotalAmount) : 'Bills & Line Items',
                  icon: Receipt,
                },
                {
                  key: 'purchases' as PreviewTab,
                  label: 'Purchase Bills',
                  count: parsedBundle.purchases.length,
                  sub: purchasesTotalAmount > 0 ? formatInr(purchasesTotalAmount) : 'Supplier Bills',
                  icon: ShoppingBag,
                },
                {
                  key: 'payments' as PreviewTab,
                  label: 'Payments',
                  count: parsedBundle.payments.length,
                  sub: 'Payment-In / Out',
                  icon: Wallet,
                },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = previewTab === item.key;
              const checked = enabledKinds[item.key];
              return (
                <div
                  key={item.key}
                  className={`rounded-xl border p-3 transition ${
                    active
                      ? 'bg-sky-50/70 border-sky-400'
                      : 'bg-white border-[#dde3ec] hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <button
                      type="button"
                      onClick={() => setPreviewTab(item.key)}
                      className="flex items-center gap-1.5 text-left cursor-pointer"
                    >
                      <Icon className="w-3.5 h-3.5 text-slate-600" />
                      <span className="text-xs font-bold text-slate-800">{item.label}</span>
                    </button>
                    <input
                      type="checkbox"
                      aria-label={`Include ${item.label} in import`}
                      checked={checked}
                      disabled={item.count === 0}
                      onChange={(e) =>
                        setEnabledKinds((prev) => ({ ...prev, [item.key]: e.target.checked }))
                      }
                      className="cursor-pointer"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreviewTab(item.key)}
                    className="w-full text-left mt-1.5 cursor-pointer"
                  >
                    <div className="text-xl font-bold text-slate-900 tabular-nums">{item.count}</div>
                    <div className="text-[11px] text-slate-500 truncate">{item.sub}</div>
                  </button>
                </div>
              );
            })}
          </div>

          {/* Preview Data Table */}
          <div className="bg-white rounded-xl border border-[#dde3ec] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
              <div className="text-xs font-bold text-slate-800">
                Preview:{' '}
                {previewTab === 'parties'
                  ? `Parties (${parsedBundle.parties.length})`
                  : previewTab === 'items'
                    ? `Items (${parsedBundle.items.length})`
                    : previewTab === 'sales'
                      ? `Sale Invoices (${parsedBundle.sales.length})`
                      : previewTab === 'purchases'
                        ? `Purchase Bills (${parsedBundle.purchases.length})`
                        : `Payments (${parsedBundle.payments.length})`}
              </div>
              <span className="text-[11px] text-slate-500">Showing up to 50 rows before import</span>
            </div>

            <div className="overflow-x-auto max-h-80 overflow-y-auto">
              {previewTab === 'parties' && (
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0">
                    <tr>
                      <th className="py-2 px-3">Party Name</th>
                      <th className="py-2 px-3">Mobile</th>
                      <th className="py-2 px-3">Type</th>
                      <th className="py-2 px-3">Address</th>
                      <th className="py-2 px-3 text-right">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {parsedBundle.parties.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-400">
                          No party rows parsed yet.
                        </td>
                      </tr>
                    ) : (
                      parsedBundle.parties.slice(0, 50).map((p, idx) => (
                        <tr key={idx}>
                          <td className="py-2 px-3 font-semibold text-slate-900">{p.name}</td>
                          <td className="py-2 px-3 text-slate-600">{p.mobile || '—'}</td>
                          <td className="py-2 px-3">
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold">
                              {p.partyType}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-slate-500 max-w-xs truncate">
                            {p.address || '—'}
                          </td>
                          <td
                            className={`py-2 px-3 text-right font-bold ${
                              p.currentBalance > 0
                                ? 'text-emerald-700'
                                : p.currentBalance < 0
                                  ? 'text-rose-700'
                                  : 'text-slate-600'
                            }`}
                          >
                            {p.currentBalance > 0
                              ? `${formatInr(p.currentBalance)} Rec`
                              : p.currentBalance < 0
                                ? `${formatInr(Math.abs(p.currentBalance))} Pay`
                                : '₹0'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              )}

              {previewTab === 'items' && (
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0">
                    <tr>
                      <th className="py-2 px-3">Code</th>
                      <th className="py-2 px-3">Item Name</th>
                      <th className="py-2 px-3">Category / Size</th>
                      <th className="py-2 px-3 text-right">Retail</th>
                      <th className="py-2 px-3 text-right">Wholesale</th>
                      <th className="py-2 px-3 text-right">Purchase</th>
                      <th className="py-2 px-3 text-right">Stock</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {parsedBundle.items.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-6 text-center text-slate-400">
                          No item rows parsed yet.
                        </td>
                      </tr>
                    ) : (
                      parsedBundle.items.slice(0, 50).map((it, idx) => (
                        <tr key={idx}>
                          <td className="py-2 px-3 font-mono font-semibold text-slate-700">
                            {it.barcode}
                          </td>
                          <td className="py-2 px-3 font-semibold text-slate-900">{it.name}</td>
                          <td className="py-2 px-3 text-slate-500">
                            {it.category} · {it.sizeRange}
                          </td>
                          <td className="py-2 px-3 text-right font-semibold">
                            {formatInr(it.retailPrice)}
                            {it.defaultDiscountValue > 0 && (
                              <span className="ml-1 text-[10px] text-emerald-700">
                                (-{it.defaultDiscountValue}
                                {it.defaultDiscountType === 'PERCENT' ? '%' : '₹'})
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 text-right text-slate-600">
                            {formatInr(it.wholesalePrice)}
                          </td>
                          <td className="py-2 px-3 text-right text-slate-600">
                            {formatInr(it.purchasePrice)}
                          </td>
                          <td className="py-2 px-3 text-right font-bold text-slate-900">
                            {it.currentStock} {it.unit}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              )}

              {previewTab === 'sales' && (
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0">
                    <tr>
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Invoice #</th>
                      <th className="py-2 px-3">Customer</th>
                      <th className="py-2 px-3">Items</th>
                      <th className="py-2 px-3">Payment Mode</th>
                      <th className="py-2 px-3 text-right">Net Total</th>
                      <th className="py-2 px-3 text-right">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {parsedBundle.sales.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-6 text-center text-slate-400">
                          No sale invoices parsed yet.
                        </td>
                      </tr>
                    ) : (
                      parsedBundle.sales.slice(0, 50).map((s, idx) => {
                        const cust = getReceiptCustomerDisplay(s);
                        return (
                          <tr key={idx}>
                            <td className="py-2 px-3 text-slate-600">{formatDateShort(s.saleDate)}</td>
                            <td className="py-2 px-3 font-bold text-slate-900">#{s.invoiceNo}</td>
                            <td className="py-2 px-3">
                              <span className="font-semibold text-slate-800">{cust.primaryLabel}</span>
                              {cust.phoneLine && (
                                <span className="text-slate-500 ml-1">({cust.phoneLine})</span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-slate-600">
                              {s.items.length} line{s.items.length === 1 ? '' : 's'}
                            </td>
                            <td className="py-2 px-3 font-medium text-slate-700">
                              {formatPaymentModeLabel(s)}
                            </td>
                            <td className="py-2 px-3 text-right font-bold text-slate-900">
                              {formatInr(s.netTotal)}
                            </td>
                            <td className="py-2 px-3 text-right font-semibold text-rose-700">
                              {formatInr(s.balanceDue)}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              )}

              {previewTab === 'purchases' && (
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0">
                    <tr>
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Bill No</th>
                      <th className="py-2 px-3">Supplier</th>
                      <th className="py-2 px-3">Mode</th>
                      <th className="py-2 px-3 text-right">Total</th>
                      <th className="py-2 px-3 text-right">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {parsedBundle.purchases.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-slate-400">
                          No purchase bills parsed yet.
                        </td>
                      </tr>
                    ) : (
                      parsedBundle.purchases.slice(0, 50).map((p, idx) => (
                        <tr key={idx}>
                          <td className="py-2 px-3 text-slate-600">{formatDateShort(p.purchaseDate)}</td>
                          <td className="py-2 px-3 font-bold text-slate-900">#{p.purchaseNo}</td>
                          <td className="py-2 px-3 font-semibold text-slate-800">{p.supplierName}</td>
                          <td className="py-2 px-3 text-slate-600">{p.paymentMode}</td>
                          <td className="py-2 px-3 text-right font-bold text-slate-900">
                            {formatInr(p.totalAmount)}
                          </td>
                          <td className="py-2 px-3 text-right font-semibold text-rose-700">
                            {formatInr(p.balanceDue)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              )}

              {previewTab === 'payments' && (
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0">
                    <tr>
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Type</th>
                      <th className="py-2 px-3">Party</th>
                      <th className="py-2 px-3">Mode</th>
                      <th className="py-2 px-3 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {parsedBundle.payments.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-400">
                          No payment records parsed yet.
                        </td>
                      </tr>
                    ) : (
                      parsedBundle.payments.slice(0, 50).map((p, idx) => (
                        <tr key={idx}>
                          <td className="py-2 px-3 text-slate-600">{formatDateShort(p.paymentDate)}</td>
                          <td className="py-2 px-3 font-semibold text-slate-800">{p.paymentType}</td>
                          <td className="py-2 px-3 text-slate-800">{p.partyName}</td>
                          <td className="py-2 px-3 text-slate-600">{p.mode}</td>
                          <td className="py-2 px-3 text-right font-bold text-slate-900">
                            {formatInr(p.amount)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {/* Migration Options & Commit Bar */}
          <div className="bg-white rounded-xl border border-[#dde3ec] p-4 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="space-y-2">
                <label htmlFor="vyapar-dup-strategy" className="block font-bold text-slate-700">
                  If a Party, Item Code, or Invoice # Already Exists
                </label>
                <select
                  id="vyapar-dup-strategy"
                  value={duplicateStrategy}
                  onChange={(e) => setDuplicateStrategy(e.target.value as 'UPDATE' | 'SKIP')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold text-slate-800"
                >
                  <option value="UPDATE">Update existing records with Vyapar values</option>
                  <option value="SKIP">Skip duplicates (keep existing records untouched)</option>
                </select>
              </div>

              <div className="space-y-2 pt-0.5">
                <label className="flex items-start gap-2 cursor-pointer text-slate-800">
                  <input
                    type="checkbox"
                    checked={historicalMode}
                    onChange={(e) => setHistoricalMode(e.target.checked)}
                    className="mt-0.5 cursor-pointer"
                  />
                  <span>
                    <span className="font-bold">Historical Import Mode (Recommended)</span>
                    <span className="block text-[11px] text-slate-500">
                      Keep imported Item Stock &amp; Party Balances as-is instead of re-deducting
                      old Vyapar sales from stock.
                    </span>
                  </span>
                </label>

                {hasStarterDemo && (
                  <label className="flex items-start gap-2 cursor-pointer text-slate-800">
                    <input
                      type="checkbox"
                      checked={clearStarterDemoData}
                      onChange={(e) => setClearStarterDemoData(e.target.checked)}
                      className="mt-0.5 cursor-pointer"
                    />
                    <span>
                      <span className="font-bold">Clear starter demo items &amp; parties</span>
                      <span className="block text-[11px] text-slate-500">
                        Removes the sample starter items (ALP260, VK3P2699, etc.) before importing
                        your real Vyapar catalog.
                      </span>
                    </span>
                  </label>
                )}
              </div>
            </div>

            {importError && (
              <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-lg px-3 py-2 text-xs font-semibold">
                {importError}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
              <div className="text-xs text-slate-600">
                Ready to import <b className="text-slate-900">{totalSelectedRecords}</b> record
                {totalSelectedRecords === 1 ? '' : 's'} into{' '}
                <b>{storageMode === 'SUPABASE' ? 'Supabase Cloud DB' : 'Local Database'}</b>.
              </div>
              <button
                type="button"
                disabled={importing || totalSelectedRecords === 0}
                onClick={() => void handleRunMigration()}
                className="px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
              >
                {importing ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />{' '}
                    {importProgress || 'Importing Vyapar Data...'}
                  </>
                ) : (
                  <>
                    <Upload className="w-4 h-4" /> Import {totalSelectedRecords} Records into VastraDesk POS
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
