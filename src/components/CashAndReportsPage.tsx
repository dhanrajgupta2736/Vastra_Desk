import React from 'react';
import { ArrowRightLeft, Download, TrendingUp, Wallet } from 'lucide-react';
import type { AppDataSnapshot, PaymentRecord } from '../types';
import { formatDateTimeShort, formatInr, toLocalDateInputValue } from '../lib/format';
import { exportItemsToExcel, exportSalesToExcel } from '../lib/excel';
import { computeStockValuation, round2 } from '../lib/calculations';
import { getExchangeRefInvoiceNo, isSaleAnExchange } from '../lib/exchange';

interface CashAndReportsPageProps {
  data: AppDataSnapshot;
  onTransfer: (payment: Omit<PaymentRecord, 'id'>) => Promise<void>;
}

export const CashAndReportsPage: React.FC<CashAndReportsPageProps> = ({ data, onTransfer }) => {
  const [daybookDate, setDaybookDate] = React.useState(toLocalDateInputValue());
  const [fromId, setFromId] = React.useState(data.cashAccounts[0]?.id ?? '');
  const [toId, setToId] = React.useState(data.cashAccounts[2]?.id ?? '');
  const [transferAmt, setTransferAmt] = React.useState('');

  // Daybook entries on selected date
  const daybookEntries = React.useMemo(() => {
    const entries: Array<{
      time: string;
      type: string;
      party: string;
      mode: string;
      inAmt: number;
      outAmt: number;
    }> = [];

    data.sales
      .filter((s) => toLocalDateInputValue(new Date(s.saleDate)) === daybookDate)
      .forEach((s) => {
        const isExch = isSaleAnExchange(s);
        const ref = isExch ? getExchangeRefInvoiceNo(s) : null;
        entries.push({
          time: s.saleDate,
          type: isExch
            ? ref
              ? `Exchange #${s.invoiceNo} (Ref #${ref})`
              : `Exchange #${s.invoiceNo}`
            : `Sale #${s.invoiceNo}`,
          party: s.customerName,
          mode: s.paymentMode,
          inAmt: Math.min(s.amountReceived, s.netTotal),
          outAmt: 0,
        });
      });

    data.purchases
      .filter((p) => toLocalDateInputValue(new Date(p.purchaseDate)) === daybookDate)
      .forEach((p) => {
        entries.push({
          time: p.purchaseDate,
          type: `Purchase ${p.purchaseNo}`,
          party: p.supplierName,
          mode: p.paymentMode,
          inAmt: 0,
          outAmt: p.amountPaid,
        });
      });

    data.payments
      .filter((p) => toLocalDateInputValue(new Date(p.paymentDate)) === daybookDate)
      .forEach((p) => {
        entries.push({
          time: p.paymentDate,
          type: p.paymentType,
          party: p.partyName || p.notes,
          mode: p.mode,
          inAmt: p.paymentType === 'PAYMENT_IN' ? p.amount : 0,
          outAmt: p.paymentType === 'PAYMENT_OUT' ? p.amount : 0,
        });
      });

    return entries.sort((a, b) => new Date(b.time).getTime() - new Date(a.time).getTime());
  }, [data.sales, data.purchases, data.payments, daybookDate]);

  // Item-wise profit summary
  const itemProfits = React.useMemo(() => {
    const map = new Map<
      string,
      { barcode: string; name: string; qty: number; revenue: number; cost: number }
    >();
    for (const s of data.sales) {
      for (const l of s.items) {
        const key = l.barcode;
        const curr = map.get(key) ?? {
          barcode: l.barcode,
          name: l.itemName,
          qty: 0,
          revenue: 0,
          cost: 0,
        };
        curr.qty = round2(curr.qty + l.qty);
        curr.revenue = round2(curr.revenue + l.lineTotal);
        curr.cost = round2(curr.cost + l.qty * l.purchasePriceSnapshot);
        map.set(key, curr);
      }
    }
    return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue);
  }, [data.sales]);

  const stockValuation = computeStockValuation(data.items);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-bold text-slate-900">Cash, Bank & Reports</h1>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => exportSalesToExcel(data.sales)}
            className="px-3 py-2 rounded-lg bg-white border border-slate-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Sales Excel
          </button>
          <button
            type="button"
            onClick={() => exportItemsToExcel(data.items, 'KST_Stock_Valuation.xlsx')}
            className="px-3 py-2 rounded-lg bg-white border border-slate-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Stock Excel ({formatInr(stockValuation)})
          </button>
        </div>
      </div>

      {/* Cash & Bank Drawers + Transfer */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        {data.cashAccounts.map((acct) => (
          <div key={acct.id} className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
            <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
              <span>{acct.name}</span>
              <Wallet className="w-4 h-4 text-sky-600" />
            </div>
            <div className="text-2xl font-extrabold text-slate-900 mt-1">
              {formatInr(acct.balance)}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">{acct.accountType} Account</div>
          </div>
        ))}

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const amt = Number(transferAmt) || 0;
            if (amt <= 0 || !fromId || !toId || fromId === toId) return;
            await onTransfer({
              paymentType: 'TRANSFER',
              paymentDate: new Date().toISOString(),
              partyName: 'Internal Transfer',
              cashAccountId: fromId,
              toCashAccountId: toId,
              amount: amt,
              mode: 'TRANSFER',
              notes: 'Cash / Bank transfer',
            });
            setTransferAmt('');
          }}
          className="bg-slate-900 text-white rounded-xl p-4 space-y-2"
        >
          <div className="text-xs font-bold flex items-center gap-1.5 text-sky-300">
            <ArrowRightLeft className="w-3.5 h-3.5" /> Cash ↔ Bank Transfer
          </div>
          <div className="grid grid-cols-2 gap-1.5 text-xs text-slate-900">
            <select
              value={fromId}
              onChange={(e) => setFromId(e.target.value)}
              className="px-2 py-1 rounded bg-white font-semibold"
            >
              {data.cashAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  From: {a.name}
                </option>
              ))}
            </select>
            <select
              value={toId}
              onChange={(e) => setToId(e.target.value)}
              className="px-2 py-1 rounded bg-white font-semibold"
            >
              {data.cashAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  To: {a.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex gap-1.5">
            <input
              type="number"
              min="1"
              value={transferAmt}
              onChange={(e) => setTransferAmt(e.target.value)}
              placeholder="Amount ₹"
              className="w-full px-2.5 py-1 rounded bg-white text-slate-900 text-xs font-bold"
            />
            <button
              type="submit"
              className="px-3 py-1 rounded bg-sky-500 hover:bg-sky-400 text-white text-xs font-bold cursor-pointer shrink-0"
            >
              Move
            </button>
          </div>
        </form>
      </div>

      {/* Daybook & Item Profit Split */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-800">Daybook Register</h2>
            <input
              type="date"
              value={daybookDate}
              onChange={(e) => setDaybookDate(e.target.value)}
              className="px-2.5 py-1 rounded-lg border border-slate-300 text-xs font-semibold"
            />
          </div>
          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2 px-2">Time</th>
                  <th className="py-2 px-2">Entry</th>
                  <th className="py-2 px-2">Party</th>
                  <th className="py-2 px-2 text-right">In (₹)</th>
                  <th className="py-2 px-2 text-right">Out (₹)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {daybookEntries.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-400">
                      No cash entries on {daybookDate}.
                    </td>
                  </tr>
                ) : (
                  daybookEntries.map((e, i) => (
                    <tr key={i}>
                      <td className="py-2 px-2 text-slate-500">{formatDateTimeShort(e.time)}</td>
                      <td className="py-2 px-2 font-semibold">{e.type}</td>
                      <td className="py-2 px-2">{e.party}</td>
                      <td className="py-2 px-2 text-right text-emerald-700 font-bold">
                        {e.inAmt > 0 ? formatInr(e.inAmt) : '—'}
                      </td>
                      <td className="py-2 px-2 text-right text-rose-600 font-bold">
                        {e.outAmt > 0 ? formatInr(e.outAmt) : '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-emerald-600" />
            <h2 className="text-sm font-bold text-slate-800">Item-Wise Profit Summary</h2>
          </div>
          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2 px-2">Item</th>
                  <th className="py-2 px-2 text-right">Sold Qty</th>
                  <th className="py-2 px-2 text-right">Sales</th>
                  <th className="py-2 px-2 text-right">Est. Profit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {itemProfits.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-slate-400">
                      Save bills in POS to see garment profit breakdown.
                    </td>
                  </tr>
                ) : (
                  itemProfits.slice(0, 100).map((row) => {
                    const profit = round2(row.revenue - row.cost);
                    return (
                      <tr key={row.barcode}>
                        <td className="py-2 px-2">
                          <b>{row.name}</b> <span className="text-slate-400">({row.barcode})</span>
                        </td>
                        <td className="py-2 px-2 text-right font-semibold">{row.qty}</td>
                        <td className="py-2 px-2 text-right">{formatInr(row.revenue)}</td>
                        <td
                          className={`py-2 px-2 text-right font-bold ${
                            profit >= 0 ? 'text-emerald-700' : 'text-rose-600'
                          }`}
                        >
                          {formatInr(profit)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
