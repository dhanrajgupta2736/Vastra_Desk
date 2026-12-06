import React from 'react';
import {
  ArrowLeftRight,
  CheckCircle2,
  MessageCircle,
  Plus,
  Search,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  AppDataSnapshot,
  DiscountType,
  Item,
  Party,
  PaymentMode,
  PaymentSplitEntry,
  PosBillTab,
  PosCartLine,
  PricingMode,
  Sale,
} from '../types';
import {
  applyPricingModeToLines,
  computeBillSummary,
  computeLineTotals,
  resolvePriceForMode,
  round2,
  shouldTriggerWholesaleForParty,
} from '../lib/calculations';
import { formatInr, toLocalDateTimeInputValue } from '../lib/format';
import { type ReceiptRenderContext } from '../lib/printLayouts';
import { printReceipt } from '../lib/printerBridge';
import { formatBillWhatsAppMessage, sendWhatsAppSmart } from '../lib/whatsappClient';
import { ExchangeModal } from './ExchangeModal';

interface PosScreenProps {
  data: AppDataSnapshot;
  editingSale?: Sale | null;
  onClearEditingSale?: () => void;
  onSaveSale: (sale: Omit<Sale, 'id' | 'invoiceNo'>) => Promise<Sale>;
  onUpdateSale?: (
    saleId: string,
    sale: Omit<Sale, 'id' | 'invoiceNo'> & { invoiceNo?: string }
  ) => Promise<Sale>;
  onQuickCreateParty: (input: {
    name: string;
    mobile: string;
    partyType: 'RETAIL' | 'WHOLESALE';
  }) => Promise<Party>;
}

function makeTabId(): string {
  return `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

function createEmptyBillTab(labelNo: number): PosBillTab {
  return {
    tabId: makeTabId(),
    label: `#${labelNo}`,
    saleDate: toLocalDateTimeInputValue(),
    partyId: undefined,
    customerQuery: '',
    customerName: 'Walk-in Customer',
    customerMobile: '',
    pricingMode: 'RETAIL',
    lines: [],
    selectedLineUid: null,
    billDiscountValue: 0,
    billDiscountType: 'FLAT',
    additionalCharges: 0,
    paymentMode: 'CASH',
    amountReceived: 0,
    paymentSplit: [
      { mode: 'CASH', amount: 0 },
      { mode: 'PHONEPE', amount: 0 },
    ],
    remarks: '',
  };
}

function createEditBillTab(sale: Sale, catalogItems: Item[]): PosBillTab {
  const lines: PosCartLine[] = sale.items.map((line, idx) => {
    const matched =
      (line.itemId ? catalogItems.find((i) => i.id === line.itemId) : undefined) ??
      catalogItems.find((i) => i.barcode.toUpperCase() === line.barcode.toUpperCase());
    return {
      uid: `edit-line-${idx}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      itemId: line.itemId ?? matched?.id,
      barcode: line.barcode,
      itemName: line.itemName,
      sizeRange: line.sizeRange,
      qty: line.qty,
      unit: line.unit,
      retailPrice: matched?.retailPrice ?? line.unitPrice,
      retailDefaultDiscValue: matched?.defaultDiscountValue ?? line.discountValue,
      retailDefaultDiscType: matched?.defaultDiscountType ?? line.discountType,
      wholesalePrice: matched?.wholesalePrice ?? line.unitPrice,
      purchasePrice: line.purchasePriceSnapshot ?? matched?.purchasePrice ?? 0,
      mrp: line.mrp ?? matched?.mrp ?? line.unitPrice,
      customRateOverride: true,
      customDiscountOverride: true,
      unitPrice: line.unitPrice,
      discountValue: line.discountValue,
      discountType: line.discountType,
      isReturnLine: line.isReturnLine,
    };
  });

  const isWalkIn =
    !sale.customerName || /^walk[-\s]?in(\s+customer)?$/i.test(sale.customerName.trim());
  const customerQuery =
    !isWalkIn && sale.customerMobile && sale.customerName.trim() !== sale.customerMobile.trim()
      ? `${sale.customerName} (${sale.customerMobile})`
      : sale.customerMobile || (isWalkIn ? '' : sale.customerName);

  return {
    tabId: makeTabId(),
    label: `Edit #${sale.invoiceNo}`,
    editingSaleId: sale.id,
    editingInvoiceNo: sale.invoiceNo,
    isExchange: sale.isExchange,
    exchangeOfSaleId: sale.exchangeOfSaleId,
    exchangeOfInvoiceNo: sale.exchangeOfInvoiceNo,
    saleDate: toLocalDateTimeInputValue(new Date(sale.saleDate)),
    partyId: sale.partyId,
    customerQuery,
    customerName: sale.customerName || 'Walk-in Customer',
    customerMobile: sale.customerMobile || '',
    pricingMode: sale.pricingMode,
    lines,
    selectedLineUid: lines[0]?.uid ?? null,
    billDiscountValue: sale.billDiscountValue,
    billDiscountType: sale.billDiscountType,
    additionalCharges: sale.additionalCharges,
    paymentMode: sale.paymentMode,
    amountReceived: sale.amountReceived,
    paymentSplit:
      sale.paymentSplit && sale.paymentSplit.length > 0
        ? sale.paymentSplit
        : [
            { mode: 'CASH', amount: 0 },
            { mode: 'PHONEPE', amount: 0 },
          ],
    remarks: sale.remarks || '',
  };
}

export const PosScreen: React.FC<PosScreenProps> = ({
  data,
  editingSale,
  onClearEditingSale,
  onSaveSale,
  onUpdateSale,
  onQuickCreateParty,
}) => {
  const [tabs, setTabs] = React.useState<PosBillTab[]>(() => [
    editingSale ? createEditBillTab(editingSale, data.items) : createEmptyBillTab(data.settings.nextInvoiceNo),
  ]);
  const [activeTabId, setActiveTabId] = React.useState<string>(() => tabs[0].tabId);
  const [scanInput, setScanInput] = React.useState('');
  const [showDropdown, setShowDropdown] = React.useState(false);
  const [dropdownIdx, setDropdownIdx] = React.useState(0);
  const [showCustomerDropdown, setShowCustomerDropdown] = React.useState(false);
  const [waFailedAlert, setWaFailedAlert] = React.useState<{
    sale: Sale;
    mobile: string;
    message: string;
    receiptCtx: ReceiptRenderContext;
    error: string;
  } | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [exchangeModalOpen, setExchangeModalOpen] = React.useState(false);
  const [toast, setToast] = React.useState<string | null>(null);
  const [receivedTouched, setReceivedTouched] = React.useState<Record<string, boolean>>(() =>
    editingSale
      ? { [tabs[0].tabId]: editingSale.amountReceived !== editingSale.netTotal }
      : {}
  );

  const [modalMode, setModalMode] = React.useState<
    | null
    | 'QTY'
    | 'ITEM_DISC'
    | 'UNIT'
    | 'CHARGES'
    | 'BILL_DISC'
    | 'REMARKS'
    | 'SPLIT'
    | 'QUICK_PARTY'
  >(null);
  const [modalVal, setModalVal] = React.useState('');
  const [modalDiscType, setModalDiscType] = React.useState<DiscountType>('PERCENT');
  const [splitEntries, setSplitEntries] = React.useState<PaymentSplitEntry[]>([]);
  const [quickPartyName, setQuickPartyName] = React.useState('');
  const [quickPartyMobile, setQuickPartyMobile] = React.useState('');

  const scanRef = React.useRef<HTMLInputElement>(null);
  const customerRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
      scanRef.current?.focus();
    }
  }, []);

  const activeTab = tabs.find((t) => t.tabId === activeTabId) ?? tabs[0];
  const summary = React.useMemo(() => computeBillSummary(activeTab), [activeTab]);

  React.useEffect(() => {
    if (!editingSale) return;
    setTabs((prev) => {
      const existing = prev.find((t) => t.editingSaleId === editingSale.id);
      if (existing) {
        setActiveTabId(existing.tabId);
        return prev;
      }
      const editTab = createEditBillTab(editingSale, data.items);
      setReceivedTouched((rt) => ({
        ...rt,
        [editTab.tabId]: editingSale.amountReceived !== editingSale.netTotal,
      }));
      setActiveTabId(editTab.tabId);
      if (prev.length === 1 && !prev[0].editingSaleId && prev[0].lines.length === 0) {
        return [editTab];
      }
      return [...prev, editTab];
    });
    onClearEditingSale?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingSale]);

  React.useEffect(() => {
    if (
      !receivedTouched[activeTab.tabId] &&
      activeTab.paymentMode !== 'CREDIT' &&
      activeTab.paymentMode !== 'SPLIT'
    ) {
      if (activeTab.amountReceived !== summary.netTotal) {
        updateActiveTab((prev) => ({ ...prev, amountReceived: summary.netTotal }));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summary.netTotal, activeTab.tabId, activeTab.paymentMode]);

  function showBanner(msg: string) {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 3500);
  }

  function updateActiveTab(updater: (prev: PosBillTab) => PosBillTab) {
    setTabs((prev) => prev.map((t) => (t.tabId === activeTab.tabId ? updater(t) : t)));
  }

  function filterItems(query: string): Item[] {
    const q = query.trim().toLowerCase();
    if (!q) return data.items.filter((i) => i.isActive).slice(0, 12);
    return data.items
      .filter(
        (i) =>
          i.isActive &&
          (i.barcode.toLowerCase().includes(q) ||
            i.name.toLowerCase().includes(q) ||
            i.category.toLowerCase().includes(q) ||
            i.sizeRange.toLowerCase().includes(q))
      )
      .slice(0, 15);
  }

  const matchingItems = React.useMemo(() => filterItems(scanInput), [scanInput, data.items]);

  function addItemToBill(item: Item) {
    updateActiveTab((prev) => {
      const existing = prev.lines.find((l) => l.itemId === item.id);
      if (existing) {
        return {
          ...prev,
          selectedLineUid: existing.uid,
          lines: prev.lines.map((l) =>
            l.uid === existing.uid ? { ...l, qty: round2(l.qty + 1) } : l
          ),
        };
      }
      const resolved = resolvePriceForMode(item, prev.pricingMode);
      const newLine: PosCartLine = {
        uid: `line-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        itemId: item.id,
        barcode: item.barcode,
        itemName: item.name,
        sizeRange: item.sizeRange,
        qty: 1,
        unit: item.unit,
        retailPrice: item.retailPrice,
        retailDefaultDiscValue: item.defaultDiscountValue,
        retailDefaultDiscType: item.defaultDiscountType,
        wholesalePrice: item.wholesalePrice,
        purchasePrice: item.purchasePrice,
        mrp: item.mrp,
        customRateOverride: false,
        customDiscountOverride: false,
        unitPrice: resolved.unitPrice,
        discountValue: resolved.discountValue,
        discountType: resolved.discountType,
      };
      return {
        ...prev,
        selectedLineUid: newLine.uid,
        lines: [...prev.lines, newLine],
      };
    });
    setScanInput('');
    setShowDropdown(false);
    setDropdownIdx(0);
    scanRef.current?.focus();
  }

  function handleScanSubmit(e: React.FormEvent) {
    e.preventDefault();
    const q = scanInput.trim();
    if (!q) return;

    const exactBarcode = data.items.find(
      (i) => i.isActive && i.barcode.toUpperCase() === q.toUpperCase()
    );
    if (exactBarcode) {
      addItemToBill(exactBarcode);
      return;
    }

    if (matchingItems.length > 0) {
      const target = matchingItems[Math.min(dropdownIdx, matchingItems.length - 1)];
      if (target) {
        addItemToBill(target);
        return;
      }
    }
    setShowDropdown(true);
  }

  function selectParty(party: Party) {
    const mode = shouldTriggerWholesaleForParty(party);
    updateActiveTab((prev) => ({
      ...prev,
      partyId: party.id,
      customerQuery: party.mobile ? `${party.name} (${party.mobile})` : party.name,
      customerName: party.name,
      customerMobile: party.mobile,
      pricingMode: mode,
      lines: applyPricingModeToLines(prev.lines, mode),
    }));
    setShowCustomerDropdown(false);
    if (mode === 'WHOLESALE') {
      showBanner(`Wholesale rate active for ${party.name}`);
    }
    scanRef.current?.focus();
  }

  function handleCustomerQueryChange(val: string) {
    const cleanDigits = val.replace(/\D/g, '');
    const exactMobileParty =
      cleanDigits.length >= 10
        ? data.parties.find(
            (p) => p.mobile && p.mobile.replace(/\D/g, '').endsWith(cleanDigits.slice(-10))
          )
        : undefined;

    if (exactMobileParty) {
      selectParty(exactMobileParty);
      return;
    }

    const trimmed = val.trim();
    const isDigitsOnly = cleanDigits.length >= 6 && /^\d+$/.test(trimmed);

    updateActiveTab((prev) => ({
      ...prev,
      partyId: undefined,
      customerQuery: val,
      customerName: isDigitsOnly ? 'Walk-in Customer' : trimmed || 'Walk-in Customer',
      customerMobile:
        cleanDigits.length >= 10
          ? cleanDigits.slice(-10)
          : cleanDigits.length >= 6
            ? cleanDigits
            : '',
      pricingMode: 'RETAIL',
      lines: applyPricingModeToLines(prev.lines, 'RETAIL'),
    }));
    setShowCustomerDropdown(true);
  }

  function handleCustomerKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') {
      setShowCustomerDropdown(false);
      return;
    }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation();

    const q = activeTab.customerQuery.trim();
    if (!q) {
      openActionModal('QUICK_PARTY');
      return;
    }
    if (activeTab.partyId) {
      setShowCustomerDropdown(false);
      scanRef.current?.focus();
      return;
    }

    const cleanDigits = q.replace(/\D/g, '');
    if (cleanDigits.length >= 10) {
      const exactMobileParty = data.parties.find(
        (p) => p.mobile && p.mobile.replace(/\D/g, '').endsWith(cleanDigits.slice(-10))
      );
      if (exactMobileParty) {
        selectParty(exactMobileParty);
      } else {
        setShowCustomerDropdown(false);
        openActionModal('QUICK_PARTY');
      }
      return;
    }

    if (matchingParties.length === 1) {
      selectParty(matchingParties[0]);
    } else if (matchingParties.length === 0) {
      setShowCustomerDropdown(false);
      openActionModal('QUICK_PARTY');
    } else {
      setShowCustomerDropdown(true);
    }
  }

  function togglePricingMode() {
    const nextMode: PricingMode = activeTab.pricingMode === 'RETAIL' ? 'WHOLESALE' : 'RETAIL';
    updateActiveTab((prev) => ({
      ...prev,
      pricingMode: nextMode,
      lines: applyPricingModeToLines(prev.lines, nextMode),
    }));
    showBanner(`Switched to ${nextMode} pricing`);
  }

  function openNewBillTab() {
    const nextNum = data.settings.nextInvoiceNo + tabs.length;
    const next = createEmptyBillTab(nextNum);
    setTabs((prev) => [...prev, next]);
    setActiveTabId(next.tabId);
    setTimeout(() => scanRef.current?.focus(), 50);
  }

  function closeBillTab(tabId: string) {
    if (tabs.length === 1) {
      const fresh = createEmptyBillTab(data.settings.nextInvoiceNo);
      setTabs([fresh]);
      setActiveTabId(fresh.tabId);
      return;
    }
    const idx = tabs.findIndex((t) => t.tabId === tabId);
    const remaining = tabs.filter((t) => t.tabId !== tabId);
    setTabs(remaining);
    if (activeTabId === tabId) {
      const fallback = remaining[Math.max(0, idx - 1)] ?? remaining[0];
      setActiveTabId(fallback.tabId);
    }
  }

  function getSelectedLine(): PosCartLine | undefined {
    return (
      activeTab.lines.find((l) => l.uid === activeTab.selectedLineUid) ??
      activeTab.lines[activeTab.lines.length - 1]
    );
  }

  function removeSelectedLine() {
    const target = getSelectedLine();
    if (!target) return;
    updateActiveTab((prev) => {
      const nextLines = prev.lines.filter((l) => l.uid !== target.uid);
      return {
        ...prev,
        lines: nextLines,
        selectedLineUid: nextLines[nextLines.length - 1]?.uid ?? null,
      };
    });
  }

  async function handleSaveBill(andPrint: boolean) {
    if (activeTab.lines.length === 0) {
      showBanner('Scan or add an item first');
      scanRef.current?.focus();
      return;
    }
    if (saving) return;
    setSaving(true);
    try {
      const effectiveReceived =
        activeTab.paymentMode === 'CREDIT'
          ? 0
          : activeTab.paymentMode === 'SPLIT'
            ? activeTab.paymentSplit
                .filter((s) => s.mode !== 'CREDIT')
                .reduce((acc, s) => acc + Math.max(0, s.amount), 0)
            : activeTab.amountReceived;

      const salePayload: Omit<Sale, 'id' | 'invoiceNo'> & { invoiceNo?: string } = {
        docType: 'SALE',
        ...(activeTab.editingInvoiceNo ? { invoiceNo: activeTab.editingInvoiceNo } : {}),
        saleDate: new Date(activeTab.saleDate || Date.now()).toISOString(),
        partyId: activeTab.partyId,
        customerName: activeTab.customerName || 'Walk-in Customer',
        customerMobile: activeTab.customerMobile,
        pricingMode: activeTab.pricingMode,
        subtotal: summary.subtotal,
        itemDiscountTotal: summary.itemDiscountTotal,
        billDiscountValue: activeTab.billDiscountValue,
        billDiscountType: activeTab.billDiscountType,
        billDiscountAmount: summary.billDiscountAmount,
        additionalCharges: summary.additionalCharges,
        netTotal: summary.netTotal,
        amountReceived: effectiveReceived,
        balanceDue: summary.balanceDue,
        paymentMode: activeTab.paymentMode,
        paymentSplit: activeTab.paymentMode === 'SPLIT' ? activeTab.paymentSplit : [],
        remarks: activeTab.remarks,
        items: summary.computedLines,
        ...(activeTab.isExchange
          ? {
              isExchange: true,
              exchangeOfSaleId: activeTab.exchangeOfSaleId,
              exchangeOfInvoiceNo: activeTab.exchangeOfInvoiceNo,
            }
          : {}),
      };

      const isEditing = Boolean(activeTab.editingSaleId && onUpdateSale);
      const saved =
        isEditing && activeTab.editingSaleId && onUpdateSale
          ? await onUpdateSale(activeTab.editingSaleId, salePayload)
          : await onSaveSale(salePayload);

      const notes: string[] = [isEditing ? `Updated #${saved.invoiceNo}` : `Saved #${saved.invoiceNo}`];

      const party = saved.partyId ? data.parties.find((p) => p.id === saved.partyId) : undefined;
      const itemMrpByBarcode: Record<string, number> = {};
      for (const it of data.items) {
        itemMrpByBarcode[it.barcode.toUpperCase()] = it.mrp;
      }
      const receiptCtx = {
        customerAddress: party?.address,
        partyCurrentBalance: party
          ? isEditing
            ? party.currentBalance
            : round2(party.currentBalance + saved.balanceDue)
          : saved.balanceDue,
        itemMrpByBarcode,
      };

      if (andPrint) {
        const res = await printReceipt(saved, data.settings, true, receiptCtx);
        if (!res.success && res.failureReason) {
          notes.push(`Print: ${res.failureReason}`);
        } else {
          notes.push('Printed');
        }
      }

      const mobileDigits = saved.customerMobile.replace(/\D/g, '');
      if (mobileDigits.length >= 10) {
        const waMsg = formatBillWhatsAppMessage(saved, data.settings);
        const waRes = await sendWhatsAppSmart(
          saved.customerMobile,
          waMsg,
          data.settings,
          saved,
          receiptCtx
        );
        if (waRes.notOnWhatsApp) {
          setWaFailedAlert(null);
          notes.push('Number not on WA');
        } else if (waRes.ok) {
          setWaFailedAlert(null);
          notes.push(
            waRes.method === 'CLOUD_API'
              ? 'WA Cloud Sent'
              : waRes.method === 'DIRECT'
                ? 'WA Sent'
                : 'WA Opened'
          );
        } else {
          const errText = waRes.error || 'WhatsApp send failed';
          notes.push(`WA Failed: ${errText}`);
          setWaFailedAlert({
            sale: saved,
            mobile: saved.customerMobile,
            message: waMsg,
            receiptCtx,
            error: errText,
          });
        }
      }

      showBanner(notes.join(' · '));

      setReceivedTouched((prev) => ({ ...prev, [activeTab.tabId]: false }));
      if (tabs.length > 1) {
        closeBillTab(activeTab.tabId);
      } else {
        const nextBlank = createEmptyBillTab(
          isEditing
            ? data.settings.nextInvoiceNo
            : Number(saved.invoiceNo) + 1 || data.settings.nextInvoiceNo + 1
        );
        setTabs([nextBlank]);
        setActiveTabId(nextBlank.tabId);
      }
      setTimeout(() => scanRef.current?.focus(), 60);
    } catch (err) {
      showBanner(err instanceof Error ? err.message : 'Failed to save bill');
    } finally {
      setSaving(false);
    }
  }

  function openActionModal(mode: NonNullable<typeof modalMode>) {
    const sel = getSelectedLine();
    if (['QTY', 'ITEM_DISC', 'UNIT'].includes(mode) && !sel) {
      showBanner('Select an item row first');
      return;
    }
    if (mode === 'QTY' && sel) setModalVal(String(sel.qty));
    else if (mode === 'ITEM_DISC' && sel) {
      setModalVal(String(sel.discountValue));
      setModalDiscType(sel.discountType);
    } else if (mode === 'UNIT' && sel) setModalVal(sel.unit);
    else if (mode === 'CHARGES') setModalVal(String(activeTab.additionalCharges || ''));
    else if (mode === 'BILL_DISC') {
      setModalVal(String(activeTab.billDiscountValue || ''));
      setModalDiscType(activeTab.billDiscountType);
    } else if (mode === 'REMARKS') setModalVal(activeTab.remarks);
    else if (mode === 'SPLIT') {
      setSplitEntries(
        activeTab.paymentSplit.length > 0
          ? activeTab.paymentSplit
          : [
              { mode: 'CASH', amount: summary.netTotal },
              { mode: 'PHONEPE', amount: 0 },
              { mode: 'CREDIT', amount: 0 },
            ]
      );
    } else if (mode === 'QUICK_PARTY') {
      const digits = activeTab.customerQuery.replace(/\D/g, '');
      const normalizedMobile = digits.length >= 10 ? digits.slice(-10) : digits;
      setQuickPartyMobile(normalizedMobile || activeTab.customerMobile);
      setQuickPartyName(digits ? '' : activeTab.customerQuery.trim());
    }
    setModalMode(mode);
  }

  function applyActionModal(e: React.FormEvent) {
    e.preventDefault();
    const sel = getSelectedLine();
    if (modalMode === 'QTY' && sel) {
      const q = Math.max(0.01, Number(modalVal) || 1);
      updateActiveTab((prev) => ({
        ...prev,
        lines: prev.lines.map((l) => (l.uid === sel.uid ? { ...l, qty: q } : l)),
      }));
    } else if (modalMode === 'ITEM_DISC' && sel) {
      const d = Math.max(0, Number(modalVal) || 0);
      updateActiveTab((prev) => ({
        ...prev,
        lines: prev.lines.map((l) =>
          l.uid === sel.uid
            ? { ...l, discountValue: d, discountType: modalDiscType, customDiscountOverride: true }
            : l
        ),
      }));
    } else if (modalMode === 'UNIT' && sel) {
      const u = modalVal.trim().toUpperCase() || 'PCS';
      updateActiveTab((prev) => ({
        ...prev,
        lines: prev.lines.map((l) => (l.uid === sel.uid ? { ...l, unit: u } : l)),
      }));
    } else if (modalMode === 'CHARGES') {
      updateActiveTab((prev) => ({
        ...prev,
        additionalCharges: Math.max(0, Number(modalVal) || 0),
      }));
    } else if (modalMode === 'BILL_DISC') {
      updateActiveTab((prev) => ({
        ...prev,
        billDiscountValue: Math.max(0, Number(modalVal) || 0),
        billDiscountType: modalDiscType,
      }));
    } else if (modalMode === 'REMARKS') {
      updateActiveTab((prev) => ({ ...prev, remarks: modalVal.trim() }));
    } else if (modalMode === 'SPLIT') {
      const cleaned = splitEntries.filter((s) => s.amount > 0);
      const received = cleaned
        .filter((s) => s.mode !== 'CREDIT')
        .reduce((a, b) => a + b.amount, 0);
      updateActiveTab((prev) => ({
        ...prev,
        paymentMode: 'SPLIT',
        paymentSplit: cleaned,
        amountReceived: received,
      }));
      setReceivedTouched((prev) => ({ ...prev, [activeTab.tabId]: true }));
    }
    setModalMode(null);
    setTimeout(() => scanRef.current?.focus(), 40);
  }

  async function handleQuickPartySubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!quickPartyName.trim()) return;
    try {
      const created = await onQuickCreateParty({
        name: quickPartyName.trim(),
        mobile: quickPartyMobile.trim(),
        partyType: 'RETAIL',
      });
      selectParty(created);
      setModalMode(null);
    } catch (err) {
      showBanner(err instanceof Error ? err.message : 'Failed to create party');
    }
  }

  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (exchangeModalOpen) return;
      if (modalMode) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setModalMode(null);
          scanRef.current?.focus();
        }
        return;
      }

      if (e.ctrlKey && e.key.toLowerCase() === 't') {
        e.preventDefault();
        openNewBillTab();
      } else if (e.ctrlKey && e.key.toLowerCase() === 'w') {
        e.preventDefault();
        closeBillTab(activeTab.tabId);
      } else if (e.ctrlKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        void handleSaveBill(true);
      } else if (e.ctrlKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        openActionModal('SPLIT');
      } else if (e.key === 'F2') {
        e.preventDefault();
        openActionModal('QTY');
      } else if (e.key === 'F3') {
        e.preventDefault();
        openActionModal('ITEM_DISC');
      } else if (e.key === 'F4') {
        e.preventDefault();
        removeSelectedLine();
      } else if (e.key === 'F6') {
        e.preventDefault();
        openActionModal('UNIT');
      } else if (e.key === 'F7') {
        e.preventDefault();
        togglePricingMode();
      } else if (e.key === 'F8') {
        e.preventDefault();
        openActionModal('CHARGES');
      } else if (e.key === 'F9') {
        e.preventDefault();
        openActionModal('BILL_DISC');
      } else if (e.key === 'F11') {
        e.preventDefault();
        customerRef.current?.focus();
        customerRef.current?.select();
      } else if (e.key === 'F12') {
        e.preventDefault();
        openActionModal('REMARKS');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const matchingParties = data.parties
    .filter((p) => {
      const q = activeTab.customerQuery.trim().toLowerCase();
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || p.mobile.includes(q);
    })
    .slice(0, 8);

  return (
    <div className="h-full flex flex-col bg-[#f3f5f8] select-none">
      {/* Top Bill Tabs Strip */}
      <div className="bg-white border-b border-[#dde3ec] px-2.5 py-1.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
        {tabs.map((tab) => {
          const isActive = tab.tabId === activeTab.tabId;
          return (
            <div
              key={tab.tabId}
              onClick={() => setActiveTabId(tab.tabId)}
              className={`flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-1 rounded text-xs font-semibold border cursor-pointer shrink-0 whitespace-nowrap ${
                isActive
                  ? 'bg-white border-[#93c5fd] text-slate-900 shadow-2xs'
                  : 'bg-[#f8fafc] border-[#e2e8f0] text-slate-500 hover:bg-slate-100'
              }`}
            >
              <span className="font-mono">{tab.label}</span>
              {tab.pricingMode === 'WHOLESALE' && (
                <span className="text-[10px] font-bold text-amber-800">WS</span>
              )}
              <span className="hidden sm:inline text-[10px] text-slate-400">Ctrl+W</span>
              <button
                type="button"
                aria-label={`Close bill ${tab.label}`}
                onClick={(ev) => {
                  ev.stopPropagation();
                  closeBillTab(tab.tabId);
                }}
                className="text-slate-400 hover:text-rose-600 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          );
        })}
        <button
          type="button"
          onClick={openNewBillTab}
          className="px-2.5 sm:px-3 py-1 rounded border border-[#dde3ec] bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 flex items-center gap-1 cursor-pointer shrink-0 whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5" /> New Bill <span className="hidden sm:inline">[Ctrl+T]</span>
        </button>
        <button
          type="button"
          onClick={() => setExchangeModalOpen(true)}
          className="px-2.5 sm:px-3 py-1 rounded border border-amber-300 bg-amber-50 hover:bg-amber-100 text-xs font-bold text-amber-900 flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
        >
          <ArrowLeftRight className="w-3.5 h-3.5" /> Exchange
        </button>

        {toast && (
          <div className="ml-auto px-3 py-1 rounded bg-slate-900 text-white text-xs font-medium flex items-center gap-1.5 shrink-0">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
            {toast}
          </div>
        )}
      </div>

      {activeTab.editingSaleId && (
        <div className="bg-amber-50 border-b border-amber-200 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950 shrink-0">
          <div className="font-semibold">
            Editing Bill <span className="font-bold">#{activeTab.editingInvoiceNo}</span> — saving will update invoice items, stock, and cash/party balances.
          </div>
          <button
            type="button"
            onClick={() => closeBillTab(activeTab.tabId)}
            className="px-2.5 py-1 rounded bg-white border border-amber-300 hover:bg-amber-100 text-[11px] font-bold text-amber-900 cursor-pointer"
          >
            Cancel Edit
          </button>
        </div>
      )}

      {waFailedAlert && (
        <div className="bg-rose-50 border-b border-rose-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-900 shrink-0">
          <div>
            <b>Mandatory WhatsApp Bill Failed (#{waFailedAlert.sale.invoiceNo} → {waFailedAlert.mobile}):</b>{' '}
            {waFailedAlert.error}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                const retry = await sendWhatsAppSmart(
                  waFailedAlert.mobile,
                  waFailedAlert.message,
                  data.settings,
                  waFailedAlert.sale,
                  waFailedAlert.receiptCtx
                );
                if (retry.ok) {
                  setWaFailedAlert(null);
                  showBanner(`WhatsApp sent for #${waFailedAlert.sale.invoiceNo}`);
                } else {
                  setWaFailedAlert((prev) =>
                    prev ? { ...prev, error: retry.error || 'Retry failed' } : null
                  );
                }
              }}
              className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer"
            >
              Retry Direct
            </button>
            <button
              type="button"
              onClick={() => {
                const normalized = waFailedAlert.mobile.replace(/\D/g, '').slice(-10);
                window.open(
                  `https://wa.me/91${normalized}?text=${encodeURIComponent(waFailedAlert.message)}`,
                  '_blank'
                );
              }}
              className="px-2.5 py-1 rounded bg-white border border-rose-300 hover:bg-rose-100 text-[11px] font-bold text-rose-900 cursor-pointer"
            >
              Open wa.me
            </button>
            <button
              type="button"
              onClick={() => setWaFailedAlert(null)}
              className="px-2 py-1 text-[11px] font-semibold text-rose-700 hover:underline cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Left: Scan Bar & Spreadsheet Grid */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-white border-r border-[#dde3ec]">
          <div className="p-2 border-b border-[#dde3ec] relative">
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
                placeholder="Scan or search by item code (e.g. ALP260), size, or item name"
                className="w-full pl-3 pr-9 py-2 rounded border-2 border-[#2b7de9] focus:outline-none text-sm text-slate-900 placeholder:text-slate-400"
              />
              <button
                type="submit"
                aria-label="Search item"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#2b7de9] cursor-pointer"
              >
                <Search className="w-4 h-4" />
              </button>
            </form>

            {showDropdown && matchingItems.length > 0 && (
              <div className="absolute left-2 right-2 top-[48px] z-30 bg-white border border-slate-300 rounded shadow-lg max-h-72 overflow-y-auto divide-y divide-slate-100">
                {matchingItems.map((item, idx) => {
                  const activeRate = resolvePriceForMode(item, activeTab.pricingMode);
                  const highlighted = idx === dropdownIdx;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => setDropdownIdx(idx)}
                      onMouseDown={(ev) => {
                        ev.preventDefault();
                        addItemToBill(item);
                      }}
                      className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 cursor-pointer ${
                        highlighted ? 'bg-sky-50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div>
                        <div className="text-xs font-bold text-slate-900">
                          {item.name}{' '}
                          <span className="ml-1 text-[11px] font-semibold text-slate-500">
                            [{item.sizeRange}]
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Code: <span className="font-mono font-semibold">{item.barcode}</span> · Stock:{' '}
                          <span
                            className={
                              item.currentStock <= item.minStockAlert
                                ? 'text-rose-600 font-semibold'
                                : 'text-emerald-700 font-semibold'
                            }
                          >
                            {item.currentStock} {item.unit}
                          </span>
                        </div>
                      </div>
                      <div className="text-right tabular-nums shrink-0">
                        <div className="text-xs font-bold text-slate-900">
                          {formatInr(activeRate.unitPrice)}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {activeTab.pricingMode === 'WHOLESALE'
                            ? 'Wholesale'
                            : activeRate.discountValue > 0
                              ? `Disc ${activeRate.discountValue}${activeRate.discountType === 'PERCENT' ? '%' : '₹'}`
                              : 'Retail'}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Crisp Dense Billing Table */}
          <div className="flex-1 overflow-auto">
            <table className="w-full text-xs text-left border-collapse tabular-nums">
              <thead className="bg-[#f1f4f9] text-slate-600 sticky top-0 border-b border-[#dde3ec] z-10">
                <tr className="text-[11px] font-bold uppercase tracking-wide">
                  <th className="py-2.5 px-2.5 w-9 border-r border-[#e4e9f0]">#</th>
                  <th className="py-2.5 px-2.5 border-r border-[#e4e9f0]">ITEM CODE</th>
                  <th className="py-2.5 px-2.5 border-r border-[#e4e9f0]">ITEM NAME</th>
                  <th className="py-2.5 px-2.5 border-r border-[#e4e9f0]">SIZE</th>
                  <th className="py-2.5 px-2.5 w-20 text-center border-r border-[#e4e9f0]">QTY</th>
                  <th className="py-2.5 px-2.5 border-r border-[#e4e9f0]">UNIT</th>
                  <th className="py-2.5 px-2.5 w-28 text-right border-r border-[#e4e9f0]">
                    PRICE/UNIT (₹)
                  </th>
                  <th className="py-2.5 px-2.5 w-28 text-right border-r border-[#e4e9f0]">
                    DISCOUNT (₹)
                  </th>
                  <th className="py-2.5 px-2.5 w-28 text-right">TOTAL (₹)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef1f6]">
                {activeTab.lines.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-20 text-center text-slate-400">
                      <div className="text-xs font-medium text-slate-500">
                        Ready to bill — scan barcode (e.g. <b>ALP260</b>) or type item name above
                      </div>
                    </td>
                  </tr>
                ) : (
                  activeTab.lines.map((line, index) => {
                    const totals = computeLineTotals(line);
                    const isSelected = activeTab.selectedLineUid === line.uid;
                    return (
                      <tr
                        key={line.uid}
                        onClick={() =>
                          updateActiveTab((prev) => ({ ...prev, selectedLineUid: line.uid }))
                        }
                        className={`cursor-pointer ${
                          isSelected ? 'bg-[#edf5ff]' : 'hover:bg-slate-50/70'
                        }`}
                      >
                        <td className="py-2 px-2.5 text-slate-500 border-r border-[#eef1f6]">
                          {index + 1}
                        </td>
                        <td className="py-2 px-2.5 font-mono font-semibold text-slate-700 border-r border-[#eef1f6]">
                          {line.barcode}
                        </td>
                        <td className="py-2 px-2.5 font-semibold text-slate-900 border-r border-[#eef1f6]">
                          {line.itemName}
                        </td>
                        <td className="py-2 px-2.5 text-slate-600 border-r border-[#eef1f6]">
                          {line.sizeRange}
                        </td>
                        <td className="py-1 px-1.5 text-center border-r border-[#eef1f6]">
                          <input
                            type="number"
                            min="0.01"
                            step="1"
                            value={line.qty}
                            onChange={(e) => {
                              const q = Math.max(0, Number(e.target.value));
                              updateActiveTab((prev) => ({
                                ...prev,
                                lines: prev.lines.map((l) =>
                                  l.uid === line.uid ? { ...l, qty: q } : l
                                ),
                              }));
                            }}
                            className="w-14 text-center py-1 rounded border border-slate-300 bg-white font-semibold"
                          />
                        </td>
                        <td className="py-2 px-2.5 text-slate-600 border-r border-[#eef1f6]">
                          {line.unit}
                        </td>
                        <td className="py-1 px-1.5 text-right border-r border-[#eef1f6]">
                          <input
                            type="number"
                            min="0"
                            step="1"
                            value={line.unitPrice}
                            onChange={(e) => {
                              const rate = Math.max(0, Number(e.target.value));
                              updateActiveTab((prev) => ({
                                ...prev,
                                lines: prev.lines.map((l) =>
                                  l.uid === line.uid
                                    ? { ...l, unitPrice: rate, customRateOverride: true }
                                    : l
                                ),
                              }));
                            }}
                            className="w-20 text-right py-1 px-1.5 rounded border border-slate-300 bg-white font-semibold"
                          />
                        </td>
                        <td className="py-2 px-2.5 text-right text-slate-700 border-r border-[#eef1f6]">
                          {totals.discountAmount > 0 ? (
                            <span className="text-emerald-700 font-medium">
                              -{formatInr(totals.discountAmount)}
                              {line.discountType === 'PERCENT' ? ` (${line.discountValue}%)` : ''}
                            </span>
                          ) : (
                            '0'
                          )}
                        </td>
                        <td className="py-2 px-2.5 text-right font-bold text-slate-900">
                          {formatInr(totals.lineTotal)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right Checkout Column */}
        <div className="w-full lg:w-[345px] bg-white p-3.5 flex flex-col justify-between gap-3 shrink-0 overflow-y-auto">
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <input
                type="datetime-local"
                value={activeTab.saleDate}
                onChange={(e) =>
                  updateActiveTab((prev) => ({ ...prev, saleDate: e.target.value }))
                }
                className="text-xs px-2.5 py-1.5 rounded border border-[#d6dde8] bg-white font-medium flex-1"
              />
              <button
                type="button"
                onClick={togglePricingMode}
                className={`px-2.5 py-1.5 rounded text-xs font-bold border cursor-pointer ${
                  activeTab.pricingMode === 'WHOLESALE'
                    ? 'bg-amber-50 border-amber-400 text-amber-900'
                    : 'bg-slate-50 border-[#d6dde8] text-slate-700'
                }`}
              >
                {activeTab.pricingMode} [F7]
              </button>
            </div>

            {/* Customer Search by Mobile Number [F11] */}
            <div className="relative">
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-semibold text-slate-600">
                  Party Mobile / Name [F11]
                </label>
                <button
                  type="button"
                  onClick={() => openActionModal('QUICK_PARTY')}
                  className="text-[11px] font-semibold text-sky-600 hover:underline flex items-center gap-0.5 cursor-pointer"
                >
                  <UserPlus className="w-3 h-3" /> Quick Add
                </button>
              </div>
              <input
                ref={customerRef}
                type="text"
                enterKeyHint="done"
                value={activeTab.customerQuery}
                onFocus={() => setShowCustomerDropdown(true)}
                onBlur={() => setTimeout(() => setShowCustomerDropdown(false), 180)}
                onChange={(e) => handleCustomerQueryChange(e.target.value)}
                onKeyDown={handleCustomerKeyDown}
                placeholder="Search customer by name, phone number [F11]"
                className="w-full px-3 py-2 rounded border border-[#d6dde8] text-xs font-medium focus:border-[#2b7de9] focus:outline-none"
              />

              {showCustomerDropdown && (matchingParties.length > 0 || activeTab.customerQuery.trim().length > 0) && (
                <div className="absolute left-0 right-0 top-[60px] z-30 bg-white border border-slate-300 rounded shadow-lg max-h-48 overflow-y-auto divide-y divide-slate-100">
                  {matchingParties.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onMouseDown={(ev) => {
                        ev.preventDefault();
                        selectParty(p);
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-sky-50 flex items-center justify-between cursor-pointer"
                    >
                      <div>
                        <div className="text-xs font-semibold text-slate-800">{p.name}</div>
                        <div className="text-[11px] text-slate-500">{p.mobile || 'No mobile'}</div>
                      </div>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                          p.partyType === 'WHOLESALE' || p.partyType === 'BOTH'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {p.partyType}
                      </span>
                    </button>
                  ))}
                  {matchingParties.length === 0 && activeTab.customerQuery.trim() && (
                    <button
                      type="button"
                      onMouseDown={(ev) => {
                        ev.preventDefault();
                        setShowCustomerDropdown(false);
                        openActionModal('QUICK_PARTY');
                      }}
                      className="w-full px-3 py-2.5 text-left hover:bg-sky-50 flex items-center justify-between text-xs font-semibold text-sky-700 cursor-pointer"
                    >
                      <span className="flex items-center gap-1.5 truncate">
                        <UserPlus className="w-3.5 h-3.5 shrink-0" />
                        Quick Add &ldquo;{activeTab.customerQuery.trim()}&rdquo;
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 text-[10px] font-bold shrink-0">
                        Enter
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Clean Summary Card (matches Screenshot 1 right panel) */}
            <div className="rounded-md bg-[#eff6ff] border border-[#dbeafe] p-3 space-y-1.5 tabular-nums">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-bold text-slate-900">
                    Total {formatInr(summary.netTotal)}
                  </div>
                  <div className="text-[11px] text-slate-600">
                    Items: {summary.itemCount}, Quantity: {summary.totalQty}
                  </div>
                </div>
                {activeTab.pricingMode === 'WHOLESALE' && (
                  <span className="px-2 py-0.5 rounded bg-amber-200 text-amber-950 text-[10px] font-bold">
                    WHOLESALE
                  </span>
                )}
              </div>

              {(summary.itemDiscountTotal > 0 ||
                summary.billDiscountAmount > 0 ||
                summary.additionalCharges > 0) && (
                <div className="text-[11px] text-slate-600 space-y-0.5 border-t border-blue-200/80 pt-1.5">
                  <div className="flex justify-between">
                    <span>Subtotal</span>
                    <span>{formatInr(summary.subtotal)}</span>
                  </div>
                  {summary.itemDiscountTotal > 0 && (
                    <div className="flex justify-between text-emerald-700">
                      <span>Item Discount</span>
                      <span>-{formatInr(summary.itemDiscountTotal)}</span>
                    </div>
                  )}
                  {summary.billDiscountAmount > 0 && (
                    <div className="flex justify-between text-emerald-700">
                      <span>Bill Discount</span>
                      <span>-{formatInr(summary.billDiscountAmount)}</span>
                    </div>
                  )}
                  {summary.additionalCharges > 0 && (
                    <div className="flex justify-between">
                      <span>Additional Charges</span>
                      <span>+{formatInr(summary.additionalCharges)}</span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Payment Mode & Received */}
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Payment Mode
                </label>
                <select
                  value={activeTab.paymentMode}
                  onChange={(e) => {
                    const m = e.target.value as PaymentMode;
                    if (m === 'SPLIT') {
                      openActionModal('SPLIT');
                      return;
                    }
                    setReceivedTouched((prev) => ({ ...prev, [activeTab.tabId]: false }));
                    updateActiveTab((prev) => ({
                      ...prev,
                      paymentMode: m,
                      amountReceived: m === 'CREDIT' ? 0 : summary.netTotal,
                    }));
                  }}
                  className="w-full px-2.5 py-2 rounded border border-[#d6dde8] text-xs font-semibold bg-white"
                >
                  <option value="CASH">Cash</option>
                  <option value="PHONEPE">PhonePe / UPI</option>
                  <option value="CARD">Card Swipe</option>
                  <option value="BANK">Bank Transfer</option>
                  <option value="CREDIT">Credit (Udhaar)</option>
                  <option value="SPLIT">Split Payment</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Amount Received
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  disabled={activeTab.paymentMode === 'CREDIT' || activeTab.paymentMode === 'SPLIT'}
                  value={activeTab.amountReceived}
                  onChange={(e) => {
                    setReceivedTouched((prev) => ({ ...prev, [activeTab.tabId]: true }));
                    updateActiveTab((prev) => ({
                      ...prev,
                      amountReceived: Math.max(0, Number(e.target.value)),
                    }));
                  }}
                  className="w-full px-2.5 py-2 rounded border border-[#d6dde8] text-xs font-bold text-right bg-white disabled:bg-slate-100 tabular-nums"
                />
              </div>
            </div>

            {/* Mandatory WhatsApp Auto-Send Indicator */}
            {activeTab.customerMobile.replace(/\D/g, '').length >= 10 ? (
              <div className="flex items-center justify-between px-2.5 py-2 rounded border border-emerald-200 bg-emerald-50 text-xs">
                <span className="flex items-center gap-1.5 font-semibold text-emerald-900">
                  <MessageCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  WhatsApp Auto-Send (if on WA)
                </span>
                <span className="font-mono font-bold text-[11px] text-emerald-800">
                  {activeTab.customerMobile.replace(/\D/g, '').slice(-10)}
                </span>
              </div>
            ) : (
              <div className="flex items-center justify-between px-2.5 py-2 rounded border border-[#e4e9f0] bg-slate-50/70 text-[11px] text-slate-500">
                <span className="flex items-center gap-1.5">
                  <MessageCircle className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  Add customer mobile [F11] for auto WhatsApp bill
                </span>
              </div>
            )}

            {activeTab.remarks && (
              <div className="text-[11px] bg-slate-50 border border-slate-200 rounded px-2.5 py-1.5 text-slate-600">
                <b>Remark:</b> {activeTab.remarks}
              </div>
            )}
          </div>

          {/* Bottom Change & Save Actions (matches Screenshot 1) */}
          <div className="space-y-2 pt-2 border-t border-[#dde3ec]">
            <div className="flex items-center justify-between text-sm font-bold tabular-nums">
              {summary.balanceDue > 0 ? (
                <>
                  <span className="text-rose-600">Balance Due:</span>
                  <span className="text-rose-600">{formatInr(summary.balanceDue)}</span>
                </>
              ) : (
                <>
                  <span className="text-slate-700">Change to Return:</span>
                  <span className="text-slate-900">{formatInr(summary.changeToReturn)}</span>
                </>
              )}
            </div>

            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveBill(true)}
              className="w-full py-2.5 rounded bg-[#a7e3cb] hover:bg-[#93dabf] border border-[#7dc9ab] disabled:opacity-50 text-[#0c3b27] font-bold text-xs cursor-pointer transition"
            >
              {saving
                ? activeTab.editingSaleId
                  ? 'Updating...'
                  : 'Saving...'
                : activeTab.editingSaleId
                  ? `Update & Print #${activeTab.editingInvoiceNo} [Ctrl+P]`
                  : 'Save & Print Bill [Ctrl+P]'}
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveBill(false)}
                className="py-2 rounded border border-[#d6dde8] bg-white hover:bg-slate-50 text-slate-700 font-semibold text-xs cursor-pointer"
              >
                {activeTab.editingSaleId ? 'Update Only' : 'Save Only'}
              </button>
              <button
                type="button"
                onClick={() => openActionModal('SPLIT')}
                className="py-2 rounded border border-[#d6dde8] bg-white hover:bg-slate-50 text-slate-700 font-semibold text-xs cursor-pointer"
              >
                Split / Credit [Ctrl+M]
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom 2x4 Counter Shortcut Strip (matches Screenshot 1) */}
      <div className="bg-white border-t border-[#dde3ec] px-2.5 py-2 grid grid-cols-2 sm:grid-cols-4 gap-2 shrink-0">
        {[
          { label: 'Change Quantity [F2]', action: () => openActionModal('QTY') },
          { label: 'Item Discount [F3]', action: () => openActionModal('ITEM_DISC') },
          { label: 'Remove Item [F4]', action: removeSelectedLine },
          { label: 'Change Unit [F6]', action: () => openActionModal('UNIT') },
          { label: 'Additional Charges [F8]', action: () => openActionModal('CHARGES') },
          { label: 'Bill Discount [F9]', action: () => openActionModal('BILL_DISC') },
          { label: 'Retail / Wholesale [F7]', action: togglePricingMode },
          { label: 'Remarks [F12]', action: () => openActionModal('REMARKS') },
        ].map((btn) => (
          <button
            key={btn.label}
            type="button"
            onClick={btn.action}
            className="py-2 px-3 rounded bg-[#e3effb] hover:bg-[#d4e7fa] border border-[#c5ddf6] text-[#173d6c] font-semibold text-xs truncate cursor-pointer transition"
          >
            {btn.label}
          </button>
        ))}
      </div>

      {/* Shortcut Action Modals */}
      {modalMode && modalMode !== 'QUICK_PARTY' && (
        <div className="fixed inset-0 z-50 bg-slate-950/45 flex items-center justify-center p-4">
          <form
            onSubmit={applyActionModal}
            className="bg-white rounded-lg shadow-xl border border-slate-200 w-full max-w-sm p-4 space-y-3"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-800">
                {modalMode === 'QTY' && 'Change Quantity [F2]'}
                {modalMode === 'ITEM_DISC' && 'Item Discount [F3]'}
                {modalMode === 'UNIT' && 'Change Unit [F6]'}
                {modalMode === 'CHARGES' && 'Additional Charges [F8]'}
                {modalMode === 'BILL_DISC' && 'Bill Discount [F9]'}
                {modalMode === 'REMARKS' && 'Bill Remarks [F12]'}
                {modalMode === 'SPLIT' && 'Split / Credit Payment [Ctrl+M]'}
              </h3>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modalMode === 'SPLIT' ? (
              <div className="space-y-2">
                <div className="text-xs text-slate-500">
                  Net Bill Total: <b className="text-slate-900">{formatInr(summary.netTotal)}</b>
                </div>
                {splitEntries.map((entry, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <select
                      value={entry.mode}
                      onChange={(e) =>
                        setSplitEntries((prev) =>
                          prev.map((x, i) =>
                            i === idx
                              ? { ...x, mode: e.target.value as PaymentSplitEntry['mode'] }
                              : x
                          )
                        )
                      }
                      className="px-2 py-1.5 rounded border border-slate-300 text-xs font-semibold flex-1"
                    >
                      <option value="CASH">Cash</option>
                      <option value="PHONEPE">PhonePe / UPI</option>
                      <option value="CARD">Card Swipe</option>
                      <option value="BANK">Bank</option>
                      <option value="CREDIT">Credit (Udhaar)</option>
                    </select>
                    <input
                      type="number"
                      min="0"
                      value={entry.amount}
                      onChange={(e) =>
                        setSplitEntries((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, amount: Math.max(0, Number(e.target.value)) } : x
                          )
                        )
                      }
                      className="w-28 px-2 py-1.5 rounded border border-slate-300 text-xs font-bold text-right tabular-nums"
                    />
                  </div>
                ))}
              </div>
            ) : (
              <div className="space-y-2">
                {(modalMode === 'ITEM_DISC' || modalMode === 'BILL_DISC') && (
                  <div className="flex gap-2">
                    {(['PERCENT', 'FLAT'] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setModalDiscType(t)}
                        className={`flex-1 py-1.5 rounded text-xs font-bold border cursor-pointer ${
                          modalDiscType === t
                            ? 'bg-slate-900 border-slate-900 text-white'
                            : 'bg-slate-50 border-slate-300 text-slate-700'
                        }`}
                      >
                        {t === 'PERCENT' ? 'Percentage (%)' : 'Flat Amount (₹)'}
                      </button>
                    ))}
                  </div>
                )}
                <input
                  autoFocus
                  type={modalMode === 'UNIT' || modalMode === 'REMARKS' ? 'text' : 'number'}
                  step="any"
                  value={modalVal}
                  onChange={(e) => setModalVal(e.target.value)}
                  className="w-full px-3 py-2 rounded border border-slate-300 text-sm font-bold"
                />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="px-3 py-1.5 rounded border border-slate-300 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded bg-sky-600 text-white text-xs font-bold cursor-pointer"
              >
                Apply
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Quick Party Creation Modal */}
      {modalMode === 'QUICK_PARTY' && (
        <div className="fixed inset-0 z-50 bg-slate-950/45 flex items-center justify-center p-4">
          <form
            onSubmit={handleQuickPartySubmit}
            className="bg-white rounded-lg shadow-xl border border-slate-200 w-full max-w-sm p-4 space-y-3"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-800">
                Quick Add Customer
              </h3>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Party Name *</label>
              <input
                autoFocus
                required
                type="text"
                value={quickPartyName}
                onChange={(e) => setQuickPartyName(e.target.value)}
                className="w-full px-3 py-2 rounded border border-slate-300 text-sm"
                placeholder="e.g. Balaji Cloth Store"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Mobile Number</label>
              <input
                type="tel"
                inputMode="tel"
                enterKeyHint="done"
                value={quickPartyMobile}
                onChange={(e) => setQuickPartyMobile(e.target.value)}
                className="w-full px-3 py-2 rounded border border-slate-300 text-sm"
                placeholder="10-digit mobile"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="px-3 py-1.5 rounded border border-slate-300 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded bg-emerald-600 text-white text-xs font-bold cursor-pointer"
              >
                Save & Select
              </button>
            </div>
          </form>
        </div>
      )}

      {exchangeModalOpen && (
        <ExchangeModal
          data={data}
          onClose={() => {
            setExchangeModalOpen(false);
            setTimeout(() => scanRef.current?.focus(), 50);
          }}
          onSaveExchange={onSaveSale}
          onComplete={(saved, printed, waNote) => {
            setExchangeModalOpen(false);
            showBanner(
              `Exchange #${saved.invoiceNo} saved (Net ${formatInr(saved.netTotal)})${printed ? ' · Printed' : ''}${waNote ? ` · ${waNote}` : ''}`
            );
            setTimeout(() => scanRef.current?.focus(), 60);
          }}
        />
      )}
    </div>
  );
};
