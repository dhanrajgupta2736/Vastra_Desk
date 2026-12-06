import React from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  Printer,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AppDataSnapshot,
  Item,
  PaymentMode,
  PricingMode,
  Sale,
} from '../types';
import { computeLineTotals, resolvePriceForMode, round2 } from '../lib/calculations';
import {
  buildExchangeSaleInput,
  buildReturnableLines,
  computeExchangeSummary,
  EXCHANGE_POLICY_WINDOW_HOURS,
  getHoursSinceSale,
  isSaleAnExchange,
  isWithinExchangeWindow,
  type ExchangeNewLine,
  type ExchangeReturnSelection,
} from '../lib/exchange';
import { formatDateTimeShort, formatInr } from '../lib/format';
import { printReceipt } from '../lib/printerBridge';
import { formatBillWhatsAppMessage, sendWhatsAppSmart } from '../lib/whatsappClient';

interface ExchangeModalProps {
  data: AppDataSnapshot;
  initialSale?: Sale | null;
  onClose: () => void;
  onSaveExchange: (saleInput: Omit<Sale, 'id' | 'invoiceNo'>) => Promise<Sale>;
  onComplete?: (saved: Sale, printed: boolean, waNote?: string) => void;
}

export const ExchangeModal: React.FC<ExchangeModalProps> = ({
  data,
  initialSale = null,
  onClose,
  onSaveExchange,
  onComplete,
}) => {
  const [selectedSale, setSelectedSale] = React.useState<Sale | null>(initialSale);
  const [billSearch, setBillSearch] = React.useState('');

  const [returnSelections, setReturnSelections] = React.useState<ExchangeReturnSelection[]>([]);
  const [newLines, setNewLines] = React.useState<ExchangeNewLine[]>([]);
  const [pricingMode, setPricingMode] = React.useState<PricingMode>(
    initialSale?.pricingMode ?? 'RETAIL'
  );
  const [scanInput, setScanInput] = React.useState('');
  const [showDropdown, setShowDropdown] = React.useState(false);
  const [dropdownIdx, setDropdownIdx] = React.useState(0);
  const [paymentMode, setPaymentMode] = React.useState<PaymentMode>('CASH');
  const [amountReceived, setAmountReceived] = React.useState(0);
  const [receivedTouched, setReceivedTouched] = React.useState(false);
  const [remarks, setRemarks] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const scanRef = React.useRef<HTMLInputElement>(null);

  // Initialize returnable lines whenever selectedSale changes
  React.useEffect(() => {
    if (!selectedSale) {
      setReturnSelections([]);
      return;
    }
    const list = buildReturnableLines(selectedSale, data.sales);
    // Auto-select single returnable piece for super fast 1-item exchanges
    const singleEligible = list.filter((l) => l.maxReturnableQty > 0);
    if (singleEligible.length === 1 && singleEligible[0].maxReturnableQty === 1) {
      singleEligible[0].returnQty = 1;
    }
    setReturnSelections(list);
    setPricingMode(selectedSale.pricingMode);
    setNewLines([]);
    setReceivedTouched(false);
    setErrorMsg(null);
  }, [selectedSale, data.sales]);

  const summary = React.useMemo(
    () =>
      computeExchangeSummary({
        returnSelections,
        newLines,
        paymentMode,
        amountReceived,
      }),
    [returnSelections, newLines, paymentMode, amountReceived]
  );

  // Auto-sync Amount Received with Net Payable unless cashier manually edited it
  React.useEffect(() => {
    if (!receivedTouched) {
      setAmountReceived(paymentMode === 'CREDIT' ? 0 : summary.netPayable);
    }
  }, [summary.netPayable, paymentMode, receivedTouched]);

  const eligibleBills = React.useMemo(() => {
    const q = billSearch.trim().toLowerCase();
    return data.sales
      .filter((s) => s.docType === 'SALE' && !isSaleAnExchange(s))
      .filter((s) => {
        if (!q) return true;
        return (
          s.invoiceNo.toLowerCase().includes(q) ||
          s.customerName.toLowerCase().includes(q) ||
          s.customerMobile.includes(q)
        );
      })
      .slice(0, 15);
  }, [data.sales, billSearch]);

  const matchingItems = React.useMemo(() => {
    const q = scanInput.trim().toLowerCase();
    const active = data.items.filter((i) => i.isActive);
    if (!q) return active.slice(0, 10);
    return active
      .filter(
        (i) =>
          i.barcode.toLowerCase().includes(q) ||
          i.name.toLowerCase().includes(q) ||
          i.sizeRange.toLowerCase().includes(q) ||
          i.category.toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [data.items, scanInput]);

  function addReplacementItem(item: Item) {
    setNewLines((prev) => {
      const existing = prev.find((l) => l.itemId === item.id);
      if (existing) {
        return prev.map((l) => (l.uid === existing.uid ? { ...l, qty: round2(l.qty + 1) } : l));
      }
      const resolved = resolvePriceForMode(item, pricingMode);
      return [
        ...prev,
        {
          uid: `ex-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          itemId: item.id,
          barcode: item.barcode,
          itemName: item.name,
          sizeRange: item.sizeRange,
          qty: 1,
          unit: item.unit,
          unitPrice: resolved.unitPrice,
          mrp: item.mrp,
          discountValue: resolved.discountValue,
          discountType: resolved.discountType,
          purchasePrice: item.purchasePrice,
        },
      ];
    });
    setScanInput('');
    setShowDropdown(false);
    setDropdownIdx(0);
    setErrorMsg(null);
    scanRef.current?.focus();
  }

  function handleScanSubmit(e: React.FormEvent) {
    e.preventDefault();
    const q = scanInput.trim();
    if (!q) return;
    const exact = data.items.find(
      (i) => i.isActive && i.barcode.toUpperCase() === q.toUpperCase()
    );
    if (exact) {
      addReplacementItem(exact);
      return;
    }
    if (matchingItems.length > 0) {
      addReplacementItem(matchingItems[Math.min(dropdownIdx, matchingItems.length - 1)]);
    }
  }

  function setReturnQty(lineIndex: number, nextQty: number) {
    setReturnSelections((prev) =>
      prev.map((sel) =>
        sel.lineIndex === lineIndex
          ? {
              ...sel,
              returnQty: round2(Math.max(0, Math.min(sel.maxReturnableQty, nextQty))),
            }
          : sel
      )
    );
    setErrorMsg(null);
  }

  async function handleSave(andPrint: boolean) {
    if (!selectedSale) return;
    if (summary.returnedQty <= 0) {
      setErrorMsg('Select at least 1 returned garment from the original bill.');
      return;
    }
    if (summary.newQty <= 0) {
      setErrorMsg('Scan or add at least 1 new replacement garment.');
      return;
    }
    if (saving) return;

    setSaving(true);
    setErrorMsg(null);
    try {
      const payload = buildExchangeSaleInput({
        originalSale: selectedSale,
        pricingMode,
        summary,
        paymentMode,
        remarks,
      });
      const saved = await onSaveExchange(payload);
      const party = saved.partyId
        ? data.parties.find((p) => p.id === saved.partyId)
        : undefined;
      const neededBarcodes = new Set(saved.items.map((l) => l.barcode.toUpperCase()));
      const itemMrpByBarcode: Record<string, number> = {};
      for (
        let i = 0;
        i < data.items.length && Object.keys(itemMrpByBarcode).length < neededBarcodes.size;
        i += 1
      ) {
        const it = data.items[i];
        const code = it.barcode.toUpperCase();
        if (neededBarcodes.has(code)) {
          itemMrpByBarcode[code] = it.mrp;
        }
      }
      const receiptCtx = {
        customerAddress: party?.address,
        partyCurrentBalance: party
          ? round2(party.currentBalance + saved.balanceDue)
          : saved.balanceDue,
        itemMrpByBarcode,
      };
      const settingsSnapshot = data.settings;
      const shouldAutoSendWa =
        settingsSnapshot.whatsappAutoSend && saved.customerMobile.replace(/\D/g, '').length >= 10;

      if (andPrint) {
        void printReceipt(saved, settingsSnapshot, true, receiptCtx);
      }
      if (shouldAutoSendWa) {
        const waMsg = formatBillWhatsAppMessage(saved, settingsSnapshot);
        void sendWhatsAppSmart(
          saved.customerMobile,
          waMsg,
          settingsSnapshot,
          saved,
          receiptCtx,
          { allowWaMeFallback: false }
        );
      }

      onComplete?.(saved, andPrint, undefined);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save exchange bill');
    } finally {
      setSaving(false);
    }
  }

  const hoursAgo = selectedSale ? Math.round(getHoursSinceSale(selectedSale.saleDate)) : 0;
  const within48h = selectedSale
    ? isWithinExchangeWindow(selectedSale.saleDate, EXCHANGE_POLICY_WINDOW_HOURS)
    : true;
  const totalReturnableLeft = returnSelections.reduce((s, r) => s + r.maxReturnableQty, 0);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Garment Exchange Bill"
    >
      <div className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[93vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50/80 shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center">
              <ArrowLeftRight className="w-4 h-4" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                {selectedSale
                  ? `Exchange Bill — Ref #${selectedSale.invoiceNo}`
                  : 'Create Garment Exchange Bill'}
              </h2>
              <p className="text-[11px] text-slate-500">
                Returned piece adds +1 to stock · Replacement piece deducts -1 · Only difference recorded today
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close exchange modal"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {errorMsg && (
            <div className="px-3.5 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" /> {errorMsg}
            </div>
          )}

          {!selectedSale ? (
            /* Step 0: Pick Original Bill */
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="exchange-bill-search"
                  className="block text-xs font-bold text-slate-700 mb-1"
                >
                  Find Original Bill (# No Bill, No Exchange)
                </label>
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="exchange-bill-search"
                    autoFocus
                    type="text"
                    value={billSearch}
                    onChange={(e) => setBillSearch(e.target.value)}
                    placeholder="Enter original invoice # (e.g. 9971), customer name or mobile..."
                    className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-300 text-xs font-medium"
                  />
                </div>
              </div>

              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-xs text-left tabular-nums">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3">Bill #</th>
                      <th className="py-2 px-3">Date & Time</th>
                      <th className="py-2 px-3">Customer</th>
                      <th className="py-2 px-3 text-right">Amount</th>
                      <th className="py-2 px-3 text-right">Select</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {eligibleBills.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-10 text-center text-slate-400">
                          No original sale invoices found.
                        </td>
                      </tr>
                    ) : (
                      eligibleBills.map((sale) => {
                        const remQty = buildReturnableLines(sale, data.sales).reduce(
                          (s, r) => s + r.maxReturnableQty,
                          0
                        );
                        return (
                          <tr key={sale.id} className="hover:bg-slate-50">
                            <td className="py-2 px-3 font-bold text-slate-900">#{sale.invoiceNo}</td>
                            <td className="py-2 px-3 text-slate-600">
                              {formatDateTimeShort(sale.saleDate)}
                            </td>
                            <td className="py-2 px-3 font-medium text-slate-800">
                              {sale.customerName}
                              {sale.customerMobile && (
                                <span className="text-slate-500 ml-1">({sale.customerMobile})</span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-right font-bold">
                              {formatInr(sale.netTotal)}
                            </td>
                            <td className="py-2 px-3 text-right">
                              {remQty > 0 ? (
                                <button
                                  type="button"
                                  aria-label={`Select Bill #${sale.invoiceNo}`}
                                  onClick={() => setSelectedSale(sale)}
                                  className="px-3 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white font-bold cursor-pointer"
                                >
                                  Select
                                </button>
                              ) : (
                                <span className="text-[11px] font-semibold text-slate-400">
                                  Fully Exchanged
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            /* Steps 1 & 2: Original Return Selection + Replacement Scanner */
            <div className="space-y-4">
              {/* Original Bill Info Strip */}
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span>
                    Original Bill: <b className="text-slate-900">#{selectedSale.invoiceNo}</b>
                  </span>
                  <span>
                    Date: <b>{formatDateTimeShort(selectedSale.saleDate)}</b>
                  </span>
                  <span>
                    Customer: <b>{selectedSale.customerName}</b>
                    {selectedSale.customerMobile ? ` (${selectedSale.customerMobile})` : ''}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  {within48h ? (
                    <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold text-[11px] flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" /> Within 48h ({hoursAgo}h ago)
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-bold text-[11px] flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3" /> Past 48h ({Math.floor(hoursAgo / 24)}d ago · Override Allowed)
                    </span>
                  )}
                  {!initialSale && (
                    <button
                      type="button"
                      onClick={() => setSelectedSale(null)}
                      className="text-sky-600 hover:underline font-semibold cursor-pointer"
                    >
                      Change Bill
                    </button>
                  )}
                </div>
              </div>

              {totalReturnableLeft === 0 ? (
                <div className="p-6 text-center rounded-lg border border-amber-200 bg-amber-50 text-amber-900 text-xs font-semibold">
                  All items on Bill #{selectedSale.invoiceNo} have already been exchanged.
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {/* STEP 1: Returned Garments */}
                  <div className="border border-slate-200 rounded-lg overflow-hidden flex flex-col">
                    <div className="px-3.5 py-2.5 bg-emerald-50/70 border-b border-slate-200 flex items-center justify-between">
                      <div>
                        <div className="text-xs font-bold text-slate-900">
                          1. Returning Garment (Stock +1)
                        </div>
                        <div className="text-[11px] text-slate-600">
                          Tick item(s) customer is returning from Bill #{selectedSale.invoiceNo}
                        </div>
                      </div>
                      <span className="text-xs font-bold text-emerald-800 tabular-nums">
                        Credit: {formatInr(summary.returnedCredit)}
                      </span>
                    </div>

                    <div className="divide-y divide-slate-100 flex-1">
                      {returnSelections.map((sel) => {
                        const checked = sel.returnQty > 0;
                        const disabled = sel.maxReturnableQty <= 0;
                        return (
                          <div
                            key={sel.lineIndex}
                            className={`p-3 flex items-center justify-between gap-2 text-xs ${
                              checked ? 'bg-emerald-50/40' : ''
                            }`}
                          >
                            <label className="flex items-start gap-2.5 cursor-pointer flex-1 min-w-0">
                              <input
                                type="checkbox"
                                disabled={disabled}
                                checked={checked}
                                onChange={(e) =>
                                  setReturnQty(sel.lineIndex, e.target.checked ? 1 : 0)
                                }
                                className="mt-0.5 accent-emerald-600"
                              />
                              <div className="min-w-0">
                                <div className="font-bold text-slate-900 truncate">
                                  {sel.sourceLine.itemName}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {sel.sourceLine.barcode} · {sel.sourceLine.sizeRange} · Paid{' '}
                                  <b>{formatInr(sel.effectiveUnitRefund)}</b>/pc
                                </div>
                              </div>
                            </label>

                            {disabled ? (
                              <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-500 text-[10px] font-bold shrink-0">
                                Exchanged
                              </span>
                            ) : (
                              <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
                                <span className="text-[10px] text-slate-500">
                                  Max {sel.maxReturnableQty}
                                </span>
                                <input
                                  type="number"
                                  min={0}
                                  max={sel.maxReturnableQty}
                                  step={1}
                                  aria-label={`Return quantity for ${sel.sourceLine.itemName}`}
                                  value={sel.returnQty}
                                  onChange={(e) =>
                                    setReturnQty(sel.lineIndex, Number(e.target.value) || 0)
                                  }
                                  className="w-14 text-center py-1 rounded border border-slate-300 font-bold bg-white"
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* STEP 2: New Replacement Garments */}
                  <div className="border border-slate-200 rounded-lg overflow-hidden flex flex-col">
                    <div className="px-3.5 py-2.5 bg-sky-50/70 border-b border-slate-200 flex items-center justify-between">
                      <div>
                        <div className="text-xs font-bold text-slate-900">
                          2. New Replacement Item (Stock -1)
                        </div>
                        <div className="text-[11px] text-slate-600">
                          Scan barcode or search garment customer is taking
                        </div>
                      </div>
                      <span className="text-xs font-bold text-sky-900 tabular-nums">
                        New: {formatInr(summary.newItemsNet)}
                      </span>
                    </div>

                    <div className="p-2.5 border-b border-slate-200 relative">
                      <form onSubmit={handleScanSubmit} className="relative">
                        <input
                          ref={scanRef}
                          type="text"
                          value={scanInput}
                          onFocus={() => setShowDropdown(true)}
                          onBlur={() => setTimeout(() => setShowDropdown(false), 180)}
                          onKeyDown={(e) => {
                            if (!showDropdown || matchingItems.length === 0) return;
                            if (e.key === 'ArrowDown') {
                              e.preventDefault();
                              setDropdownIdx((i) => Math.min(matchingItems.length - 1, i + 1));
                            } else if (e.key === 'ArrowUp') {
                              e.preventDefault();
                              setDropdownIdx((i) => Math.max(0, i - 1));
                            }
                          }}
                          onChange={(e) => {
                            setScanInput(e.target.value);
                            setDropdownIdx(0);
                            setShowDropdown(true);
                          }}
                          placeholder="Scan barcode or search new item (e.g. KUR3438)..."
                          className="w-full pl-3 pr-8 py-1.5 rounded border border-sky-400 text-xs focus:outline-none focus:ring-1 focus:ring-sky-500"
                        />
                        <button
                          type="submit"
                          aria-label="Add replacement item"
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-sky-600 cursor-pointer"
                        >
                          <Search className="w-3.5 h-3.5" />
                        </button>
                      </form>

                      {showDropdown && matchingItems.length > 0 && (
                        <div className="absolute left-2.5 right-2.5 top-[44px] z-30 bg-white border border-slate-300 rounded shadow-lg max-h-52 overflow-y-auto divide-y divide-slate-100">
                          {matchingItems.map((item, idx) => {
                            const rate = resolvePriceForMode(item, pricingMode);
                            return (
                              <button
                                key={item.id}
                                type="button"
                                onMouseEnter={() => setDropdownIdx(idx)}
                                onMouseDown={(ev) => {
                                  ev.preventDefault();
                                  addReplacementItem(item);
                                }}
                                className={`w-full px-3 py-2 text-left flex items-center justify-between text-xs cursor-pointer ${
                                  idx === dropdownIdx ? 'bg-sky-50' : 'hover:bg-slate-50'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="font-bold text-slate-900 truncate">
                                    {item.name}{' '}
                                    <span className="text-slate-500 font-normal">
                                      [{item.sizeRange}]
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-slate-500">
                                    {item.barcode} · Stock: <b>{item.currentStock}</b>
                                  </div>
                                </div>
                                <div className="font-bold text-slate-900 tabular-nums shrink-0 ml-2">
                                  {formatInr(rate.unitPrice)}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    <div className="divide-y divide-slate-100 flex-1 max-h-56 overflow-y-auto">
                      {newLines.length === 0 ? (
                        <div className="py-8 text-center text-xs text-slate-400">
                          Scan or pick the replacement garment above.
                        </div>
                      ) : (
                        newLines.map((line) => {
                          const totals = computeLineTotals(line);
                          return (
                            <div
                              key={line.uid}
                              className="p-2.5 flex items-center justify-between gap-2 text-xs tabular-nums"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="font-bold text-slate-900 truncate">
                                  {line.itemName}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {line.barcode} · {line.sizeRange}
                                  {totals.discountAmount > 0 && (
                                    <span className="text-emerald-700 ml-1">
                                      (Disc -{formatInr(totals.discountAmount)})
                                    </span>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <input
                                  type="number"
                                  min={1}
                                  step={1}
                                  aria-label={`Replacement qty for ${line.itemName}`}
                                  value={line.qty}
                                  onChange={(e) => {
                                    const q = Math.max(1, Number(e.target.value) || 1);
                                    setNewLines((prev) =>
                                      prev.map((l) => (l.uid === line.uid ? { ...l, qty: q } : l))
                                    );
                                  }}
                                  className="w-12 text-center py-1 rounded border border-slate-300 font-bold"
                                />
                                <input
                                  type="number"
                                  min={0}
                                  step={1}
                                  aria-label={`Replacement price for ${line.itemName}`}
                                  value={line.unitPrice}
                                  onChange={(e) => {
                                    const p = Math.max(0, Number(e.target.value) || 0);
                                    setNewLines((prev) =>
                                      prev.map((l) =>
                                        l.uid === line.uid ? { ...l, unitPrice: p } : l
                                      )
                                    );
                                  }}
                                  className="w-16 text-right py-1 px-1.5 rounded border border-slate-300 font-semibold"
                                />
                                <span className="w-16 text-right font-bold text-slate-900">
                                  {formatInr(totals.lineTotal)}
                                </span>
                                <button
                                  type="button"
                                  aria-label={`Remove ${line.itemName}`}
                                  onClick={() =>
                                    setNewLines((prev) => prev.filter((l) => l.uid !== line.uid))
                                  }
                                  className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Bottom Calculation & Payment Panel */}
              {totalReturnableLeft > 0 && (
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs tabular-nums">
                    <div className="bg-white rounded-lg border border-slate-200 p-3">
                      <div className="text-slate-500">New Replacement Items ({summary.newQty})</div>
                      <div className="text-base font-extrabold text-slate-900 mt-0.5">
                        {formatInr(summary.newItemsNet)}
                      </div>
                    </div>
                    <div className="bg-white rounded-lg border border-slate-200 p-3">
                      <div className="text-slate-500">
                        Less Returned Credit ({summary.returnedQty})
                      </div>
                      <div className="text-base font-extrabold text-emerald-700 mt-0.5">
                        -{formatInr(summary.returnedCredit)}
                      </div>
                    </div>
                    <div className="bg-sky-50 rounded-lg border border-sky-200 p-3">
                      <div className="text-sky-800 font-semibold">Net Payable Today</div>
                      <div className="text-lg font-black text-slate-950 mt-0.5">
                        {formatInr(summary.netPayable)}
                      </div>
                    </div>
                  </div>

                  {summary.nonRefundableExcess > 0 && (
                    <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
                      <span>
                        <b>No Refund Policy:</b> Replacement is lower than returned value by{' '}
                        <b>{formatInr(summary.nonRefundableExcess)}</b>. Allowed with{' '}
                        <b>₹0 payable</b> and no cash refund.
                      </span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                    <div>
                      <label htmlFor="ex-payment-mode" className="block font-semibold text-slate-600 mb-1">
                        Payment Mode (for difference)
                      </label>
                      <select
                        id="ex-payment-mode"
                        disabled={summary.netPayable === 0}
                        value={paymentMode}
                        onChange={(e) => {
                          const m = e.target.value as PaymentMode;
                          setPaymentMode(m);
                          setReceivedTouched(false);
                          setAmountReceived(m === 'CREDIT' ? 0 : summary.netPayable);
                        }}
                        className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-semibold disabled:bg-slate-100"
                      >
                        <option value="CASH">Cash</option>
                        <option value="PHONEPE">PhonePe / UPI</option>
                        <option value="CARD">Card</option>
                        <option value="BANK">Bank Transfer</option>
                        <option value="CREDIT">Credit (Udhaar)</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="ex-amount-received" className="block font-semibold text-slate-600 mb-1">
                        Amount Received (₹)
                      </label>
                      <input
                        id="ex-amount-received"
                        type="number"
                        min={0}
                        step={1}
                        disabled={summary.netPayable === 0 || paymentMode === 'CREDIT'}
                        value={amountReceived}
                        onChange={(e) => {
                          setReceivedTouched(true);
                          setAmountReceived(Math.max(0, Number(e.target.value) || 0));
                        }}
                        className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-bold text-right tabular-nums disabled:bg-slate-100"
                      />
                    </div>
                    <div>
                      <label htmlFor="ex-remarks" className="block font-semibold text-slate-600 mb-1">
                        Exchange Note (Optional)
                      </label>
                      <input
                        id="ex-remarks"
                        type="text"
                        value={remarks}
                        onChange={(e) => setRemarks(e.target.value)}
                        placeholder="e.g. Size changed M to XL"
                        className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        {selectedSale && totalReturnableLeft > 0 && (
          <div className="px-5 py-3 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="text-xs text-slate-600 tabular-nums">
              {summary.balanceDue > 0 ? (
                <span className="text-rose-600 font-bold">
                  Balance Due: {formatInr(summary.balanceDue)}
                </span>
              ) : summary.changeToReturn > 0 ? (
                <span>
                  Change to Return: <b>{formatInr(summary.changeToReturn)}</b>
                </span>
              ) : (
                <span>
                  Stock: <b>+{summary.returnedQty}</b> returned, <b>-{summary.newQty}</b> new
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800 cursor-pointer"
              >
                Save Exchange Only
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave(true)}
                className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                {saving ? 'Saving...' : 'Save & Print Exchange'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
