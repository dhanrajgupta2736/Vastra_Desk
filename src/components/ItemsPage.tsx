import React from 'react';
import {
  Download,
  Edit2,
  PackagePlus,
  Plus,
  Search,
  SlidersHorizontal,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { AppDataSnapshot, DiscountType, Item } from '../types';
import { exportItemsToExcel, parseVyaparItemExcel } from '../lib/excel';
import { computeStockAdjustment } from '../lib/calculations';
import { formatInr } from '../lib/format';
import { generateBarcodeAffixes, generateCostEncodedBarcode } from '../lib/printLayouts';

interface ItemsPageProps {
  data: AppDataSnapshot;
  onSaveItem: (
    item: Omit<Item, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
  ) => Promise<Item>;
  onDeleteItem: (id: string) => Promise<void>;
  onBulkImport: (
    rows: Array<Omit<Item, 'id' | 'createdAt' | 'updatedAt'>>
  ) => Promise<{ added: number; updated: number }>;
  onQueueTags: (item: Item, qty: number) => Promise<void>;
}

const SIZE_PRESETS = ['22-32', '34-38', 'M-XXL', 'FREE SIZE', 'S-XL', '36-44'];

const EMPTY_FORM = {
  id: undefined as string | undefined,
  barcode: '',
  name: '',
  category: 'NIGHTY',
  sizeRange: 'M-XXL',
  unit: 'PCS',
  retailPrice: '',
  defaultDiscountValue: '0',
  defaultDiscountType: 'PERCENT' as DiscountType,
  wholesalePrice: '',
  purchasePrice: '',
  mrp: '',
  currentStock: '0',
  minStockAlert: '5',
};

export const ItemsPage: React.FC<ItemsPageProps> = ({
  data,
  onSaveItem,
  onDeleteItem,
  onBulkImport,
  onQueueTags,
}) => {
  const [search, setSearch] = React.useState('');
  const [categoryFilter, setCategoryFilter] = React.useState('ALL');
  const [sizeFilter, setSizeFilter] = React.useState('ALL');
  const [lowStockOnly, setLowStockOnly] = React.useState(false);

  const [modalOpen, setModalOpen] = React.useState(false);
  const [form, setForm] = React.useState(EMPTY_FORM);
  const [barcodeAffixes, setBarcodeAffixes] = React.useState(() => generateBarcodeAffixes());
  const [barcodeTouched, setBarcodeTouched] = React.useState(false);
  const [formError, setFormError] = React.useState('');
  const [saving, setSaving] = React.useState(false);

  const [tagModalItem, setTagModalItem] = React.useState<Item | null>(null);
  const [tagQty, setTagQty] = React.useState('10');
  const [adjustItem, setAdjustItem] = React.useState<Item | null>(null);
  const [adjustType, setAdjustType] = React.useState<'ADD' | 'REDUCE'>('ADD');
  const [adjustDate, setAdjustDate] = React.useState(() => new Date().toISOString().slice(0, 10));
  const [adjustQty, setAdjustQty] = React.useState('');
  const [adjustPrice, setAdjustPrice] = React.useState('');
  const [adjustDetails, setAdjustDetails] = React.useState('');
  const [adjustError, setAdjustError] = React.useState('');
  const [adjustSaving, setAdjustSaving] = React.useState(false);
  const [statusMsg, setStatusMsg] = React.useState<string | null>(null);

  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const categories = Array.from(new Set(data.items.map((i) => i.category).filter(Boolean))).sort();
  const sizes = Array.from(new Set(data.items.map((i) => i.sizeRange).filter(Boolean))).sort();

  const filtered = data.items.filter((i) => {
    const q = search.trim().toLowerCase();
    const matchSearch =
      !q ||
      i.name.toLowerCase().includes(q) ||
      i.barcode.toLowerCase().includes(q) ||
      i.category.toLowerCase().includes(q);
    const matchCat = categoryFilter === 'ALL' || i.category === categoryFilter;
    const matchSize = sizeFilter === 'ALL' || i.sizeRange === sizeFilter;
    const matchLow = !lowStockOnly || i.currentStock <= i.minStockAlert;
    return matchSearch && matchCat && matchSize && matchLow;
  });

  function notify(msg: string) {
    setStatusMsg(msg);
    setTimeout(() => setStatusMsg((c) => (c === msg ? null : c)), 3500);
  }

  function getOtherBarcodes(excludeId?: string): string[] {
    return data.items.filter((i) => i.id !== excludeId).map((i) => i.barcode);
  }

  function openNewModal() {
    const freshAffixes = generateBarcodeAffixes();
    setBarcodeAffixes(freshAffixes);
    setBarcodeTouched(false);
    setForm({
      ...EMPTY_FORM,
      barcode: generateCostEncodedBarcode(0, getOtherBarcodes(), freshAffixes),
    });
    setFormError('');
    setModalOpen(true);
  }

  function openEditModal(item: Item) {
    setBarcodeAffixes(generateBarcodeAffixes());
    setBarcodeTouched(true);
    setForm({
      id: item.id,
      barcode: item.barcode,
      name: item.name,
      category: item.category,
      sizeRange: item.sizeRange,
      unit: item.unit,
      retailPrice: String(item.retailPrice),
      defaultDiscountValue: String(item.defaultDiscountValue),
      defaultDiscountType: item.defaultDiscountType,
      wholesalePrice: String(item.wholesalePrice),
      purchasePrice: String(item.purchasePrice),
      mrp: String(item.mrp),
      currentStock: String(item.currentStock),
      minStockAlert: String(item.minStockAlert),
    });
    setFormError('');
    setModalOpen(true);
  }

  function openAdjustModal(item: Item) {
    setAdjustItem(item);
    setAdjustType('ADD');
    setAdjustDate(new Date().toISOString().slice(0, 10));
    setAdjustQty('');
    setAdjustPrice(item.purchasePrice > 0 ? String(item.purchasePrice) : '');
    setAdjustDetails('');
    setAdjustError('');
  }

  async function handleAdjustSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!adjustItem) return;
    setAdjustError('');
    const qty = Number(adjustQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      setAdjustError('Enter a valid quantity greater than 0.');
      return;
    }
    const nextStock = computeStockAdjustment(adjustItem.currentStock, adjustType, qty);

    setAdjustSaving(true);
    try {
      await onSaveItem({
        id: adjustItem.id,
        barcode: adjustItem.barcode,
        name: adjustItem.name,
        category: adjustItem.category,
        sizeRange: adjustItem.sizeRange,
        unit: adjustItem.unit,
        retailPrice: adjustItem.retailPrice,
        defaultDiscountValue: adjustItem.defaultDiscountValue,
        defaultDiscountType: adjustItem.defaultDiscountType,
        wholesalePrice: adjustItem.wholesalePrice,
        purchasePrice: adjustItem.purchasePrice,
        mrp: adjustItem.mrp,
        currentStock: nextStock,
        minStockAlert: adjustItem.minStockAlert,
        taxRate: adjustItem.taxRate,
        isActive: adjustItem.isActive,
      });
      const noteText = adjustDetails.trim();
      notify(
        `${adjustItem.name}: ${adjustType === 'ADD' ? '+' : '-'}${qty} ${adjustItem.unit} → Stock ${nextStock} ${adjustItem.unit}${noteText ? ` (${noteText})` : ''}`
      );
      setAdjustItem(null);
    } catch (err) {
      setAdjustError(err instanceof Error ? err.message : 'Failed to adjust stock');
    } finally {
      setAdjustSaving(false);
    }
  }

  async function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError('');
    if (!form.name.trim() || !form.barcode.trim()) {
      setFormError('Item Name and Barcode are required.');
      return;
    }
    const cleanBarcode = form.barcode.trim().toUpperCase();
    if (data.items.some((i) => i.id !== form.id && i.barcode.trim().toUpperCase() === cleanBarcode)) {
      setFormError(
        `Barcode "${cleanBarcode}" is already used by another item. Click "New Code" for a unique barcode.`
      );
      return;
    }
    setSaving(true);
    try {
      await onSaveItem({
        id: form.id,
        barcode: cleanBarcode,
        name: form.name.trim(),
        category: form.category.trim().toUpperCase() || 'GENERAL',
        sizeRange: form.sizeRange.trim().toUpperCase() || 'FREE SIZE',
        unit: form.unit.trim().toUpperCase() || 'PCS',
        retailPrice: Number(form.retailPrice) || 0,
        defaultDiscountValue: Number(form.defaultDiscountValue) || 0,
        defaultDiscountType: form.defaultDiscountType,
        wholesalePrice: Number(form.wholesalePrice) || 0,
        purchasePrice: Number(form.purchasePrice) || 0,
        mrp: Number(form.mrp) || Number(form.retailPrice) || 0,
        currentStock: Number(form.currentStock) || 0,
        minStockAlert: Number(form.minStockAlert) || 0,
        taxRate: 0,
        isActive: true,
      });
      setModalOpen(false);
      notify(form.id ? 'Item updated' : 'New garment item added');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save item');
    } finally {
      setSaving(false);
    }
  }

  async function handleExcelUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = await parseVyaparItemExcel(file);
      if (parsed.length === 0) {
        notify('No valid item rows found in Excel file.');
        return;
      }
      const res = await onBulkImport(parsed);
      notify(`Imported ${res.added} new items, updated ${res.updated} existing items.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Excel import failed');
    } finally {
      e.target.value = '';
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-bold text-slate-900">Items & Stock</h1>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={handleExcelUpload}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-3 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" /> Import Vyapar Excel
          </button>
          <button
            type="button"
            onClick={() => exportItemsToExcel(data.items)}
            className="px-3 py-2 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export Excel
          </button>
          <button
            type="button"
            onClick={openNewModal}
            className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Add Item
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium">
          {statusMsg}
        </div>
      )}

      {/* Filter Bar */}
      <div className="bg-white rounded-lg border border-[#dde3ec] p-3 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search barcode (ALP260), item name, category..."
            className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-300 text-xs"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-medium bg-white"
        >
          <option value="ALL">All Categories</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <select
          value={sizeFilter}
          onChange={(e) => setSizeFilter(e.target.value)}
          className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-medium bg-white"
        >
          <option value="ALL">All Sizes</option>
          {sizes.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={lowStockOnly}
            onChange={(e) => setLowStockOnly(e.target.checked)}
          />
          Low Stock Only
        </label>
      </div>

      {/* Mobile Garment Cards (Thumb-Friendly, Zero Crushed Columns) */}
      <div className="md:hidden bg-white rounded-lg border border-[#dde3ec] divide-y divide-slate-100 overflow-hidden">
        {filtered.length === 0 ? (
          <div className="py-12 px-4 text-center text-xs text-slate-400">
            No matching garment items found.
          </div>
        ) : (
          filtered.map((item) => {
            const low = item.currentStock <= item.minStockAlert;
            return (
              <div key={item.id} className="p-3.5 space-y-2.5 tabular-nums">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900 leading-snug">{item.name}</div>
                    <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      <span className="font-mono font-semibold text-slate-700">{item.barcode}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-slate-700 whitespace-nowrap">
                        Size {item.sizeRange}
                      </span>
                    </div>
                  </div>
                  <div
                    className={`text-xs font-bold whitespace-nowrap shrink-0 ${
                      low ? 'text-rose-600' : 'text-emerald-700'
                    }`}
                  >
                    {item.currentStock} {item.unit}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 text-xs">
                  <div>
                    <div className="text-[11px] text-slate-500">Retail</div>
                    <div className="font-bold text-slate-900">
                      {formatInr(item.retailPrice)}
                      {item.defaultDiscountValue > 0 && (
                        <span className="ml-1 text-[10px] font-semibold text-emerald-700">
                          -{item.defaultDiscountValue}
                          {item.defaultDiscountType === 'PERCENT' ? '%' : '₹'}
                        </span>
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Wholesale</div>
                    <div className="font-bold text-amber-800">
                      {item.wholesalePrice > 0 ? formatInr(item.wholesalePrice) : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Purchase</div>
                    <div className="font-semibold text-slate-700">
                      {formatInr(item.purchasePrice)}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => openAdjustModal(item)}
                    className="min-h-[40px] px-2.5 rounded-md border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" /> Adjust
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTagModalItem(item);
                      setTagQty(String(Math.max(2, Math.round(item.currentStock || 2))));
                    }}
                    className="min-h-[40px] px-2.5 rounded-md border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Tag className="w-3.5 h-3.5" /> Tags
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditModal(item)}
                    className="min-h-[40px] px-2.5 rounded-md border border-sky-200 bg-sky-50 hover:bg-sky-100 text-sky-800 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Edit2 className="w-3.5 h-3.5" /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (confirm(`Delete "${item.name}"?`)) {
                        void onDeleteItem(item.id);
                      }
                    }}
                    className="min-h-[40px] px-2.5 rounded-md border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Desktop Items Table */}
      <div className="hidden md:block bg-white rounded-lg border border-[#dde3ec] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left tabular-nums">
            <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3">Barcode</th>
                <th className="py-2.5 px-3">Item Name</th>
                <th className="py-2.5 px-3">Category</th>
                <th className="py-2.5 px-3">Size Range</th>
                <th className="py-2.5 px-3 text-right">Retail (Disc)</th>
                <th className="py-2.5 px-3 text-right">Wholesale</th>
                <th className="py-2.5 px-3 text-right">Purchase</th>
                <th className="py-2.5 px-3 text-right">Stock</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-400">
                    No matching garment items found.
                  </td>
                </tr>
              ) : (
                filtered.map((item) => {
                  const low = item.currentStock <= item.minStockAlert;
                  return (
                    <tr key={item.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-2.5 px-3 font-mono font-bold text-slate-700 whitespace-nowrap">
                        {item.barcode}
                      </td>
                      <td className="py-2.5 px-3 font-bold text-slate-900">{item.name}</td>
                      <td className="py-2.5 px-3 text-slate-600">{item.category}</td>
                      <td className="py-2.5 px-3 font-semibold text-slate-700 whitespace-nowrap">
                        {item.sizeRange}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <span className="font-semibold text-slate-900">
                          {formatInr(item.retailPrice)}
                        </span>
                        {item.defaultDiscountValue > 0 && (
                          <span className="block text-[10px] font-semibold text-emerald-700">
                            -{item.defaultDiscountValue}
                            {item.defaultDiscountType === 'PERCENT' ? '%' : '₹'}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-semibold text-amber-800 whitespace-nowrap">
                        {item.wholesalePrice > 0 ? formatInr(item.wholesalePrice) : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right text-slate-600 whitespace-nowrap">
                        {formatInr(item.purchasePrice)}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openAdjustModal(item)}
                          title="Click to adjust stock"
                          className={`font-bold hover:underline cursor-pointer ${
                            low ? 'text-rose-600' : 'text-emerald-700'
                          }`}
                        >
                          {item.currentStock} {item.unit}
                        </button>
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openAdjustModal(item)}
                            title="Adjust Stock (Add / Reduce)"
                            aria-label={`Adjust stock for ${item.name}`}
                            className="px-2 py-1 rounded bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-700 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            <SlidersHorizontal className="w-3 h-3" /> Adjust
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setTagModalItem(item);
                              setTagQty(String(Math.max(2, Math.round(item.currentStock || 2))));
                            }}
                            title="Queue 4-inch Barcode Tags"
                            aria-label={`Queue tags for ${item.name}`}
                            className="p-1.5 rounded bg-amber-50 hover:bg-amber-100 text-amber-700 cursor-pointer transition-colors"
                          >
                            <Tag className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(item)}
                            title="Edit Item"
                            aria-label={`Edit ${item.name}`}
                            className="p-1.5 rounded bg-sky-50 hover:bg-sky-100 text-sky-700 cursor-pointer transition-colors"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (confirm(`Delete "${item.name}"?`)) {
                                void onDeleteItem(item.id);
                              }
                            }}
                            title="Delete Item"
                            aria-label={`Delete ${item.name}`}
                            className="p-1.5 rounded bg-rose-50 hover:bg-rose-100 text-rose-700 cursor-pointer transition-colors"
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

      {/* Add / Edit Item Modal (matches Screenshot 4 structure + Size Ranges) */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <form
            onSubmit={handleFormSubmit}
            className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[92vh] overflow-y-auto p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <PackagePlus className="w-5 h-5 text-sky-600" />
                <h2 className="text-base font-bold text-slate-900">
                  {form.id ? 'Edit Garment Item' : 'Add New Garment Item'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
                {formError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Item Name *
                </label>
                <input
                  required
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. ALPHINE NIGHTY"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-semibold"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Barcode / Item Code *
                </label>
                <div className="flex gap-1.5">
                  <input
                    required
                    type="text"
                    value={form.barcode}
                    onChange={(e) => {
                      setBarcodeTouched(true);
                      setForm({ ...form, barcode: e.target.value });
                    }}
                    placeholder="e.g. 47260819"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-mono font-bold uppercase"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const nextAffixes = generateBarcodeAffixes();
                      setBarcodeAffixes(nextAffixes);
                      setBarcodeTouched(false);
                      setForm((prev) => ({
                        ...prev,
                        barcode: generateCostEncodedBarcode(
                          Number(prev.purchasePrice) || 0,
                          getOtherBarcodes(prev.id),
                          nextAffixes
                        ),
                      }));
                    }}
                    title="Generate unique barcode hiding purchase price"
                    className="px-2.5 py-2 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-[11px] font-bold text-slate-700 whitespace-nowrap cursor-pointer shrink-0"
                  >
                    New Code
                  </button>
                </div>
                <p className="text-[10px] text-slate-400 mt-0.5">
                  Format: [2 random] + Purchase Price + [3 random] (unique per item)
                </p>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Category</label>
                <input
                  type="text"
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                  placeholder="e.g. NIGHTY, KURTI, KIDS WEAR"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm uppercase"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Unit</label>
                <select
                  value={form.unit}
                  onChange={(e) => setForm({ ...form, unit: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                >
                  <option value="PCS">PCS</option>
                  <option value="SET">SET</option>
                  <option value="DOZ">DOZ</option>
                  <option value="BOX">BOX</option>
                  <option value="MTR">MTR</option>
                </select>
              </div>
            </div>

            {/* Garment Size Range Selector */}
            <div className="bg-slate-50 rounded-xl p-3 border border-slate-200">
              <label className="block text-xs font-bold text-slate-700 mb-2">
                Size Range (Option 1 — No Colour Variants)
              </label>
              <div className="flex flex-wrap gap-2 mb-2">
                {SIZE_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setForm({ ...form, sizeRange: preset })}
                    className={`px-3 py-1 rounded-lg text-xs font-bold border cursor-pointer ${
                      form.sizeRange === preset
                        ? 'bg-sky-600 border-sky-600 text-white'
                        : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={form.sizeRange}
                onChange={(e) => setForm({ ...form, sizeRange: e.target.value })}
                placeholder="Or type custom size / range..."
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 text-xs bg-white uppercase"
              />
            </div>

            {/* Pricing Grid (Retail + Discount + Wholesale + Purchase + MRP) */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-slate-200 pt-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Retail Sale Price (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={form.retailPrice}
                  onChange={(e) => setForm({ ...form, retailPrice: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-bold"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Disc. on Sale Price
                </label>
                <div className="flex">
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={form.defaultDiscountValue}
                    onChange={(e) => setForm({ ...form, defaultDiscountValue: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-l-lg border border-slate-300 text-sm"
                  />
                  <select
                    value={form.defaultDiscountType}
                    onChange={(e) =>
                      setForm({ ...form, defaultDiscountType: e.target.value as DiscountType })
                    }
                    className="px-2 py-2 rounded-r-lg border border-l-0 border-slate-300 text-xs bg-slate-50 font-semibold"
                  >
                    <option value="PERCENT">%</option>
                    <option value="FLAT">₹</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-amber-800 mb-1">
                  Wholesale Price (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={form.wholesalePrice}
                  onChange={(e) => setForm({ ...form, wholesalePrice: e.target.value })}
                  placeholder="Auto on WS mobile"
                  className="w-full px-3 py-2 rounded-lg border border-amber-300 bg-amber-50/40 text-sm font-bold"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Purchase Price (₹)
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="any"
                  value={form.purchasePrice}
                  onChange={(e) => {
                    const nextPur = e.target.value;
                    setForm((prev) => ({
                      ...prev,
                      purchasePrice: nextPur,
                      ...(!prev.id && !barcodeTouched
                        ? {
                            barcode: generateCostEncodedBarcode(
                              Number(nextPur) || 0,
                              getOtherBarcodes(prev.id),
                              barcodeAffixes
                            ),
                          }
                        : {}),
                    }));
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  MRP (Tag Display)
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={form.mrp}
                  onChange={(e) => setForm({ ...form, mrp: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Stock</label>
                  <input
                    type="number"
                    step="any"
                    value={form.currentStock}
                    onChange={(e) => setForm({ ...form, currentStock: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-sm font-bold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Low Alert
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={form.minStockAlert}
                    onChange={(e) => setForm({ ...form, minStockAlert: e.target.value })}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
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
                {saving ? 'Saving...' : form.id ? 'Update Item' : 'Save Item'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Vyapar-style Stock Adjustment Modal (No Bills Needed) */}
      {adjustItem && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <form
            onSubmit={handleAdjustSubmit}
            className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-xl p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="text-base font-bold text-slate-900">Stock Adjustment</h2>
                <div className="inline-flex items-center gap-2 text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setAdjustType('ADD')}
                    className={`cursor-pointer ${
                      adjustType === 'ADD' ? 'text-sky-600 font-bold' : 'text-slate-400'
                    }`}
                  >
                    Add Stock
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={adjustType === 'REDUCE'}
                    aria-label="Toggle Add or Reduce Stock"
                    onClick={() => setAdjustType((t) => (t === 'ADD' ? 'REDUCE' : 'ADD'))}
                    className={`w-10 h-5 rounded-full p-0.5 transition-colors cursor-pointer flex items-center ${
                      adjustType === 'REDUCE' ? 'bg-rose-600 justify-end' : 'bg-sky-600 justify-start'
                    }`}
                  >
                    <span className="w-4 h-4 rounded-full bg-white shadow-xs" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setAdjustType('REDUCE')}
                    className={`cursor-pointer ${
                      adjustType === 'REDUCE' ? 'text-rose-600 font-bold' : 'text-slate-400'
                    }`}
                  >
                    Reduce Stock
                  </button>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAdjustItem(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {adjustError && (
              <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
                {adjustError}
              </div>
            )}

            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <div className="text-[11px] font-semibold text-slate-500">Item Name</div>
                <div className="text-sm font-bold text-slate-900 mt-0.5">{adjustItem.name}</div>
                <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                  Code <span className="font-mono font-semibold">{adjustItem.barcode}</span> · Current:{' '}
                  <b className="text-slate-800">
                    {adjustItem.currentStock} {adjustItem.unit}
                  </b>
                  {Number(adjustQty) > 0 && (
                    <>
                      {' '}
                      → New:{' '}
                      <b
                        className={
                          adjustType === 'ADD' ? 'text-emerald-700' : 'text-rose-700'
                        }
                      >
                        {computeStockAdjustment(
                          adjustItem.currentStock,
                          adjustType,
                          Number(adjustQty)
                        )}{' '}
                        {adjustItem.unit}
                      </b>
                    </>
                  )}
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                  Adjustment Date
                </label>
                <input
                  type="date"
                  value={adjustDate}
                  onChange={(e) => setAdjustDate(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold bg-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-start">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Total Qty *
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    autoFocus
                    required
                    type="number"
                    min="0.01"
                    step="any"
                    value={adjustQty}
                    onChange={(e) => setAdjustQty(e.target.value)}
                    placeholder="0"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-bold tabular-nums"
                  />
                  <span className="text-xs font-semibold text-slate-500 shrink-0">
                    {adjustItem.unit}
                  </span>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  At Price (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={adjustPrice}
                  onChange={(e) => setAdjustPrice(e.target.value)}
                  placeholder="At Price"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Details
                </label>
                <input
                  type="text"
                  value={adjustDetails}
                  onChange={(e) => setAdjustDetails(e.target.value)}
                  placeholder="Reason / Note (optional)"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setAdjustItem(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={adjustSaving}
                className={`px-6 py-2 rounded-lg text-white text-xs font-bold cursor-pointer disabled:opacity-50 ${
                  adjustType === 'REDUCE'
                    ? 'bg-rose-600 hover:bg-rose-500'
                    : 'bg-sky-600 hover:bg-sky-500'
                }`}
              >
                {adjustSaving ? 'Saving...' : 'Save'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Queue Barcode Tags Modal */}
      {tagModalItem && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const qty = Math.max(1, Math.round(Number(tagQty) || 1));
              await onQueueTags(tagModalItem, qty);
              notify(`Queued ${qty} tags for ${tagModalItem.barcode} in Tag Studio`);
              setTagModalItem(null);
            }}
            className="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-sm p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Queue 4&quot; Garment Tags</h3>
              <button
                type="button"
                onClick={() => setTagModalItem(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-slate-600">
              <b>{tagModalItem.name}</b> ({tagModalItem.barcode}) • Size {tagModalItem.sizeRange}
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Number of Sticker Tags to Queue
              </label>
              <input
                autoFocus
                type="number"
                min="1"
                value={tagQty}
                onChange={(e) => setTagQty(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-bold"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setTagModalItem(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg bg-amber-500 text-slate-950 text-xs font-bold cursor-pointer"
              >
                Add to Tag Queue
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
