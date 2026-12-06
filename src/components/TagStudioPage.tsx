import React from 'react';
import {
  Check,
  Code,
  Plus,
  Printer,
  RefreshCw,
  Sliders,
  Trash2,
} from 'lucide-react';
import type { AppDataSnapshot, Item, LabelCalibration, ShopSettings } from '../types';
import {
  buildTsplStickerScript,
  DEFAULT_TAG_POLICY_LINES,
  expandTagQueue,
  getResolvedLabelCalibration,
} from '../lib/printLayouts';
import { printBarcodeTags } from '../lib/printerBridge';
import { formatInr } from '../lib/format';
import { GarmentTagCard } from './GarmentTagCard';

interface TagStudioPageProps {
  data: AppDataSnapshot;
  onQueueManualTag: (item: Item, qty: number) => Promise<void>;
  onUpdateQty: (id: string, qty: number) => Promise<void>;
  onRemoveQueueEntry: (id: string) => Promise<void>;
  onMarkPrinted: (ids: string[]) => Promise<void>;
  onClearPrinted: () => Promise<void>;
  onSaveSettings: (settings: ShopSettings) => Promise<void>;
}

export const TagStudioPage: React.FC<TagStudioPageProps> = ({
  data,
  onQueueManualTag,
  onUpdateQty,
  onRemoveQueueEntry,
  onMarkPrinted,
  onClearPrinted,
  onSaveSettings,
}) => {
  const [selectedItemId, setSelectedItemId] = React.useState<string>(data.items[0]?.id ?? '');
  const [manualQty, setManualQty] = React.useState('4');
  const [cal, setCal] = React.useState<LabelCalibration>(() =>
    getResolvedLabelCalibration(data.settings)
  );
  const [printMode, setPrintMode] = React.useState(data.settings.printMode);
  const [previewMode, setPreviewMode] = React.useState<'SINGLE' | 'TWO_UP'>('SINGLE');
  const [showTspl, setShowTspl] = React.useState(false);
  const [printing, setPrinting] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);

  React.useEffect(() => {
    setCal(getResolvedLabelCalibration(data.settings));
    setPrintMode(data.settings.printMode);
  }, [data.settings]);

  const resolvedCal = getResolvedLabelCalibration(data.settings, cal);
  const pendingEntries = data.tagQueue.filter((t) => t.status === 'PENDING');
  const printedEntries = data.tagQueue.filter((t) => t.status === 'PRINTED');
  const expandedPending = expandTagQueue(pendingEntries);

  // Preview sample: either first 2 queued labels or selected item duplicated 2-up
  const previewItem =
    data.items.find((i) => i.id === selectedItemId) ?? data.items[0];
  const previewPair =
    expandedPending.length > 0
      ? expandedPending.slice(0, 2)
      : previewItem
        ? [
            {
              barcode: previewItem.barcode,
              itemName: previewItem.name,
              sizeRange: previewItem.sizeRange,
              retailPrice: previewItem.retailPrice,
              mrp: previewItem.mrp,
            },
            {
              barcode: previewItem.barcode,
              itemName: previewItem.name,
              sizeRange: previewItem.sizeRange,
              retailPrice: previewItem.retailPrice,
              mrp: previewItem.mrp,
            },
          ]
        : [];

  function notify(msg: string) {
    setMessage(msg);
    setTimeout(() => setMessage((m) => (m === msg ? null : m)), 4000);
  }

  async function saveCalibration() {
    await onSaveSettings({
      ...data.settings,
      printMode,
      labelCalibration: resolvedCal,
    });
    notify('Saved 50×38mm garment tag & TSC TE244 settings');
  }

  async function handlePrintAllQueued() {
    if (expandedPending.length === 0) {
      notify('Tag queue is empty. Add items above first.');
      return;
    }
    setPrinting(true);
    try {
      const updatedSettings: ShopSettings = {
        ...data.settings,
        printMode,
        labelCalibration: resolvedCal,
      };
      const res = await printBarcodeTags(expandedPending, updatedSettings, resolvedCal);
      if (res.success) {
        await onMarkPrinted(pendingEntries.map((p) => p.id));
        notify(`Sent ${expandedPending.length} tags (${Math.ceil(expandedPending.length / 2)} rows) to ${updatedSettings.printerName}`);
      } else {
        notify(`Print error: ${res.failureReason || 'Unknown printer error'}`);
      }
    } finally {
      setPrinting(false);
    }
  }

  async function handleTestOneRow() {
    if (previewPair.length === 0) return;
    setPrinting(true);
    try {
      const updatedSettings: ShopSettings = {
        ...data.settings,
        printMode,
        labelCalibration: resolvedCal,
      };
      const res = await printBarcodeTags(previewPair, updatedSettings, resolvedCal);
      notify(
        res.success
          ? `Test row (2 tags) sent to ${updatedSettings.printerName}`
          : `Print error: ${res.failureReason || 'Check printer connection'}`
      );
    } finally {
      setPrinting(false);
    }
  }

  const tsplPreview = React.useMemo(
    () =>
      buildTsplStickerScript(
        expandedPending.length > 0 ? expandedPending.slice(0, 4) : previewPair,
        { ...data.settings, printMode, labelCalibration: resolvedCal },
        resolvedCal
      ),
    [expandedPending, previewPair, data.settings, printMode, resolvedCal]
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-bold text-slate-900">
          Tag Studio — 50×38mm Garment Stickers (2-Up TSC TE244)
        </h1>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={printing || previewPair.length === 0}
            onClick={() => void handleTestOneRow()}
            className="px-3.5 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
          >
            Test Print 1 Row (2 Tags)
          </button>
          <button
            type="button"
            disabled={printing || expandedPending.length === 0}
            onClick={() => void handlePrintAllQueued()}
            className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-xs font-extrabold flex items-center gap-1.5 shadow cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            Print All Queued ({expandedPending.length} Tags)
          </button>
        </div>
      </div>

      {message && (
        <div className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium">
          {message}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left Columns: Add to Queue + Pending Batch List */}
        <div className="lg:col-span-7 space-y-4">
          {/* Quick Queue Picker */}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const item = data.items.find((i) => i.id === selectedItemId);
              if (!item) return;
              await onQueueManualTag(item, Math.max(1, Number(manualQty) || 1));
              notify(`Added ${manualQty} tags for ${item.barcode}`);
            }}
            className="bg-white rounded-xl border border-slate-200 p-4 flex flex-wrap items-end gap-3"
          >
            <div className="flex-1 min-w-[200px]">
              <label htmlFor="tag-item-select" className="block text-xs font-semibold text-slate-600 mb-1">
                Select Garment Item to Queue
              </label>
              <select
                id="tag-item-select"
                value={selectedItemId}
                onChange={(e) => setSelectedItemId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-semibold bg-white"
              >
                {data.items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.barcode} — {i.name} ({i.sizeRange}) · MRP {formatInr(i.mrp || i.retailPrice)}
                  </option>
                ))}
              </select>
            </div>
            <div className="w-24">
              <label htmlFor="tag-qty-input" className="block text-xs font-semibold text-slate-600 mb-1">
                Qty
              </label>
              <input
                id="tag-qty-input"
                type="number"
                min="1"
                value={manualQty}
                onChange={(e) => setManualQty(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs font-bold"
              />
            </div>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-4 h-4" /> Queue Tags
            </button>
          </form>

          {/* Pending Queue Table */}
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-800">
                Pending Print Queue ({expandedPending.length} stickers /{' '}
                {Math.ceil(expandedPending.length / 2)} rows on 2-up roll)
              </h2>
              {printedEntries.length > 0 && (
                <button
                  type="button"
                  onClick={() => void onClearPrinted()}
                  className="text-xs text-slate-500 hover:text-slate-800 flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" /> Clear Printed History ({printedEntries.length})
                </button>
              )}
            </div>

            {pendingEntries.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">
                No tags pending. Queue tags above, from the Items list, or right after entering a Purchase Bill!
              </div>
            ) : (
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-3">Barcode</th>
                    <th className="py-2 px-3">Item Name</th>
                    <th className="py-2 px-3">Size</th>
                    <th className="py-2 px-3 text-right">MRP</th>
                    <th className="py-2 px-3 w-28 text-center">Sticker Qty</th>
                    <th className="py-2 px-3 text-right">Remove</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pendingEntries.map((entry) => (
                    <tr key={entry.id}>
                      <td className="py-2 px-3 font-mono font-bold">{entry.barcode}</td>
                      <td className="py-2 px-3 font-semibold">{entry.itemName}</td>
                      <td className="py-2 px-3">{entry.sizeRange}</td>
                      <td className="py-2 px-3 text-right font-bold">
                        {formatInr(entry.mrp || entry.retailPrice)}
                      </td>
                      <td className="py-1.5 px-3 text-center">
                        <input
                          type="number"
                          min="1"
                          aria-label={`Quantity for ${entry.itemName}`}
                          value={entry.qtyToPrint}
                          onChange={(e) =>
                            void onUpdateQty(entry.id, Math.max(1, Number(e.target.value) || 1))
                          }
                          className="w-16 text-center py-1 rounded border border-slate-300 font-bold"
                        />
                      </td>
                      <td className="py-2 px-3 text-right">
                        <button
                          type="button"
                          aria-label={`Remove ${entry.itemName}`}
                          onClick={() => void onRemoveQueueEntry(entry.id)}
                          className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* Right Columns: Live Garment Tag Preview + Calibration Controls */}
        <div className="lg:col-span-5 space-y-4">
          {/* Live Sticker Design Preview */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-800">Garment Sticker Preview</h2>
                <span className="text-[11px] font-mono text-slate-500">
                  {resolvedCal.labelWidthMm}×{resolvedCal.labelHeightMm}mm (2&quot; × 1.5&quot;)
                </span>
              </div>
              <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setPreviewMode('SINGLE')}
                  className={`px-2.5 py-1 cursor-pointer ${
                    previewMode === 'SINGLE'
                      ? 'bg-slate-900 text-white'
                      : 'bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  1× Zoom
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('TWO_UP')}
                  className={`px-2.5 py-1 cursor-pointer border-l border-slate-300 ${
                    previewMode === 'TWO_UP'
                      ? 'bg-slate-900 text-white'
                      : 'bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  2-Up Roll
                </button>
              </div>
            </div>

            <div className="bg-slate-200/80 p-3.5 rounded-lg flex justify-center">
              {previewMode === 'SINGLE' ? (
                <div className="w-full max-w-[330px]">
                  {previewPair[0] ? (
                    <GarmentTagCard
                      tag={previewPair[0]}
                      settings={data.settings}
                      calibration={resolvedCal}
                      size="large"
                    />
                  ) : (
                    <div className="bg-white/60 border border-dashed border-slate-300 rounded aspect-[50/38]" />
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2 w-full max-w-[380px]">
                  {[0, 1].map((col) => {
                    const tag = previewPair[col];
                    if (!tag) {
                      return (
                        <div
                          key={col}
                          className="bg-white/60 border border-dashed border-slate-300 rounded aspect-[50/38]"
                        />
                      );
                    }
                    return (
                      <GarmentTagCard
                        key={col}
                        tag={tag}
                        settings={data.settings}
                        calibration={resolvedCal}
                        size="compact"
                      />
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => setShowTspl((v) => !v)}
                className="text-xs font-semibold text-sky-600 hover:underline flex items-center gap-1 cursor-pointer"
              >
                <Code className="w-3.5 h-3.5" /> {showTspl ? 'Hide TSPL-EZ' : 'Inspect TSPL-EZ Commands'}
              </button>
              <span className="text-[11px] text-slate-500">Printer: {data.settings.printerName}</span>
            </div>

            {showTspl && (
              <pre className="p-2.5 rounded-lg bg-slate-900 text-emerald-300 text-[10px] font-mono overflow-x-auto max-h-40">
                {tsplPreview}
              </pre>
            )}
          </div>

          {/* Calibration & Policy Lines Panel */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Sliders className="w-4 h-4 text-sky-600" />
              <h2 className="text-sm font-bold text-slate-800">TSC TE244 Calibration & Tag Lines</h2>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Print Engine Mode
              </label>
              <div className="grid grid-cols-2 gap-2">
                {(['DRIVER', 'TSPL'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPrintMode(m)}
                    className={`py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                      printMode === m
                        ? 'bg-slate-900 border-slate-900 text-white'
                        : 'bg-slate-50 border-slate-300 text-slate-700'
                    }`}
                  >
                    {m === 'DRIVER' ? 'Windows Driver (₹)' : 'Raw TSPL-EZ (Fast)'}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <label className="block text-[11px] text-slate-500">Label W (mm)</label>
                <input
                  type="number"
                  step="0.5"
                  value={resolvedCal.labelWidthMm}
                  onChange={(e) => setCal({ ...resolvedCal, labelWidthMm: Number(e.target.value) })}
                  className="w-full px-2 py-1 rounded border border-slate-300 font-semibold"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500">Label H (mm)</label>
                <input
                  type="number"
                  step="0.5"
                  value={resolvedCal.labelHeightMm}
                  onChange={(e) => setCal({ ...resolvedCal, labelHeightMm: Number(e.target.value) })}
                  className="w-full px-2 py-1 rounded border border-slate-300 font-semibold"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500">Center Gap (mm)</label>
                <input
                  type="number"
                  step="0.5"
                  value={resolvedCal.colGapMm}
                  onChange={(e) => setCal({ ...resolvedCal, colGapMm: Number(e.target.value) })}
                  className="w-full px-2 py-1 rounded border border-slate-300 font-semibold"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500">Row Gap (mm)</label>
                <input
                  type="number"
                  step="0.5"
                  value={resolvedCal.rowGapMm}
                  onChange={(e) => setCal({ ...resolvedCal, rowGapMm: Number(e.target.value) })}
                  className="w-full px-2 py-1 rounded border border-slate-300 font-semibold"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500">Offset X (mm)</label>
                <input
                  type="number"
                  step="0.5"
                  value={resolvedCal.offsetXmm}
                  onChange={(e) => setCal({ ...resolvedCal, offsetXmm: Number(e.target.value) })}
                  className="w-full px-2 py-1 rounded border border-slate-300 font-semibold"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500">Offset Y (mm)</label>
                <input
                  type="number"
                  step="0.5"
                  value={resolvedCal.offsetYmm}
                  onChange={(e) => setCal({ ...resolvedCal, offsetYmm: Number(e.target.value) })}
                  className="w-full px-2 py-1 rounded border border-slate-300 font-semibold"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-3 text-xs pt-1">
              <label className="flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={resolvedCal.showShopName}
                  onChange={(e) => setCal({ ...resolvedCal, showShopName: e.target.checked })}
                />
                Shop Name
              </label>
              <label className="flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={resolvedCal.showSize}
                  onChange={(e) => setCal({ ...resolvedCal, showSize: e.target.checked })}
                />
                Size
              </label>
              <label className="flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={resolvedCal.showMrp}
                  onChange={(e) => setCal({ ...resolvedCal, showMrp: e.target.checked })}
                />
                MRP Label
              </label>
              <label className="flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={resolvedCal.showPolicyLines}
                  onChange={(e) => setCal({ ...resolvedCal, showPolicyLines: e.target.checked })}
                />
                Policy Lines
              </label>
            </div>

            {resolvedCal.showPolicyLines && (
              <div className="space-y-1.5 border-t border-slate-100 pt-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-slate-600">
                    Underlined Policy Lines
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setCal({
                        ...resolvedCal,
                        policyLine1: DEFAULT_TAG_POLICY_LINES.policyLine1,
                        policyLine2: DEFAULT_TAG_POLICY_LINES.policyLine2,
                        policyLine3: DEFAULT_TAG_POLICY_LINES.policyLine3,
                      })
                    }
                    className="text-[10px] font-semibold text-sky-600 hover:underline cursor-pointer"
                  >
                    Reset Default
                  </button>
                </div>
                <input
                  type="text"
                  aria-label="Policy line 1"
                  value={resolvedCal.policyLine1}
                  onChange={(e) => setCal({ ...resolvedCal, policyLine1: e.target.value })}
                  className="w-full px-2.5 py-1 rounded border border-slate-300 font-semibold uppercase text-[11px]"
                />
                <input
                  type="text"
                  aria-label="Policy line 2"
                  value={resolvedCal.policyLine2}
                  onChange={(e) => setCal({ ...resolvedCal, policyLine2: e.target.value })}
                  className="w-full px-2.5 py-1 rounded border border-slate-300 font-semibold uppercase text-[11px]"
                />
                <input
                  type="text"
                  aria-label="Policy line 3"
                  value={resolvedCal.policyLine3}
                  onChange={(e) => setCal({ ...resolvedCal, policyLine3: e.target.value })}
                  className="w-full px-2.5 py-1 rounded border border-slate-300 font-semibold uppercase text-[11px]"
                />
              </div>
            )}

            <button
              type="button"
              onClick={() => void saveCalibration()}
              className="w-full py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" /> Save Calibration
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
