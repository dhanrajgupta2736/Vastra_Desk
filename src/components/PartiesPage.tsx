import React from 'react';
import {
  CheckCircle2,
  Edit2,
  MessageCircle,
  Plus,
  Search,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import type { AppDataSnapshot, Party, PartyType, PaymentRecord } from '../types';
import { formatDateShort, formatInr } from '../lib/format';
import { formatPartyReminderMessage, sendWhatsAppSmart } from '../lib/whatsappClient';

interface PartiesPageProps {
  data: AppDataSnapshot;
  onSaveParty: (
    party: Omit<Party, 'id' | 'createdAt' | 'currentBalance'> & { id?: string }
  ) => Promise<Party>;
  onRecordPayment: (payment: Omit<PaymentRecord, 'id'>) => Promise<void>;
  onOpenVyaparImport?: () => void;
}

export const PartiesPage: React.FC<PartiesPageProps> = ({
  data,
  onSaveParty,
  onRecordPayment,
  onOpenVyaparImport,
}) => {
  const [search, setSearch] = React.useState('');
  const [typeFilter, setTypeFilter] = React.useState<'ALL' | PartyType>('ALL');
  const [selectedParty, setSelectedParty] = React.useState<Party | null>(
    data.parties[0] ?? null
  );

  const [editOpen, setEditOpen] = React.useState(false);
  const [form, setForm] = React.useState({
    id: undefined as string | undefined,
    name: '',
    mobile: '',
    partyType: 'WHOLESALE' as PartyType,
    address: '',
    openingBalance: '0',
    notes: '',
  });
  const [err, setErr] = React.useState('');

  const [payModal, setPayModal] = React.useState<'PAYMENT_IN' | 'PAYMENT_OUT' | null>(null);
  const [payAmt, setPayAmt] = React.useState('');
  const [payMode, setPayMode] = React.useState<'CASH' | 'PHONEPE' | 'BANK'>('CASH');
  const [payNotes, setPayNotes] = React.useState('');
  const [toast, setToast] = React.useState<string | null>(null);
  const [visibleLimit, setVisibleLimit] = React.useState(80);

  React.useEffect(() => {
    if (selectedParty) {
      const fresh = data.parties.find((p) => p.id === selectedParty.id);
      if (fresh) setSelectedParty(fresh);
    }
  }, [data.parties, selectedParty]);

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.parties.filter((p) => {
      const matchQ = !q || p.name.toLowerCase().includes(q) || p.mobile.includes(q);
      const matchT = typeFilter === 'ALL' || p.partyType === typeFilter;
      return matchQ && matchT;
    });
  }, [data.parties, search, typeFilter]);

  React.useEffect(() => {
    setVisibleLimit(80);
  }, [search, typeFilter]);

  const visibleParties = React.useMemo(
    () => filtered.slice(0, visibleLimit),
    [filtered, visibleLimit]
  );

  function notify(msg: string) {
    setToast(msg);
    setTimeout(() => setToast((c) => (c === msg ? null : c)), 3200);
  }

  function openNew() {
    setForm({
      id: undefined,
      name: '',
      mobile: '',
      partyType: 'WHOLESALE',
      address: '',
      openingBalance: '0',
      notes: '',
    });
    setErr('');
    setEditOpen(true);
  }

  function openEdit(p: Party) {
    setForm({
      id: p.id,
      name: p.name,
      mobile: p.mobile,
      partyType: p.partyType,
      address: p.address,
      openingBalance: String(p.openingBalance),
      notes: p.notes,
    });
    setErr('');
    setEditOpen(true);
  }

  // Build chronological statement for selected party
  const statementRows = React.useMemo(() => {
    if (!selectedParty) return [];
    const rows: Array<{
      date: string;
      ref: string;
      type: string;
      debit: number;
      credit: number;
    }> = [];

    data.sales
      .filter((s) => s.partyId === selectedParty.id)
      .forEach((s) => {
        rows.push({
          date: s.saleDate,
          ref: `Bill #${s.invoiceNo}`,
          type: `Sale (${s.paymentMode})`,
          debit: s.netTotal,
          credit: s.amountReceived,
        });
      });

    data.purchases
      .filter((p) => p.partyId === selectedParty.id)
      .forEach((p) => {
        rows.push({
          date: p.purchaseDate,
          ref: p.purchaseNo,
          type: 'Purchase Bill',
          debit: p.amountPaid,
          credit: p.totalAmount,
        });
      });

    data.payments
      .filter((p) => p.partyId === selectedParty.id)
      .forEach((p) => {
        rows.push({
          date: p.paymentDate,
          ref: p.notes || p.mode,
          type: p.paymentType === 'PAYMENT_IN' ? 'Payment In' : 'Payment Out',
          debit: p.paymentType === 'PAYMENT_OUT' ? p.amount : 0,
          credit: p.paymentType === 'PAYMENT_IN' ? p.amount : 0,
        });
      });

    return rows.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [selectedParty, data.sales, data.purchases, data.payments]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-bold text-slate-900">Parties & Khata</h1>
        <div className="flex items-center gap-2">
          {onOpenVyaparImport && (
            <button
              type="button"
              onClick={onOpenVyaparImport}
              className="px-3.5 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" /> Import Vyapar
            </button>
          )}
          <button
            type="button"
            onClick={openNew}
            className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Add Party
          </button>
        </div>
      </div>

      {toast && (
        <div className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400" /> {toast}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Left List */}
        <div className="bg-white rounded-lg border border-[#dde3ec] overflow-hidden flex flex-col">
          <div className="p-3 border-b border-slate-200 space-y-2">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search party name or mobile..."
                className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div className="flex gap-1 flex-wrap">
              {(['ALL', 'WHOLESALE', 'RETAIL', 'SUPPLIER'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTypeFilter(t)}
                  className={`px-2 py-1 rounded text-[11px] font-bold cursor-pointer ${
                    typeFilter === t ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
            {visibleParties.map((p) => {
              const active = selectedParty?.id === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedParty(p)}
                  className={`w-full p-3 cursor-pointer flex items-center justify-between text-left transition-colors ${
                    active ? 'bg-sky-50/90' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0 pr-2">
                    <div className={`text-xs font-bold truncate ${active ? 'text-sky-900' : 'text-slate-900'}`}>
                      {p.name}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                      {p.mobile || 'No mobile'} ·{' '}
                      <span
                        className={
                          p.partyType === 'WHOLESALE' || p.partyType === 'BOTH'
                            ? 'text-amber-700 font-semibold'
                            : 'text-slate-600'
                        }
                      >
                        {p.partyType}
                      </span>
                    </div>
                  </div>
                  <div className="text-right text-xs font-bold tabular-nums shrink-0">
                    {p.currentBalance > 0 ? (
                      <span className="text-emerald-700">+{formatInr(p.currentBalance)}</span>
                    ) : p.currentBalance < 0 ? (
                      <span className="text-rose-600">-{formatInr(Math.abs(p.currentBalance))}</span>
                    ) : (
                      <span className="text-slate-400">₹0</span>
                    )}
                  </div>
                </button>
              );
            })}
            {filtered.length > visibleParties.length && (
              <div className="p-3 bg-slate-50 text-center space-y-1.5">
                <div className="text-[11px] text-slate-500">
                  Showing {visibleParties.length} of {filtered.length.toLocaleString()} parties (search above to filter instantly)
                </div>
                <button
                  type="button"
                  onClick={() => setVisibleLimit((v) => v + 200)}
                  className="px-3 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  Load 200 More
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Right Party Statement */}
        <div className="lg:col-span-2 bg-white rounded-lg border border-[#dde3ec] p-4 space-y-4">
          {!selectedParty ? (
            <div className="py-16 text-center text-xs text-slate-400">
              Select a party from the left to view ledger statement.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900">{selectedParty.name}</h2>
                  <p className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 tabular-nums">
                    <span
                      className={
                        selectedParty.partyType === 'WHOLESALE' || selectedParty.partyType === 'BOTH'
                          ? 'text-amber-700 font-bold'
                          : 'text-slate-700 font-semibold'
                      }
                    >
                      {selectedParty.partyType}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      Mobile: <strong className="text-slate-700">{selectedParty.mobile || 'N/A'}</strong>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{selectedParty.address || 'No address'}</span>
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => openEdit(selectedParty)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Edit2 className="w-3.5 h-3.5" /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPayAmt(String(Math.max(0, selectedParty.currentBalance)));
                      setPayNotes('');
                      setPayModal('PAYMENT_IN');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Wallet className="w-3.5 h-3.5" /> Payment In
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPayAmt(String(Math.max(0, Math.abs(Math.min(0, selectedParty.currentBalance)))));
                      setPayNotes('');
                      setPayModal('PAYMENT_OUT');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
                  >
                    Payment Out
                  </button>
                  {selectedParty.mobile && selectedParty.currentBalance > 0 && (
                    <button
                      type="button"
                      onClick={async () => {
                        const msg = formatPartyReminderMessage(selectedParty, data.settings);
                        const res = await sendWhatsAppSmart(
                          selectedParty.mobile,
                          msg,
                          data.settings
                        );
                        notify(
                          res.ok
                            ? res.method === 'DIRECT'
                              ? `Reminder sent directly to ${selectedParty.name}`
                              : `Opened WhatsApp reminder for ${selectedParty.name}`
                            : res.error || 'Failed to send reminder'
                        );
                      }}
                      className="px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <MessageCircle className="w-3.5 h-3.5" /> Reminder
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 text-xs tabular-nums">
                <span className="text-slate-500 font-medium">Net Ledger Balance</span>
                {selectedParty.currentBalance > 0 ? (
                  <strong className="text-sm text-emerald-700">
                    To Receive {formatInr(selectedParty.currentBalance)}
                  </strong>
                ) : selectedParty.currentBalance < 0 ? (
                  <strong className="text-sm text-rose-600">
                    To Pay {formatInr(Math.abs(selectedParty.currentBalance))}
                  </strong>
                ) : (
                  <strong className="text-sm text-slate-800">Settled (₹0)</strong>
                )}
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left tabular-nums min-w-[440px]">
                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Type</th>
                      <th className="py-2 px-3">Reference</th>
                      <th className="py-2 px-3 text-right">Billed / Out</th>
                      <th className="py-2 px-3 text-right">Paid / In</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {statementRows.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-10 text-center text-slate-400">
                          No ledger entries for this party yet.
                        </td>
                      </tr>
                    ) : (
                      statementRows.map((r, idx) => (
                        <tr key={idx}>
                          <td className="py-2 px-3 text-slate-600">{formatDateShort(r.date)}</td>
                          <td className="py-2 px-3 font-semibold">{r.type}</td>
                          <td className="py-2 px-3 text-slate-600">{r.ref}</td>
                          <td className="py-2 px-3 text-right">{r.debit > 0 ? formatInr(r.debit) : '—'}</td>
                          <td className="py-2 px-3 text-right text-emerald-700 font-semibold">
                            {r.credit > 0 ? formatInr(r.credit) : '—'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Add / Edit Party Modal */}
      {editOpen && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setErr('');
              try {
                const saved = await onSaveParty({
                  id: form.id,
                  name: form.name.trim(),
                  mobile: form.mobile.trim(),
                  partyType: form.partyType,
                  address: form.address.trim(),
                  openingBalance: Number(form.openingBalance) || 0,
                  gstin: '',
                  loyaltyPoints: 0,
                  notes: form.notes.trim(),
                });
                setSelectedParty(saved);
                setEditOpen(false);
                notify('Party saved');
              } catch (error) {
                setErr(error instanceof Error ? error.message : 'Error saving party');
              }
            }}
            className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-md p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                {form.id ? 'Edit Party' : 'Add Party'}
              </h3>
              <button
                type="button"
                onClick={() => setEditOpen(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {err && (
              <div className="p-2 rounded bg-rose-50 text-rose-700 text-xs font-semibold">{err}</div>
            )}
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Name *</label>
              <input
                required
                type="text"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-semibold"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Mobile (Wholesale Trigger)
                </label>
                <input
                  type="tel"
                  value={form.mobile}
                  onChange={(e) => setForm({ ...form, mobile: e.target.value })}
                  placeholder="10-digit mobile"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Party Type</label>
                <select
                  value={form.partyType}
                  onChange={(e) => setForm({ ...form, partyType: e.target.value as PartyType })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                >
                  <option value="WHOLESALE">WHOLESALE (Auto WS Rate)</option>
                  <option value="RETAIL">RETAIL</option>
                  <option value="SUPPLIER">SUPPLIER</option>
                  <option value="BOTH">BOTH (WS Buyer + Supplier)</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Address</label>
              <input
                type="text"
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            {!form.id && (
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Opening Balance (+ Receivable / - Payable)
                </label>
                <input
                  type="number"
                  step="any"
                  value={form.openingBalance}
                  onChange={(e) => setForm({ ...form, openingBalance: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditOpen(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-bold cursor-pointer"
              >
                Save Party
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Payment In / Out Modal */}
      {payModal && selectedParty && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const amt = Number(payAmt) || 0;
              if (amt <= 0) return;
              const acct = data.cashAccounts.find((a) =>
                payMode === 'PHONEPE'
                  ? a.accountType === 'UPI'
                  : payMode === 'BANK'
                    ? a.accountType === 'BANK'
                    : a.accountType === 'CASH'
              );
              await onRecordPayment({
                paymentType: payModal,
                paymentDate: new Date().toISOString(),
                partyId: selectedParty.id,
                partyName: selectedParty.name,
                cashAccountId: acct?.id,
                amount: amt,
                mode: payMode,
                notes: payNotes.trim() || `${payModal === 'PAYMENT_IN' ? 'Received' : 'Paid'} via ${payMode}`,
              });
              setPayModal(null);
              notify(`Recorded ${formatInr(amt)} ${payModal === 'PAYMENT_IN' ? 'received' : 'paid'}`);
            }}
            className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-sm p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                {payModal === 'PAYMENT_IN' ? 'Payment In (Receive)' : 'Payment Out (Pay)'}
              </h3>
              <button
                type="button"
                onClick={() => setPayModal(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-slate-600">
              Party: <b>{selectedParty.name}</b>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Amount (₹)</label>
              <input
                autoFocus
                type="number"
                min="1"
                step="any"
                value={payAmt}
                onChange={(e) => setPayAmt(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-bold"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Mode</label>
              <select
                value={payMode}
                onChange={(e) => setPayMode(e.target.value as typeof payMode)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
              >
                <option value="CASH">Cash</option>
                <option value="PHONEPE">PhonePe / UPI</option>
                <option value="BANK">Bank Transfer</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Notes</label>
              <input
                type="text"
                value={payNotes}
                onChange={(e) => setPayNotes(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPayModal(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-bold cursor-pointer"
              >
                Save Entry
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
