import React from 'react';
import {
  CheckCircle2,
  Download,
  Plus,
  Search,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AppDataSnapshot,
  Item,
  Purchase,
  PurchaseLineInput,
} from '../types';
import { exportPurchasesToExcel } from '../lib/excel';
import { formatDateShort, formatInr, toLocalDateInputValue } from '../lib/format';
import { round2 } from '../lib/calculations';

interface PurchasesPageProps {
  data: AppDataSnapshot;
  onSavePurchase: (
    purchase: Omit<Purchase, 'id' | 'purchaseNo'>,
    queueTagsAfterSave: boolean
  ) => Promise<Purchase>;
  onQueuePurchaseTags: (purchase: Purchase) => Promise<void>;
}

interface DraftPurchaseLine extends PurchaseLineInput {
  uid: string;
}

export const PurchasesPage: React.FC<PurchasesPageProps> = ({
  data,
  onSavePurchase,
  onQueuePurchaseTags,
}) => {
  const [search, setSearch] = React.useState('');
  const [modalOpen, setModalOpen] = React.useState(false);

  const suppliers = data.parties.filter(
    (p) => p.partyType === 'SUPPLIER' || p.partyType === 'BOTH'
  );

  const [partyId, setPartyId] = React.useState('');
  const [supplierName, setSupplierName] = React.useState('');
  const [supplierBillNo, setSupplierBillNo] = React.useState('');
  const [purchaseDate, setPurchaseDate] = React.useState(toLocalDateInputValue());
  const [paymentMode, setPaymentMode] = React.useState<'CASH' | 'PHONEPE' | 'BANK' | 'CREDIT'>(
    'CASH'
  );
  const [amountPaid, setAmountPaid] = React.useState('');
  const [notes, setNotes] = React.useState('');
  const [queueTagsOnSave, setQueueTagsOnSave] = React.useState(true);
  const [lines, setLines] = React.useState<DraftPurchaseLine[]>([]);
  const [itemSearch, setItemSearch] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [toast, setToast] = React.useState<string | null>(null);

  const totalAmount = round2(lines.reduce((s, l) => s + l.lineTotal, 0));

  function notify(msg: string) {
    setToast(msg);
    setTimeout(() => setToast((c) => (c === msg ? null : c)), 3500);
  }

  function openNewPurchase() {
    setPartyId(suppliers[0]?.id ?? '');
    setSupplierName(suppliers[0]?.name ?? '');
    setSupplierBillNo('');
    setPurchaseDate(toLocalDateInputValue());
    setPaymentMode('CASH');
    setAmountPaid('');
    setNotes('');
    setQueueTagsOnSave(true);
    setLines([]);
    setItemSearch('');
    setModalOpen(true);
  }

  function addItemLine(item: Item) {
    const existing = lines.find((l) => l.itemId === item.id);
    if (existing) {
      setLines((prev) =>
        prev.map((l) =>
          l.uid === existing.uid
            ? { ...l, qty: l.qty + 1, lineTotal: round2((l.qty + 1) * l.purchaseRate) }
            : l
        )
      );
      setItemSearch('');
      return;
    }
    const rate = item.purchasePrice || 0;
    const defaultQty = 6;
    setLines((prev) => [
      ...prev,
      {
        uid: `pl-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        itemId: item.id,
        barcode: item.barcode,
        itemName: item.name,
        sizeRange: item.sizeRange,
        qty: defaultQty,
        unit: item.unit,
        purchaseRate: rate,
        retailPriceSnapshot: item.retailPrice,
        wholesalePriceSnapshot: item.wholesalePrice,
        lineTotal: round2(defaultQty * rate),
      },
    ]);
    setItemSearch('');
  }

  const matchingItems = data.items
    .filter((i) => {
      const q = itemSearch.trim().toLowerCase();
      if (!q) return false;
      return (
        i.barcode.toLowerCase().includes(q) ||
        i.name.toLowerCase().includes(q)
      );
    })
    .slice(0, 8);

  const filteredPurchases = data.purchases.filter((p) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      p.purchaseNo.toLowerCase().includes(q) ||
      p.supplierBillNo.toLowerCase().includes(q) ||
      p.supplierName.toLowerCase().includes(q)
    );
  });

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (lines.length === 0) {
      notify('Add at least one garment item to purchase bill');
      return;
    }
    setSaving(true);
    try {
      const paid =
        paymentMode === 'CREDIT'
          ? 0
          : amountPaid.trim() === ''
            ? totalAmount
            : Math.max(0, Number(amountPaid) || 0);

      const saved = await onSavePurchase(
        {
          supplierBillNo: supplierBillNo.trim(),
          purchaseDate: new Date(purchaseDate || Date.now()).toISOString(),
          partyId: partyId || undefined,
          supplierName: supplierName.trim() || 'Supplier',
          totalAmount,
          amountPaid: paid,
          balanceDue: round2(Math.max(0, totalAmount - paid)),
          paymentMode,
          notes: notes.trim(),
          items: lines.map(({ uid: _u, ...rest }) => rest),
        },
        queueTagsOnSave
      );
      setModalOpen(false);
      notify(
        queueTagsOnSave
          ? `Saved ${saved.purchaseNo}, updated stock & queued barcode tags!`
          : `Saved ${saved.purchaseNo} & updated stock!`
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-bold text-slate-900">Purchase Bills</h1>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => exportPurchasesToExcel(filteredPurchases)}
            className="px-3.5 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4" /> Export Excel
          </button>
          <button
            type="button"
            onClick={openNewPurchase}
            className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Add Purchase Bill
          </button>
        </div>
      </div>

      {toast && (
        <div className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400" /> {toast}
        </div>
      )}

      <div className="bg-white rounded-lg border border-[#dde3ec] p-3">
        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search purchase #, supplier bill #, or supplier name..."
            className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-300 text-xs"
          />
        </div>
      </div>

      <div className="bg-white rounded-lg border border-[#dde3ec] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left tabular-nums">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3">Date</th>
                <th className="py-2.5 px-3">Purchase #</th>
                <th className="py-2.5 px-3">Supplier Bill #</th>
                <th className="py-2.5 px-3">Supplier</th>
                <th className="py-2.5 px-3">Items</th>
                <th className="py-2.5 px-3 text-right">Total</th>
                <th className="py-2.5 px-3 text-right">Paid</th>
                <th className="py-2.5 px-3 text-right">Balance</th>
                <th className="py-2.5 px-3 text-right">Tags</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredPurchases.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-400">
                    No purchase bills yet. Click &quot;Add Purchase Bill&quot; when new garment stock arrives!
                  </td>
                </tr>
              ) : (
                filteredPurchases.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-3 text-slate-600">{formatDateShort(p.purchaseDate)}</td>
                    <td className="py-2.5 px-3 font-bold text-slate-900">{p.purchaseNo}</td>
                    <td className="py-2.5 px-3 text-slate-600">{p.supplierBillNo || '—'}</td>
                    <td className="py-2.5 px-3 font-semibold text-slate-800">{p.supplierName}</td>
                    <td className="py-2.5 px-3 text-slate-600">
                      {p.items.length} items ({p.items.reduce((a, b) => a + b.qty, 0)} pcs)
                    </td>
                    <td className="py-2.5 px-3 text-right font-bold">{formatInr(p.totalAmount)}</td>
                    <td className="py-2.5 px-3 text-right text-emerald-700 font-semibold">
                      {formatInr(p.amountPaid)}
                    </td>
                    <td className="py-2.5 px-3 text-right text-rose-600 font-semibold">
                      {p.balanceDue > 0 ? formatInr(p.balanceDue) : 'Paid'}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={async () => {
                          await onQueuePurchaseTags(p);
                          notify(`Queued barcode tags for ${p.purchaseNo}`);
                        }}
                        title="Queue Barcode Tags for all items in this bill"
                        className="px-2 py-1 rounded bg-amber-50 hover:bg-amber-100 text-amber-800 font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Tag className="w-3 h-3" /> Queue Tags
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Purchase Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <form
            onSubmit={handleSave}
            className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[92vh] overflow-y-auto p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-slate-900">New Purchase Bill</h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-600 mb-1">Supplier</label>
                <select
                  value={partyId}
                  onChange={(e) => {
                    const pid = e.target.value;
                    setPartyId(pid);
                    const found = suppliers.find((s) => s.id === pid);
                    if (found) setSupplierName(found.name);
                  }}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs font-semibold bg-white"
                >
                  <option value="">-- Custom / Other Supplier --</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.mobile})
                    </option>
                  ))}
                </select>
                {!partyId && (
                  <input
                    type="text"
                    value={supplierName}
                    onChange={(e) => setSupplierName(e.target.value)}
                    placeholder="Supplier Name..."
                    className="mt-1.5 w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
                  />
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Supplier Bill No
                </label>
                <input
                  type="text"
                  value={supplierBillNo}
                  onChange={(e) => setSupplierBillNo(e.target.value)}
                  placeholder="e.g. INV-442"
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Date</label>
                <input
                  type="date"
                  value={purchaseDate}
                  onChange={(e) => setPurchaseDate(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs"
                />
              </div>
            </div>

            {/* Item Adder */}
            <div className="relative">
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Scan or Search Garment Item to Add Stock
              </label>
              <input
                type="text"
                value={itemSearch}
                onChange={(e) => setItemSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const exact = data.items.find(
                      (i) => i.barcode.toUpperCase() === itemSearch.trim().toUpperCase()
                    );
                    if (exact) addItemLine(exact);
                    else if (matchingItems.length === 1) addItemLine(matchingItems[0]);
                  }
                }}
                placeholder="Type barcode (ALP260) or item name..."
                className="w-full px-3 py-2 rounded-lg border-2 border-sky-400 text-xs"
              />
              {matchingItems.length > 0 && (
                <div className="absolute left-0 right-0 top-[62px] z-30 bg-white border border-slate-300 rounded-lg shadow-xl max-h-48 overflow-y-auto divide-y divide-slate-100">
                  {matchingItems.map((i) => (
                    <button
                      key={i.id}
                      type="button"
                      onClick={() => addItemLine(i)}
                      className="w-full px-3 py-2 text-left hover:bg-sky-50 flex justify-between text-xs cursor-pointer"
                    >
                      <span>
                        <b>{i.barcode}</b> — {i.name} ({i.sizeRange})
                      </span>
                      <span className="text-slate-500">
                        Last Cost: {formatInr(i.purchasePrice)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Lines Grid */}
            <div className="border border-slate-200 rounded-lg overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-2.5">Item</th>
                    <th className="py-2 px-2.5 w-20">Qty</th>
                    <th className="py-2 px-2.5 w-24">Buy Rate</th>
                    <th className="py-2 px-2.5 w-24">New Retail</th>
                    <th className="py-2 px-2.5 w-24">New WS</th>
                    <th className="py-2 px-2.5 text-right">Total</th>
                    <th className="py-2 px-2 w-8"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lines.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-400">
                        Search and add items above.
                      </td>
                    </tr>
                  ) : (
                    lines.map((l) => (
                      <tr key={l.uid}>
                        <td className="py-2 px-2.5">
                          <div className="font-bold text-slate-800">{l.itemName}</div>
                          <div className="text-[10px] text-slate-500">
                            {l.barcode} • {l.sizeRange}
                          </div>
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="number"
                            min="1"
                            value={l.qty}
                            onChange={(e) => {
                              const q = Math.max(1, Number(e.target.value) || 1);
                              setLines((prev) =>
                                prev.map((x) =>
                                  x.uid === l.uid
                                    ? { ...x, qty: q, lineTotal: round2(q * x.purchaseRate) }
                                    : x
                                )
                              );
                            }}
                            className="w-16 px-2 py-1 rounded border border-slate-300 font-bold"
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={l.purchaseRate}
                            onChange={(e) => {
                              const r = Math.max(0, Number(e.target.value) || 0);
                              setLines((prev) =>
                                prev.map((x) =>
                                  x.uid === l.uid
                                    ? { ...x, purchaseRate: r, lineTotal: round2(x.qty * r) }
                                    : x
                                )
                              );
                            }}
                            className="w-20 px-2 py-1 rounded border border-slate-300 font-semibold"
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="number"
                            min="0"
                            value={l.retailPriceSnapshot}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((x) =>
                                  x.uid === l.uid
                                    ? { ...x, retailPriceSnapshot: Number(e.target.value) || 0 }
                                    : x
                                )
                              )
                            }
                            className="w-20 px-2 py-1 rounded border border-slate-300"
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="number"
                            min="0"
                            value={l.wholesalePriceSnapshot}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((x) =>
                                  x.uid === l.uid
                                    ? { ...x, wholesalePriceSnapshot: Number(e.target.value) || 0 }
                                    : x
                                )
                              )
                            }
                            className="w-20 px-2 py-1 rounded border border-amber-300 bg-amber-50/40"
                          />
                        </td>
                        <td className="py-2 px-2.5 text-right font-bold">{formatInr(l.lineTotal)}</td>
                        <td className="py-2 px-2">
                          <button
                            type="button"
                            onClick={() => setLines((prev) => prev.filter((x) => x.uid !== l.uid))}
                            className="text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Footer Payment & Auto Tag Queue Toggle */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end pt-2 border-t border-slate-200">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Payment Mode
                </label>
                <select
                  value={paymentMode}
                  onChange={(e) => setPaymentMode(e.target.value as typeof paymentMode)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs font-semibold bg-white"
                >
                  <option value="CASH">Cash</option>
                  <option value="PHONEPE">PhonePe / UPI</option>
                  <option value="BANK">Bank Transfer</option>
                  <option value="CREDIT">Credit (Pay Later)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Amount Paid Now (Blank = Full {formatInr(totalAmount)})
                </label>
                <input
                  type="number"
                  min="0"
                  disabled={paymentMode === 'CREDIT'}
                  value={paymentMode === 'CREDIT' ? '0' : amountPaid}
                  onChange={(e) => setAmountPaid(e.target.value)}
                  placeholder={String(totalAmount)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs font-bold"
                />
              </div>
              <div className="text-right">
                <div className="text-xs text-slate-500">Purchase Total</div>
                <div className="text-xl font-extrabold text-slate-900">{formatInr(totalAmount)}</div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <label className="flex items-center gap-2 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-200 px-3 py-2 rounded-lg cursor-pointer">
                <input
                  type="checkbox"
                  checked={queueTagsOnSave}
                  onChange={(e) => setQueueTagsOnSave(e.target.checked)}
                />
                Auto-Queue 4&quot; Barcode Stickers for all purchased quantities
              </label>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold cursor-pointer"
                >
                  {saving ? 'Saving...' : 'Save Purchase Bill'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
