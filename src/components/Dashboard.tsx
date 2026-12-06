import React from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  ChevronRight,
  Cloud,
  MessageCircle,
  Pencil,
  Printer,
  Smartphone,
  Tag,
} from 'lucide-react';
import type { AppDataSnapshot, CloudSyncState, Sale } from '../types';
import {
  buildDashboardSalesSeries,
  computeStockValuation,
  getDashboardPeriodOptions,
  type DashboardPeriodId,
} from '../lib/calculations';
import { formatDateShort, formatInr } from '../lib/format';
import { formatPaymentModeLabel, getReceiptCustomerDisplay } from '../lib/printLayouts';
import { formatRelativeSyncTime } from '../lib/cloudSync';
import type { WhatsAppState } from '../lib/whatsappClient';
import type { NavSection } from './Layout';

interface DashboardProps {
  data: AppDataSnapshot;
  waStatus: WhatsAppState;
  syncState: CloudSyncState;
  onOpenWhatsAppModal: () => void;
  onNavigate: (tab: NavSection) => void;
  onEditSale: (sale: Sale) => void;
}

export const Dashboard: React.FC<DashboardProps> = ({
  data,
  waStatus,
  syncState,
  onOpenWhatsAppModal,
  onNavigate,
  onEditSale,
}) => {
  const [periodId, setPeriodId] = React.useState<DashboardPeriodId>('THIS_MONTH');
  const periodOptions = React.useMemo(() => getDashboardPeriodOptions(), []);

  const {
    receivablesCount,
    totalReceivable,
    payablesCount,
    totalPayable,
  } = React.useMemo(() => {
    let recCnt = 0;
    let recSum = 0;
    let payCnt = 0;
    let paySum = 0;
    for (let i = 0; i < data.parties.length; i += 1) {
      const bal = data.parties[i].currentBalance;
      if (bal > 0) {
        recCnt += 1;
        recSum += bal;
      } else if (bal < 0) {
        payCnt += 1;
        paySum += Math.abs(bal);
      }
    }
    return {
      receivablesCount: recCnt,
      totalReceivable: recSum,
      payablesCount: payCnt,
      totalPayable: paySum,
    };
  }, [data.parties]);

  const { stockValue, totalPcs, lowStockItems } = React.useMemo(() => {
    const low: typeof data.items = [];
    let pcs = 0;
    for (let i = 0; i < data.items.length; i += 1) {
      const it = data.items[i];
      pcs += Math.max(0, it.currentStock);
      if (it.isActive && it.currentStock <= it.minStockAlert) low.push(it);
    }
    return {
      stockValue: computeStockValuation(data.items),
      totalPcs: pcs,
      lowStockItems: low,
    };
  }, [data.items]);

  const { pendingTags, pendingTagCount } = React.useMemo(() => {
    const tags = data.tagQueue.filter((t) => t.status === 'PENDING');
    return {
      pendingTags: tags,
      pendingTagCount: tags.reduce((s, t) => s + t.qtyToPrint, 0),
    };
  }, [data.tagQueue]);

  // Use receivablesCount & payablesCount cleanly below
  const receivables = { length: receivablesCount };
  const payables = { length: payablesCount };

  // Build daily (This/Last Month) or monthly (Diwali-to-Diwali FY) sales series
  const series = React.useMemo(
    () => buildDashboardSalesSeries(data.sales, periodId),
    [data.sales, periodId]
  );

  const chartPointsData = series.points;
  const periodTotal = series.periodTotal;
  const periodSalesCount = series.periodSalesCount;
  const periodAvgBill = series.periodAvgBill;

  const maxVal = Math.max(6000, ...chartPointsData.map((c) => c.total));
  const yMax = Math.ceil(maxVal / 2000) * 2000;

  // Compute SVG polyline coordinates inside 600x240 viewport for balanced desktop height
  const W = 600;
  const H = 240;
  const padL = 42;
  const padR = 14;
  const padT = 16;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const points = chartPointsData.map((d, i) => {
    const x = padL + (chartPointsData.length <= 1 ? 0 : (i / (chartPointsData.length - 1)) * plotW);
    const y = padT + plotH - (d.total / yMax) * plotH;
    return { x, y, ...d };
  });

  const linePath = points.map((p, idx) => `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const areaPath =
    points.length > 0
      ? `${linePath} L${points[points.length - 1].x.toFixed(1)},${(padT + plotH).toFixed(1)} L${points[0].x.toFixed(1)},${(padT + plotH).toFixed(1)} Z`
      : '';

  return (
    <div className="space-y-4">
      {/* Top 3-Column KPI Strip (Clean, Flat, Uncluttered) */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <button
          type="button"
          onClick={() => onNavigate('parties')}
          className="bg-white rounded-lg border border-[#dde3ec] p-4 text-left hover:border-slate-300 transition cursor-pointer flex items-start justify-between"
        >
          <div>
            <div className="text-xs font-medium text-slate-500">Total Receivable</div>
            <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
              {formatInr(totalReceivable)}
            </div>
            <div className="text-xs text-slate-500 mt-1">
              From {receivables.length} {receivables.length === 1 ? 'Party' : 'Parties'}
            </div>
          </div>
          <span className="w-8 h-8 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
            <ArrowDownLeft className="w-4 h-4" />
          </span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('parties')}
          className="bg-white rounded-lg border border-[#dde3ec] p-4 text-left hover:border-slate-300 transition cursor-pointer flex items-start justify-between"
        >
          <div>
            <div className="text-xs font-medium text-slate-500">Total Payable</div>
            <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
              {formatInr(totalPayable)}
            </div>
            <div className="text-xs text-slate-500 mt-1">
              From {payables.length} {payables.length === 1 ? 'Party' : 'Parties'}
            </div>
          </div>
          <span className="w-8 h-8 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
            <ArrowUpRight className="w-4 h-4" />
          </span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('items')}
          className="bg-white rounded-lg border border-[#dde3ec] p-4 text-left hover:border-slate-300 transition cursor-pointer flex items-start justify-between"
        >
          <div>
            <div className="text-xs font-medium text-slate-500">Stock Value</div>
            <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
              {formatInr(stockValue)}
            </div>
            <div className="text-xs text-slate-500 mt-1">
              {totalPcs} pcs across {data.items.length} items
            </div>
          </div>
          <span className="text-[11px] font-medium text-slate-400">As of Now</span>
        </button>
      </div>

      {/* Main 2-Column Workspace: Left Sales Graph + Right WhatsApp Connect & Tag Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Smooth Area Chart */}
        <div className="lg:col-span-2 bg-white rounded-lg border border-[#dde3ec] p-4 sm:p-5 flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-xs font-medium text-slate-500">Total Sale</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-0.5 tabular-nums tracking-tight">
                {formatInr(periodTotal)}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                {periodSalesCount} {periodSalesCount === 1 ? 'bill' : 'bills'}
                {periodSalesCount > 0
                  ? ` · Avg ${formatInr(periodAvgBill)} / bill · ${series.rangeLabel}`
                  : ` · ${series.rangeLabel}`}
              </div>
            </div>
            <select
              value={periodId}
              onChange={(e) => setPeriodId(e.target.value as DashboardPeriodId)}
              aria-label="Sales chart timeframe"
              className="px-2.5 py-1.5 rounded-md border border-[#dde3ec] bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer transition-colors"
            >
              {periodOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="w-full overflow-hidden flex-1 flex items-end">
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-48 sm:h-64">
              <defs>
                <linearGradient id="kstSaleFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="#3b82f6" stopOpacity="0.01" />
                </linearGradient>
              </defs>

              {[0, 0.33, 0.66, 1].map((ratio, idx) => {
                const y = padT + plotH - ratio * plotH;
                const val = Math.round(ratio * yMax);
                return (
                  <g key={idx}>
                    <line
                      x1={padL}
                      y1={y}
                      x2={W - padR}
                      y2={y}
                      stroke="#eef2f6"
                      strokeWidth="1"
                    />
                    <text
                      x={padL - 8}
                      y={y + 3}
                      textAnchor="end"
                      fontSize="10"
                      fill="#94a3b8"
                    >
                      {val >= 1000 ? `${Math.round(val / 1000)}k` : val}
                    </text>
                  </g>
                );
              })}

              {areaPath && <path d={areaPath} fill="url(#kstSaleFill)" />}
              {linePath && (
                <path
                  d={linePath}
                  fill="none"
                  stroke="#2563eb"
                  strokeWidth="2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              )}

              {points.map((p, idx) => {
                const step = series.granularity === 'MONTH' ? 2 : 5;
                const showTick =
                  idx === 0 ||
                  idx === points.length - 1 ||
                  (idx % step === 0 && points.length - 1 - idx >= Math.ceil(step / 2));
                return (
                  <g key={p.key}>
                    {p.total > 0 && (
                      <circle cx={p.x} cy={p.y} r="3" fill="#2563eb" stroke="#fff" strokeWidth="1.5">
                        <title>{`${p.label}: ${formatInr(p.total)}`}</title>
                      </circle>
                    )}
                    {showTick && (
                      <text
                        x={p.x}
                        y={H - 6}
                        textAnchor="middle"
                        fontSize="10"
                        fill="#94a3b8"
                      >
                        {p.label}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
        </div>

        {/* Right Utility Stack */}
        <div className="space-y-4">
          {/* WhatsApp Connect Card (Modeled cleanly on Screenshot 3) */}
          <div className="bg-white rounded-lg border border-[#dde3ec] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-6 h-6 rounded-full bg-emerald-500 text-white flex items-center justify-center">
                  <MessageCircle className="w-3.5 h-3.5" />
                </span>
                <span className="text-sm font-semibold text-slate-900">WhatsApp Connect</span>
              </div>
              {(() => {
                const cloudReady =
                  data.settings.waProvider === 'CLOUD_API' &&
                  Boolean(data.settings.waCloudPhoneNumberId && data.settings.waCloudAccessToken);
                const connected = cloudReady || waStatus.status === 'CONNECTED';
                return (
                  <span
                    className={`text-xs font-bold ${
                      connected ? 'text-emerald-700' : 'text-rose-600'
                    }`}
                  >
                    {cloudReady
                      ? 'Cloud API'
                      : waStatus.status === 'CONNECTED'
                        ? 'Connected'
                        : 'Not Linked'}
                  </span>
                );
              })()}
            </div>

            <p className="text-xs text-slate-500 leading-relaxed">
              {data.settings.waProvider === 'CLOUD_API' &&
              data.settings.waCloudPhoneNumberId &&
              data.settings.waCloudAccessToken
                ? 'Official Meta Cloud API configured (0% ban risk). Bills send directly on save.'
                : waStatus.status === 'CONNECTED'
                  ? `Linked to +${waStatus.phoneNumber} (Paced mode: ${waStatus.sentToday ?? 0}/${waStatus.dailyLimit ?? 150} today).`
                  : 'Use Official Meta Cloud API (0% ban risk) or scan QR with anti-flagging pacing.'}
            </p>

            <button
              type="button"
              onClick={onOpenWhatsAppModal}
              className={`w-full py-2 rounded-md text-xs font-bold cursor-pointer transition ${
                (data.settings.waProvider === 'CLOUD_API' &&
                  data.settings.waCloudPhoneNumberId &&
                  data.settings.waCloudAccessToken) ||
                waStatus.status === 'CONNECTED'
                  ? 'bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300'
                  : 'bg-sky-600 hover:bg-sky-700 text-white'
              }`}
            >
              {(data.settings.waProvider === 'CLOUD_API' &&
                data.settings.waCloudPhoneNumberId &&
                data.settings.waCloudAccessToken) ||
              waStatus.status === 'CONNECTED'
                ? 'Manage WhatsApp'
                : 'Connect WhatsApp'}
            </button>
          </div>

          {/* 24/7 PC <-> Mobile Cloud Sync Card */}
          <div className="bg-white rounded-lg border border-[#dde3ec] p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {syncState.mode === 'SUPABASE' ? (
                  <Cloud className="w-4 h-4 text-emerald-600" />
                ) : (
                  <Smartphone className="w-4 h-4 text-sky-600" />
                )}
                <span className="text-sm font-semibold text-slate-900">24/7 Mobile Sync</span>
              </div>
              <span
                className={`text-xs font-bold ${
                  syncState.mode === 'SUPABASE' ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {syncState.mode === 'SUPABASE'
                  ? syncState.isOnline
                    ? 'Cloud Live'
                    : 'Offline Cache'
                  : 'Local Only'}
              </span>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">
              {syncState.mode === 'SUPABASE'
                ? `Supabase 24/7 active (${syncState.devices.length} linked ${
                    syncState.devices.length === 1 ? 'device' : 'devices'
                  } · ${formatRelativeSyncTime(syncState.lastSyncedAt)}). Works even when PC is shut down.`
                : 'Connect Supabase Cloud once and scan the QR code on your phone for 24/7 live internet sync.'}
            </p>
            <button
              type="button"
              onClick={() => onNavigate('mobile-sync')}
              className={`w-full min-h-[38px] py-2 rounded-md text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition ${
                syncState.mode === 'SUPABASE'
                  ? 'border border-[#dde3ec] hover:bg-slate-50 text-slate-800'
                  : 'bg-[#141c2f] hover:bg-slate-800 text-white'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              {syncState.mode === 'SUPABASE' ? 'Manage Mobile Link & QR' : 'Link Mobile App (QR)'}
            </button>
          </div>

          {/* 4-Inch Tag Studio Card */}
          <div className="bg-white rounded-lg border border-[#dde3ec] p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Tag className="w-4 h-4 text-slate-700" />
                <span className="text-sm font-semibold text-slate-900">4&quot; Tag Print Queue</span>
              </div>
              <span className="text-xs font-bold text-slate-800 tabular-nums">
                {pendingTagCount} tags
              </span>
            </div>
            <p className="text-xs text-slate-500">
              {pendingTags.length > 0
                ? `${pendingTags.length} items ready for 50×38mm 2-up roll (${Math.ceil(pendingTagCount / 2)} rows).`
                : 'Queue tags from Purchase Bills or Items, then batch print on TSC TE244.'}
            </p>
            <button
              type="button"
              onClick={() => onNavigate('tags')}
              className="w-full py-2 rounded-md border border-[#dde3ec] hover:bg-slate-50 text-xs font-semibold text-slate-800 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" /> Open Tag Studio
            </button>
          </div>
        </div>
      </div>

      {/* Most Used Reports Strip */}
      <div className="bg-white rounded-lg border border-[#dde3ec] p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">Most Used Reports</h2>
          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="text-xs font-semibold text-sky-600 hover:underline cursor-pointer"
          >
            View All
          </button>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { label: 'Sale Report', tab: 'sales' as NavSection },
            { label: 'Purchase Bills', tab: 'purchases' as NavSection },
            { label: 'Daybook Report', tab: 'reports' as NavSection },
            { label: 'Party Statement', tab: 'parties' as NavSection },
          ].map((r) => (
            <button
              key={r.label}
              type="button"
              onClick={() => onNavigate(r.tab)}
              className="px-3.5 py-2.5 rounded-md border border-[#dde3ec] hover:border-sky-300 hover:bg-slate-50/70 flex items-center justify-between text-xs font-semibold text-slate-800 cursor-pointer transition"
            >
              <span>{r.label}</span>
              <ChevronRight className="w-4 h-4 text-slate-400" />
            </button>
          ))}
        </div>
      </div>

      {/* Bottom Split: Recent Bills + Low Stock Watch */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-white rounded-lg border border-[#dde3ec] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#dde3ec] flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Recent Sale Bills</h2>
            <button
              type="button"
              onClick={() => onNavigate('pos')}
              className="text-xs font-semibold text-rose-600 hover:underline cursor-pointer"
            >
              + New Bill
            </button>
          </div>
          {data.sales.length === 0 ? (
            <div className="py-8 px-4 text-center space-y-2.5">
              <p className="text-xs text-slate-500">
                No sales recorded yet. Open <strong className="text-slate-700">VastraDesk POS</strong> and scan{' '}
                <span className="font-mono font-semibold text-slate-700">ALP260</span> to create your first bill.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('pos')}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer transition-colors"
              >
                + Create First Sale Bill
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left min-w-[460px]">
                <thead className="bg-slate-50 text-slate-500 border-b border-[#dde3ec]">
                  <tr>
                    <th className="py-2 px-3">Date</th>
                    <th className="py-2 px-3">Bill #</th>
                    <th className="py-2 px-3">Party</th>
                    <th className="py-2 px-3">Mode</th>
                    <th className="py-2 px-3 text-right">Amount</th>
                    <th className="py-2 px-3 text-right">Edit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {data.sales.slice(0, 5).map((s) => {
                    const cust = getReceiptCustomerDisplay(s);
                    return (
                      <tr key={s.id} className="hover:bg-slate-50">
                        <td className="py-2 px-3 text-slate-600">{formatDateShort(s.saleDate)}</td>
                        <td className="py-2 px-3 font-semibold text-slate-900">#{s.invoiceNo}</td>
                        <td className="py-2 px-3">
                          <span className="font-medium text-slate-800">{cust.primaryLabel}</span>
                          {s.pricingMode === 'WHOLESALE' && (
                            <span className="ml-1.5 text-[10px] font-bold text-amber-700">[WS]</span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-slate-600">{formatPaymentModeLabel(s)}</td>
                        <td className="py-2 px-3 text-right font-bold text-slate-900">
                          {formatInr(s.netTotal)}
                        </td>
                        <td className="py-2 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => onEditSale(s)}
                            title={`Edit Bill #${s.invoiceNo}`}
                            aria-label={`Edit Bill #${s.invoiceNo}`}
                            className="p-1.5 rounded bg-slate-100 hover:bg-sky-100 text-slate-600 hover:text-sky-700 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="bg-white rounded-lg border border-[#dde3ec] overflow-hidden">
          <div className="px-4 py-3 border-b border-[#dde3ec] flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Low Stock Watch</h2>
            <span className="text-xs font-semibold text-rose-600">{lowStockItems.length}</span>
          </div>
          {lowStockItems.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              All items above minimum stock level.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-56 overflow-y-auto">
              {lowStockItems.slice(0, 6).map((item) => (
                <div key={item.id} className="px-4 py-2.5 flex items-center justify-between text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-800 truncate">{item.name}</div>
                    <div className="text-[11px] text-slate-400">
                      {item.barcode} · {item.sizeRange}
                    </div>
                  </div>
                  <span className="font-bold text-rose-600 tabular-nums shrink-0">
                    {item.currentStock} {item.unit}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
