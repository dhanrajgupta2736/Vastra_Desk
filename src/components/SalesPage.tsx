import React from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  Download,
  Eye,
  ImageDown,
  MessageCircle,
  Pencil,
  Printer,
  Search,
  Trash2,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import type { AppDataSnapshot, PaymentRecord, Sale } from '../types';
import { exportSalesToExcel } from '../lib/excel';
import { formatDateTimeShort, formatInr, toLocalDateInputValue } from '../lib/format';
import { printReceipt } from '../lib/printerBridge';
import { formatBillWhatsAppMessage, sendWhatsAppSmart } from '../lib/whatsappClient';
import {
  ensureInvoiceAssetsReady,
  renderInvoicePngDataUrl,
  renderInvoicePngDataUrlAsync,
} from '../lib/invoiceImage';
import { ReceiptPreviewCard } from './ReceiptPreviewCard';
import { ExchangeModal } from './ExchangeModal';
import {
  formatPaymentModeLabel,
  getReceiptCustomerDisplay,
  type ReceiptRenderContext,
} from '../lib/printLayouts';
import {
  buildReturnableLines,
  getExchangeRefInvoiceNo,
  isSaleAnExchange,
} from '../lib/exchange';

interface SalesPageProps {
  data: AppDataSnapshot;
  onCollectPayment: (payment: Omit<PaymentRecord, 'id'>) => Promise<void>;
  onSaveSale: (sale: Omit<Sale, 'id' | 'invoiceNo'>) => Promise<Sale>;
  onEditSale: (sale: Sale) => void;
  onDeleteSale: (saleId: string) => Promise<void>;
  onOpenVyaparImport?: () => void;
}

export const SalesPage: React.FC<SalesPageProps> = ({
  data,
  onCollectPayment,
  onSaveSale,
  onEditSale,
  onDeleteSale,
  onOpenVyaparImport,
}) => {
  const today = toLocalDateInputValue();
  const [datePreset, setDatePreset] = React.useState<'TODAY' | 'MONTH' | 'ALL' | 'CUSTOM'>('TODAY');
  const [fromDate, setFromDate] = React.useState(today);
  const [toDate, setToDate] = React.useState(today);
  const [search, setSearch] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<'ALL' | 'PAID' | 'UNPAID'>('ALL');
  const [selectedSale, setSelectedSale] = React.useState<Sale | null>(null);
  const [modalTab, setModalTab] = React.useState<'RECEIPT' | 'WHATSAPP' | 'DETAILS'>('RECEIPT');
  const [deleteTargetSale, setDeleteTargetSale] = React.useState<Sale | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const [collectSale, setCollectSale] = React.useState<Sale | null>(null);
  const [collectAmount, setCollectAmount] = React.useState('');
  const [collectMode, setCollectMode] = React.useState<'CASH' | 'PHONEPE' | 'BANK'>('CASH');
  const [exchangeModalOpen, setExchangeModalOpen] = React.useState(false);
  const [exchangeTargetSale, setExchangeTargetSale] = React.useState<Sale | null>(null);
  const [toast, setToast] = React.useState<string | null>(null);
  const [invoiceAssetsTick, setInvoiceAssetsTick] = React.useState(0);
  const [page, setPage] = React.useState(0);
  const PAGE_SIZE = 60;

  React.useEffect(() => {
    if (!selectedSale || modalTab !== 'WHATSAPP') return;
    let active = true;
    void ensureInvoiceAssetsReady().then(() => {
      if (active) setInvoiceAssetsTick((n) => n + 1);
    });
    return () => {
      active = false;
    };
  }, [selectedSale, modalTab]);

  const itemMrpByBarcode = React.useMemo(() => {
    const map: Record<string, number> = {};
    for (const item of data.items) {
      map[item.barcode.toUpperCase()] = item.mrp;
    }
    return map;
  }, [data.items]);

  const partyById = React.useMemo(() => {
    const map = new Map<string, (typeof data.parties)[number]>();
    for (const p of data.parties) {
      map.set(p.id, p);
    }
    return map;
  }, [data.parties]);

  function getReceiptContext(sale: Sale): ReceiptRenderContext {
    const party = sale.partyId ? partyById.get(sale.partyId) : undefined;
    return {
      customerAddress: party?.address,
      partyCurrentBalance: party ? party.currentBalance : sale.balanceDue,
      itemMrpByBarcode,
    };
  }

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.sales.filter((s) => {
      let matchDate = true;
      if (datePreset !== 'ALL') {
        const dStr = toLocalDateInputValue(new Date(s.saleDate));
        if (datePreset === 'TODAY') matchDate = dStr === today;
        else if (datePreset === 'MONTH') matchDate = dStr.slice(0, 7) === today.slice(0, 7);
        else if (datePreset === 'CUSTOM') matchDate = dStr >= fromDate && dStr <= toDate;
      }

      const matchQ =
        !q ||
        s.invoiceNo.toLowerCase().includes(q) ||
        s.customerName.toLowerCase().includes(q) ||
        s.customerMobile.includes(q);

      const matchStatus =
        statusFilter === 'ALL' ||
        (statusFilter === 'PAID' && s.balanceDue <= 0) ||
        (statusFilter === 'UNPAID' && s.balanceDue > 0);

      return matchDate && matchQ && matchStatus;
    });
  }, [data.sales, datePreset, today, fromDate, toDate, search, statusFilter]);

  React.useEffect(() => {
    setPage(0);
  }, [datePreset, fromDate, toDate, search, statusFilter]);

  const { totalAmount, totalBalance, totalReceived } = React.useMemo(() => {
    let amt = 0;
    let bal = 0;
    for (let i = 0; i < filtered.length; i += 1) {
      amt += filtered[i].netTotal;
      bal += filtered[i].balanceDue;
    }
    return {
      totalAmount: amt,
      totalBalance: bal,
      totalReceived: Math.max(0, amt - bal),
    };
  }, [filtered]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const visibleSales = React.useMemo(
    () => filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE),
    [filtered, safePage]
  );

  // Pre-index exchange children ONCE in O(S) instead of scanning data.sales per rendered row
  const exchangesByParentNo = React.useMemo(() => {
    const map = new Map<string, Sale[]>();
    for (let i = 0; i < data.sales.length; i += 1) {
      const s = data.sales[i];
      if (!isSaleAnExchange(s)) continue;
      const ref = getExchangeRefInvoiceNo(s);
      if (!ref) continue;
      const key = ref.trim().toUpperCase();
      const list = map.get(key);
      if (list) list.push(s);
      else map.set(key, [s]);
    }
    return map;
  }, [data.sales]);

  function notify(msg: string) {
    setToast(msg);
    setTimeout(() => setToast((c) => (c === msg ? null : c)), 3200);
  }

  async function shareOnWhatsApp(sale: Sale) {
    if (!sale.customerMobile) {
      notify('No customer mobile number on this bill');
      return;
    }
    const text = formatBillWhatsAppMessage(sale, data.settings);
    const res = await sendWhatsAppSmart(
      sale.customerMobile,
      text,
      data.settings,
      sale,
      getReceiptContext(sale)
    );
    if (res.notOnWhatsApp) {
      notify(`${sale.customerMobile} is not registered on WhatsApp (bill #${sale.invoiceNo} saved)`);
    } else if (res.ok) {
      notify(
        res.method === 'CLOUD_API'
          ? `Bill #${sale.invoiceNo} sent via Official WhatsApp API!`
          : res.method === 'DIRECT'
            ? `Bill #${sale.invoiceNo} (image + text) sent via WhatsApp Connect!`
            : `Opened WhatsApp Web for #${sale.invoiceNo}`
      );
    } else {
      notify(res.error || 'Could not send WhatsApp message');
    }
  }

  async function downloadInvoicePng(sale: Sale) {
    const dataUrl = await renderInvoicePngDataUrlAsync(sale, data.settings, getReceiptContext(sale));
    if (!dataUrl) {
      notify('Could not generate invoice image');
      return;
    }
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = `KST_Invoice_${sale.invoiceNo}.png`;
    link.click();
    notify(`Downloaded Invoice #${sale.invoiceNo} PNG`);
  }

  async function confirmDeleteSale() {
    if (!deleteTargetSale || deleting) return;
    setDeleting(true);
    try {
      const invNo = deleteTargetSale.invoiceNo;
      await onDeleteSale(deleteTargetSale.id);
      if (selectedSale?.id === deleteTargetSale.id) {
        setSelectedSale(null);
      }
      setDeleteTargetSale(null);
      notify(`Deleted Bill #${invNo} and restored stock & balances`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete bill');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-bold text-slate-900">Sale Invoices</h1>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setExchangeTargetSale(null);
              setExchangeModalOpen(true);
            }}
            className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs"
          >
            <ArrowLeftRight className="w-4 h-4" /> New Exchange
          </button>
          {onOpenVyaparImport && (
            <button
              type="button"
              onClick={onOpenVyaparImport}
              className="px-3.5 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-4 h-4" /> Import Vyapar
            </button>
          )}
          <button
            type="button"
            onClick={() => exportSalesToExcel(filtered)}
            className="px-3.5 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4" /> Export Excel
          </button>
        </div>
      </div>

      {toast && (
        <div className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400" /> {toast}
        </div>
      )}

      {/* Filter Bar */}
      <div className="bg-white rounded-lg border border-[#dde3ec] p-3 flex flex-wrap items-center gap-3">
        <select
          value={datePreset}
          onChange={(e) => setDatePreset(e.target.value as typeof datePreset)}
          className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold bg-white"
        >
          <option value="TODAY">Today</option>
          <option value="MONTH">This Month</option>
          <option value="ALL">All Time</option>
          <option value="CUSTOM">Custom Range</option>
        </select>

        {datePreset === 'CUSTOM' && (
          <div className="flex items-center gap-1.5 text-xs">
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="px-2 py-1 rounded border border-slate-300"
            />
            <span>to</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="px-2 py-1 rounded border border-slate-300"
            />
          </div>
        )}

        <div className="relative flex-1 min-w-[180px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search bill #, customer name or mobile..."
            className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-300 text-xs"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
          className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold bg-white"
        >
          <option value="ALL">All Status</option>
          <option value="PAID">Paid Only</option>
          <option value="UNPAID">Balance Due</option>
        </select>
      </div>

      {/* Summary Card */}
      <div className="bg-white rounded-lg border border-[#dde3ec] p-4 w-full sm:w-auto sm:inline-block sm:min-w-[300px] tabular-nums">
        <div className="text-xs font-medium text-slate-500">Total Sales Amount ({filtered.length} bills)</div>
        <div className="text-2xl font-extrabold text-slate-900 mt-0.5 tracking-tight">{formatInr(totalAmount)}</div>
        <div className="text-xs text-slate-600 mt-1 flex flex-wrap gap-4">
          <span>Received: <b className="text-emerald-700">{formatInr(totalReceived)}</b></span>
          <span>Balance: <b className="text-rose-600">{formatInr(totalBalance)}</b></span>
        </div>
      </div>

      {/* Mobile Sale Invoice Cards */}
      <div className="md:hidden bg-white rounded-lg border border-[#dde3ec] divide-y divide-slate-100 overflow-hidden">
        {visibleSales.length === 0 ? (
          <div className="py-10 px-4 text-center text-xs text-slate-400 space-y-2">
            <div>
              {datePreset === 'TODAY'
                ? 'No sale invoices recorded for today yet.'
                : 'No sale invoices match the selected filters.'}
            </div>
            {datePreset === 'TODAY' && (
              <button
                type="button"
                onClick={() => setDatePreset('ALL')}
                className="px-3 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"
              >
                Show All Time
              </button>
            )}
          </div>
        ) : (
          visibleSales.map((sale) => {
            const cust = getReceiptCustomerDisplay(sale);
            const isExch = isSaleAnExchange(sale);
            return (
              <div key={sale.id} className="p-3.5 space-y-2.5 tabular-nums">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono text-xs font-bold text-slate-900">
                        #{sale.invoiceNo}
                      </span>
                      <span className="text-slate-300" aria-hidden="true">·</span>
                      <span className="text-xs font-semibold text-slate-800 truncate">
                        {cust.primaryLabel}
                      </span>
                      {isExch && (
                        <span className="text-[10px] font-bold text-amber-800">EXCHANGE</span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {formatDateTimeShort(sale.saleDate)} · {formatPaymentModeLabel(sale)}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-extrabold text-slate-900">
                      {formatInr(sale.netTotal)}
                    </div>
                    <div
                      className={`text-[11px] font-bold ${
                        sale.balanceDue <= 0 ? 'text-emerald-700' : 'text-rose-600'
                      }`}
                    >
                      {sale.balanceDue <= 0 ? 'Paid' : `Due ${formatInr(sale.balanceDue)}`}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-4 gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSale(sale);
                      setModalTab('RECEIPT');
                    }}
                    className="min-h-[38px] rounded-md border border-slate-200 bg-slate-50 text-slate-700 text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" /> View
                  </button>
                  <button
                    type="button"
                    onClick={() => void shareOnWhatsApp(sale)}
                    className="min-h-[38px] rounded-md border border-emerald-200 bg-emerald-50 text-emerald-700 text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <MessageCircle className="w-3.5 h-3.5" /> WA
                  </button>
                  <button
                    type="button"
                    onClick={() => onEditSale(sale)}
                    className="min-h-[38px] rounded-md border border-sky-200 bg-sky-50 text-sky-700 text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTargetSale(sale)}
                    className="min-h-[38px] rounded-md border border-rose-200 bg-rose-50 text-rose-700 text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Del
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Desktop Transactions Table */}
      <div className="hidden md:block bg-white rounded-lg border border-[#dde3ec] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left tabular-nums">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3">Date & Time</th>
                <th className="py-2.5 px-3">Invoice No</th>
                <th className="py-2.5 px-3">Party Name / Mobile</th>
                <th className="py-2.5 px-3">Payment Type</th>
                <th className="py-2.5 px-3 text-right">Amount</th>
                <th className="py-2.5 px-3 text-right">Balance</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleSales.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-400 space-y-2">
                    <div>
                      {datePreset === 'TODAY'
                        ? 'No sale invoices recorded for today yet.'
                        : 'No sale invoices match the selected filters.'}
                    </div>
                    {datePreset === 'TODAY' && (
                      <button
                        type="button"
                        onClick={() => setDatePreset('ALL')}
                        className="px-3 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold cursor-pointer"
                      >
                        Show All Time
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                visibleSales.map((sale) => {
                  const isExch = isSaleAnExchange(sale);
                  const refInvoiceNo = isExch ? getExchangeRefInvoiceNo(sale) : null;
                  const childExchanges = !isExch
                    ? (exchangesByParentNo.get(sale.invoiceNo.trim().toUpperCase()) ?? [])
                    : [];
                  const returnableLines =
                    !isExch && childExchanges.length > 0
                      ? buildReturnableLines(sale, childExchanges)
                      : !isExch
                        ? buildReturnableLines(sale, [])
                        : [];
                  const totalReturnableLeft = returnableLines.reduce(
                    (sum, l) => sum + l.maxReturnableQty,
                    0
                  );
                  const totalAlreadyExchanged = returnableLines.reduce(
                    (sum, l) => sum + Math.max(0, l.sourceLine.qty - l.maxReturnableQty),
                    0
                  );
                  const canExchange = !isExch && totalReturnableLeft > 0;

                  return (
                    <tr key={sale.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 text-slate-600">{formatDateTimeShort(sale.saleDate)}</td>
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-slate-900">#{sale.invoiceNo}</span>
                          {isExch && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                              EXCHANGE{refInvoiceNo ? ` · Ref #${refInvoiceNo}` : ''}
                            </span>
                          )}
                          {!isExch && totalAlreadyExchanged > 0 && totalReturnableLeft === 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-bold">
                              Exchanged
                            </span>
                          )}
                          {!isExch && totalAlreadyExchanged > 0 && totalReturnableLeft > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                              Part Exch.
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        {(() => {
                          const cust = getReceiptCustomerDisplay(sale);
                          return (
                            <>
                              <span className="font-semibold text-slate-800">{cust.primaryLabel}</span>
                              {cust.phoneLine && (
                                <span className="text-slate-500 ml-1">({cust.phoneLine})</span>
                              )}
                            </>
                          );
                        })()}
                        {sale.pricingMode === 'WHOLESALE' && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                            WS
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">{formatPaymentModeLabel(sale)}</td>
                      <td className="py-2.5 px-3 text-right font-bold text-slate-900">
                        {formatInr(sale.netTotal)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-semibold text-rose-600">
                        {formatInr(sale.balanceDue)}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {sale.balanceDue <= 0 ? (
                          <span className="font-bold text-emerald-700">Paid</span>
                        ) : (
                          <span className="font-bold text-amber-700">Due</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          {canExchange && (
                            <button
                              type="button"
                              onClick={() => {
                                setExchangeTargetSale(sale);
                                setExchangeModalOpen(true);
                              }}
                              title="Exchange garments from this bill"
                              aria-label={`Exchange Invoice #${sale.invoiceNo}`}
                              className="p-1.5 rounded bg-amber-50 hover:bg-amber-100 text-amber-800 cursor-pointer"
                            >
                              <ArrowLeftRight className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {sale.balanceDue > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setCollectSale(sale);
                                setCollectAmount(String(sale.balanceDue));
                              }}
                              title="Collect Balance Payment"
                              className="p-1.5 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-700 cursor-pointer"
                            >
                              <Wallet className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSale(sale);
                              setModalTab('RECEIPT');
                            }}
                            title="View Thermal Receipt & Details"
                            aria-label={`View Invoice #${sale.invoiceNo}`}
                            className="p-1.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              const res = await printReceipt(
                                sale,
                                data.settings,
                                true,
                                getReceiptContext(sale)
                              );
                              notify(
                                res.success
                                  ? `Reprinted Bill #${sale.invoiceNo}`
                                  : `Print issue: ${res.failureReason || 'Check printer'}`
                              );
                            }}
                            title="Reprint Receipt"
                            aria-label={`Reprint Invoice #${sale.invoiceNo}`}
                            className="p-1.5 rounded bg-sky-50 hover:bg-sky-100 text-sky-700 cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void shareOnWhatsApp(sale)}
                            title="Send Bill on WhatsApp"
                            aria-label={`Send Invoice #${sale.invoiceNo} on WhatsApp`}
                            className="p-1.5 rounded bg-emerald-50 hover:bg-emerald-100 text-emerald-700 cursor-pointer"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onEditSale(sale)}
                            title="Edit Bill"
                            aria-label={`Edit Invoice #${sale.invoiceNo}`}
                            className="p-1.5 rounded bg-blue-50 hover:bg-blue-100 text-blue-700 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTargetSale(sale)}
                            title="Delete Bill"
                            aria-label={`Delete Invoice #${sale.invoiceNo}`}
                            className="p-1.5 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {filtered.length > PAGE_SIZE && (
        <div className="bg-white rounded-lg border border-[#dde3ec] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="text-slate-600 tabular-nums">
            Showing <b>{safePage * PAGE_SIZE + 1}</b>–
            <b>{Math.min((safePage + 1) * PAGE_SIZE, filtered.length)}</b> of{' '}
            <b>{filtered.length.toLocaleString()}</b> invoices
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="px-3 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 font-semibold cursor-pointer"
            >
              Prev
            </button>
            <span className="px-2 font-semibold text-slate-700 tabular-nums">
              Page {safePage + 1} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages - 1}
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              className="px-3 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 font-semibold cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* View Invoice Details, Thermal Receipt & WhatsApp Preview Modal */}
      {selectedSale && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-2xl p-5 space-y-3 max-h-[92vh] overflow-y-auto">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Invoice #{selectedSale.invoiceNo}
                </h3>
                <p className="text-xs text-slate-500">
                  {formatDateTimeShort(selectedSale.saleDate)} •{' '}
                  {getReceiptCustomerDisplay(selectedSale).primaryLabel} •{' '}
                  {formatPaymentModeLabel(selectedSale)}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const target = selectedSale;
                    setSelectedSale(null);
                    onEditSale(target);
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" /> Edit
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteTargetSale(selectedSale)}
                  className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await printReceipt(
                      selectedSale,
                      data.settings,
                      true,
                      getReceiptContext(selectedSale)
                    );
                    notify(
                      res.success
                        ? `Sent Bill #${selectedSale.invoiceNo} to printer`
                        : `Print issue: ${res.failureReason || 'Check printer'}`
                    );
                  }}
                  className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" /> Print Receipt
                </button>
                <button
                  type="button"
                  aria-label="Close invoice preview"
                  onClick={() => setSelectedSale(null)}
                  className="text-slate-400 hover:text-slate-700 cursor-pointer ml-1"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden text-xs font-bold">
              <button
                type="button"
                onClick={() => setModalTab('RECEIPT')}
                className={`px-3 py-1.5 cursor-pointer ${
                  modalTab === 'RECEIPT'
                    ? 'bg-slate-900 text-white'
                    : 'bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                Thermal Receipt Preview
              </button>
              <button
                type="button"
                onClick={() => setModalTab('WHATSAPP')}
                className={`px-3 py-1.5 cursor-pointer border-l border-slate-300 ${
                  modalTab === 'WHATSAPP'
                    ? 'bg-emerald-700 text-white'
                    : 'bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                WhatsApp Message &amp; Image
              </button>
              <button
                type="button"
                onClick={() => setModalTab('DETAILS')}
                className={`px-3 py-1.5 cursor-pointer border-l border-slate-300 ${
                  modalTab === 'DETAILS'
                    ? 'bg-slate-900 text-white'
                    : 'bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                Line Details
              </button>
            </div>

            {modalTab === 'RECEIPT' ? (
              <div className="bg-slate-100 rounded-lg p-4 flex justify-center">
                <ReceiptPreviewCard
                  sale={selectedSale}
                  settings={data.settings}
                  context={getReceiptContext(selectedSale)}
                />
              </div>
            ) : modalTab === 'WHATSAPP' ? (
              <div className="bg-[#efeae2] rounded-lg p-4 space-y-3">
                <div className="bg-white rounded-lg shadow-xs border border-slate-200 p-3 max-w-md mx-auto space-y-2.5">
                  {(() => {
                    void invoiceAssetsTick;
                    const imgUri = renderInvoicePngDataUrl(
                      selectedSale,
                      data.settings,
                      getReceiptContext(selectedSale)
                    );
                    return imgUri ? (
                      <img
                        src={imgUri}
                        alt={`Invoice #${selectedSale.invoiceNo} WhatsApp Bill`}
                        className="w-full rounded border border-slate-200"
                      />
                    ) : null;
                  })()}
                  <pre className="whitespace-pre-wrap font-sans text-xs text-slate-800 leading-relaxed">
                    {formatBillWhatsAppMessage(selectedSale, data.settings)}
                  </pre>
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void shareOnWhatsApp(selectedSale)}
                    className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <MessageCircle className="w-3.5 h-3.5" /> Send on WhatsApp
                  </button>
                  <button
                    type="button"
                    onClick={() => void downloadInvoicePng(selectedSale)}
                    className="px-3.5 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <ImageDown className="w-3.5 h-3.5" /> Download Bill Image
                  </button>
                </div>
              </div>
            ) : (
              <>
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="py-1.5 px-2">Item</th>
                      <th className="py-1.5 px-2 text-center">Qty</th>
                      <th className="py-1.5 px-2 text-right">Rate</th>
                      <th className="py-1.5 px-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {selectedSale.items.map((l, idx) => {
                      const isRet = Boolean(l.isReturnLine || l.qty < 0);
                      return (
                        <tr key={idx} className={isRet ? 'bg-amber-50/50' : ''}>
                          <td className="py-1.5 px-2">
                            <b>{l.itemName}</b>{' '}
                            <span className="text-slate-500">({l.barcode} · {l.sizeRange})</span>
                            {isRet && (
                              <span className="ml-1.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                                RETURNED (+Stock)
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 px-2 text-center">{l.qty} {l.unit}</td>
                          <td className="py-1.5 px-2 text-right">{formatInr(l.unitPrice)}</td>
                          <td className={`py-1.5 px-2 text-right font-bold ${isRet ? 'text-amber-800' : ''}`}>
                            {formatInr(l.lineTotal)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                <div className="border-t border-slate-200 pt-2 text-xs space-y-1">
                  <div className="flex justify-between"><span>Net Total</span><b>{formatInr(selectedSale.netTotal)}</b></div>
                  <div className="flex justify-between"><span>Received ({selectedSale.paymentMode})</span><span>{formatInr(selectedSale.amountReceived)}</span></div>
                  {selectedSale.balanceDue > 0 && (
                    <div className="flex justify-between text-rose-600 font-bold"><span>Balance Due</span><span>{formatInr(selectedSale.balanceDue)}</span></div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Collect Payment-In Modal */}
      {collectSale && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const amt = Number(collectAmount) || 0;
              if (amt <= 0) return;
              const acct = data.cashAccounts.find((a) =>
                collectMode === 'PHONEPE'
                  ? a.accountType === 'UPI'
                  : collectMode === 'BANK'
                    ? a.accountType === 'BANK'
                    : a.accountType === 'CASH'
              );
              await onCollectPayment({
                paymentType: 'PAYMENT_IN',
                paymentDate: new Date().toISOString(),
                partyId: collectSale.partyId,
                partyName: collectSale.customerName,
                cashAccountId: acct?.id,
                saleId: collectSale.id,
                amount: amt,
                mode: collectMode,
                notes: `Against Bill #${collectSale.invoiceNo}`,
              });
              notify(`Collected ${formatInr(amt)} for Bill #${collectSale.invoiceNo}`);
              setCollectSale(null);
            }}
            className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-sm p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                Collect Payment — #{collectSale.invoiceNo}
              </h3>
              <button
                type="button"
                onClick={() => setCollectSale(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-slate-600">
              Party: <b>{collectSale.customerName}</b> • Pending: <b>{formatInr(collectSale.balanceDue)}</b>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Amount Received (₹)</label>
              <input
                autoFocus
                type="number"
                min="1"
                step="any"
                value={collectAmount}
                onChange={(e) => setCollectAmount(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-bold"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Mode</label>
              <select
                value={collectMode}
                onChange={(e) => setCollectMode(e.target.value as typeof collectMode)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
              >
                <option value="CASH">Cash</option>
                <option value="PHONEPE">PhonePe / UPI</option>
                <option value="BANK">Bank Transfer</option>
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCollectSale(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer"
              >
                Save Payment
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Bill Confirmation Modal */}
      {deleteTargetSale && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-bill-title"
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-sm p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-full bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 id="delete-bill-title" className="text-sm font-bold text-slate-900">
                  Delete Bill #{deleteTargetSale.invoiceNo}?
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Customer: <b>{getReceiptCustomerDisplay(deleteTargetSale).primaryLabel}</b> • Amount:{' '}
                  <b>{formatInr(deleteTargetSale.netTotal)}</b>
                </p>
                <p className="text-xs text-slate-500 leading-relaxed">
                  This permanently removes the invoice and automatically restores item stock, cash/UPI balances, and party balance.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTargetSale(null)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void confirmDeleteSale()}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                {deleting ? 'Deleting...' : 'Delete Bill'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Garment Exchange Modal */}
      {exchangeModalOpen && (
        <ExchangeModal
          data={data}
          initialSale={exchangeTargetSale}
          onClose={() => {
            setExchangeModalOpen(false);
            setExchangeTargetSale(null);
          }}
          onSaveExchange={onSaveSale}
          onComplete={(saved, printed, waNote) => {
            setExchangeModalOpen(false);
            setExchangeTargetSale(null);
            notify(
              `Saved Exchange #${saved.invoiceNo} (Net ${formatInr(saved.netTotal)})${printed ? ' · Printed' : ''}${waNote ? ` · ${waNote}` : ''}`
            );
          }}
        />
      )}
    </div>
  );
};
