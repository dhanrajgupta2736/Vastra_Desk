import JsBarcode from 'jsbarcode';
import type {
  LabelCalibration,
  ReceiptConfig,
  Sale,
  ShopSettings,
  TagQueueEntry,
} from '../types';
import { KST_LOGO_DATA_URI } from './kstLogo';

export interface ExpandableTag {
  barcode: string;
  itemName: string;
  sizeRange: string;
  retailPrice: number;
  mrp: number;
}

export interface ReceiptRenderContext {
  customerAddress?: string;
  placeOfSupply?: string;
  partyCurrentBalance?: number;
  itemMrpByBarcode?: Record<string, number>;
}

export const DEFAULT_TAG_POLICY_LINES = {
  policyLine1: '# NO REFUND #',
  policyLine2: '# ONLY EXCHANGE WITHIN 48 HOURS',
  policyLine3: '# NO BILL NO EXCHANGE',
} as const;

export const DEFAULT_WA_GROUP_URL = 'https://chat.whatsapp.com/demo-shop-group';

export const DEFAULT_RECEIPT_CONFIG: ReceiptConfig = {
  pageSize: 'CUSTOM',
  customChars: 57,
  textSize: 'SMALL',
  receiptTitle: 'Tax Invoice',
  shopState: '27-Demo State',
  shopEmail: 'billing@vastradesk.example',
  showLogo: true,
  showMrp: true,
  showPlaceOfSupply: false,
  showCurrentBalance: true,
  waGroupInviteUrl: DEFAULT_WA_GROUP_URL,
};

export function getResolvedReceiptConfig(settings: ShopSettings): ReceiptConfig {
  return {
    ...DEFAULT_RECEIPT_CONFIG,
    ...(settings.receiptConfig ?? {}),
    waGroupInviteUrl:
      settings.receiptConfig?.waGroupInviteUrl !== undefined
        ? settings.receiptConfig.waGroupInviteUrl
        : DEFAULT_WA_GROUP_URL,
  };
}

/**
 * Formats customer display on printed/shared bills:
 * if customer gave a mobile number and has no separate party name (i.e. Walk-in Customer),
 * prints the mobile number instead of "Walk-in Customer".
 */
export function getReceiptCustomerDisplay(
  sale: Pick<Sale, 'customerName' | 'customerMobile'>
): { primaryLabel: string; phoneLine: string | null } {
  const rawName = (sale.customerName || '').trim();
  const rawMobile = (sale.customerMobile || '').trim();
  const isWalkIn = !rawName || /^walk[-\s]?in(\s+customer)?$/i.test(rawName);
  const nameDigits = rawName.replace(/\D/g, '');
  const mobileDigits = rawMobile.replace(/\D/g, '');
  const nameIsJustMobile =
    Boolean(mobileDigits) &&
    nameDigits === mobileDigits &&
    rawName.replace(/[\d\s+\-()]/g, '') === '';

  if (rawMobile) {
    if (isWalkIn || nameIsJustMobile) {
      return { primaryLabel: rawMobile, phoneLine: null };
    }
    return { primaryLabel: rawName, phoneLine: rawMobile };
  }
  return { primaryLabel: rawName || 'Walk-in Customer', phoneLine: null };
}

export function formatSinglePaymentMode(mode: string): string {
  const m = (mode || 'CASH').toUpperCase();
  if (m === 'CASH') return 'CASH';
  if (m === 'PHONEPE' || m === 'UPI' || m === 'GPAY') return 'PHONEPE';
  if (m === 'CARD') return 'CARD SWIPE';
  if (m === 'BANK') return 'BANK TRANSFER';
  if (m === 'CREDIT') return 'CREDIT';
  return m;
}

export function formatPaymentModeLabel(
  sale: Pick<Sale, 'paymentMode' | 'paymentSplit'>
): string {
  if (sale.paymentMode === 'SPLIT' && sale.paymentSplit && sale.paymentSplit.length > 0) {
    const parts = sale.paymentSplit
      .filter((s) => s.amount > 0)
      .map((s) => `${formatSinglePaymentMode(s.mode)} ${formatReceiptNumber(s.amount)}`);
    if (parts.length > 0) return parts.join(' + ');
  }
  return formatSinglePaymentMode(sale.paymentMode);
}

export interface ResolvedLabelCalibration extends LabelCalibration {
  showPolicyLines: boolean;
  policyLine1: string;
  policyLine2: string;
  policyLine3: string;
}

export function getResolvedLabelCalibration(
  settings: ShopSettings,
  override?: LabelCalibration
): ResolvedLabelCalibration {
  const cal = override ?? settings.labelCalibration;
  return {
    ...cal,
    showPolicyLines: cal.showPolicyLines ?? true,
    policyLine1: cal.policyLine1 ?? DEFAULT_TAG_POLICY_LINES.policyLine1,
    policyLine2: cal.policyLine2 ?? DEFAULT_TAG_POLICY_LINES.policyLine2,
    policyLine3: cal.policyLine3 ?? DEFAULT_TAG_POLICY_LINES.policyLine3,
  };
}

export function getReceiptWidthMm(cfg: ReceiptConfig): { pageWidthMm: number; bodyWidthMm: number } {
  if (cfg.pageSize === '2INCH') {
    return { pageWidthMm: 58, bodyWidthMm: 52 };
  }
  if (cfg.pageSize === '3INCH') {
    return { pageWidthMm: 68, bodyWidthMm: 62 };
  }
  if (cfg.pageSize === '4INCH') {
    return { pageWidthMm: 88, bodyWidthMm: 82 };
  }
  // Custom character width (e.g. 57 chars ≈ 78mm roll / 72mm printable width)
  const chars = Math.max(32, Math.min(80, Math.round(cfg.customChars || 57)));
  const pageWidthMm = Math.round(chars * 1.37);
  const bodyWidthMm = Math.max(46, pageWidthMm - 6);
  return { pageWidthMm, bodyWidthMm };
}

export function getReceiptFontSizePx(cfg: ReceiptConfig): number {
  if (cfg.textSize === 'LARGE') return 12.5;
  if (cfg.textSize === 'MEDIUM') return 11;
  return 9.8;
}

export function expandTagQueue(entries: TagQueueEntry[]): ExpandableTag[] {
  const expanded: ExpandableTag[] = [];
  for (const entry of entries) {
    const count = Math.max(1, Math.round(entry.qtyToPrint));
    for (let i = 0; i < count; i += 1) {
      expanded.push({
        barcode: entry.barcode,
        itemName: entry.itemName,
        sizeRange: entry.sizeRange,
        retailPrice: entry.retailPrice,
        mrp: entry.mrp,
      });
    }
  }
  return expanded;
}

export function formatStickerTitleLine(tag: Pick<ExpandableTag, 'itemName' | 'sizeRange'>, showSize: boolean): string {
  const name = (tag.itemName || '').trim().toUpperCase();
  const size = (tag.sizeRange || '').trim().toUpperCase();
  if (showSize && size) {
    // Avoid duplicating size if itemName already ends with (SIZE)
    if (name.endsWith(`(${size})`)) return name;
    return `${name} (${size})`;
  }
  return name;
}

export function formatStickerMrpLine(
  tag: Pick<ExpandableTag, 'mrp' | 'retailPrice'>,
  showMrp: boolean
): string {
  const displayPrice = Math.round(tag.mrp > 0 ? tag.mrp : tag.retailPrice);
  if (showMrp) {
    return `MRP :- ₹${displayPrice}`;
  }
  return `₹${Math.round(tag.retailPrice)}`;
}

export function generateBarcodeAffixes(): { prefix2: string; suffix3: string } {
  const prefix2 = String(Math.floor(10 + Math.random() * 90));
  const suffix3 = String(Math.floor(Math.random() * 1000)).padStart(3, '0');
  return { prefix2, suffix3 };
}

/**
 * Generates a unique per-item barcode hiding purchase price between random digits:
 *   <2 random digits (10-99)><rounded integer purchase price><3 random digits (000-999)>
 */
export function generateCostEncodedBarcode(
  purchasePrice: number,
  existingBarcodes: Iterable<string> = [],
  fixedAffixes?: { prefix2?: string; suffix3?: string }
): string {
  const taken = new Set(
    Array.from(existingBarcodes, (b) => String(b || '').trim().toUpperCase()).filter(Boolean)
  );
  const priceInt = Math.max(0, Math.round(Number(purchasePrice) || 0));
  const pricePart = String(priceInt);

  const p2 = fixedAffixes?.prefix2?.trim();
  const s3 = fixedAffixes?.suffix3?.trim();
  if (p2 && s3 && /^\d{2}$/.test(p2) && /^\d{3}$/.test(s3)) {
    const preferred = `${p2}${pricePart}${s3}`;
    if (!taken.has(preferred.toUpperCase())) {
      return preferred;
    }
  }

  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const { prefix2, suffix3 } = generateBarcodeAffixes();
    const candidate = `${prefix2}${pricePart}${suffix3}`;
    if (!taken.has(candidate.toUpperCase())) {
      return candidate;
    }
  }

  return `${Math.floor(10 + Math.random() * 90)}${pricePart}${String(Date.now() % 1000).padStart(3, '0')}`;
}

/** Extracts the middle purchase price from a `<2 digits><price><3 digits>` barcode. */
export function extractPurchasePriceFromBarcode(barcode: string): number | null {
  const clean = (barcode || '').trim();
  if (!/^\d{6,}$/.test(clean)) return null;
  const middle = clean.slice(2, -3);
  if (!middle) return null;
  const parsed = Number(middle);
  return Number.isFinite(parsed) ? parsed : null;
}

export function renderCode128SvgDataUri(
  code: string,
  options?: { displayValue?: boolean; height?: number; width?: number }
): string {
  const displayValue = options?.displayValue ?? false;
  const height = options?.height ?? 34;
  const width = options?.width ?? 1.7;

  if (typeof document === 'undefined' || typeof XMLSerializer === 'undefined') {
    // Node-safe deterministic SVG barcode fallback for unit tests / SSR
    const safeCode = escapeHtml(code || 'KST000');
    const bars = Array.from({ length: 28 }, (_, idx) => {
      const w = (idx + safeCode.charCodeAt(idx % safeCode.length)) % 3 === 0 ? 3 : 1.5;
      const x = 6 + idx * 5.2;
      return `<rect x="${x}" y="0" width="${w}" height="${height}" fill="#000"/>`;
    }).join('');
    const svgFallback = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 ${height}" role="img" aria-label="${safeCode}">${bars}</svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgFallback)}`;
  }

  const doc = document.implementation.createHTMLDocument('barcode');
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  try {
    JsBarcode(svg, code || 'KST000', {
      format: 'CODE128',
      width,
      height,
      displayValue,
      fontSize: 10,
      margin: 0,
      background: '#ffffff',
      lineColor: '#000000',
    });
  } catch {
    JsBarcode(svg, '000000', {
      format: 'CODE128',
      width,
      height,
      displayValue,
      margin: 0,
      background: '#ffffff',
      lineColor: '#000000',
    });
  }
  const serialized = new XMLSerializer().serializeToString(svg);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatReceiptNumber(val: number): string {
  const rounded = Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
}

export function formatReceiptDateParts(isoDate: string): { dateText: string; timeText: string } {
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) {
    return { dateText: '', timeText: '' };
  }
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();

  let hours = d.getHours();
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  if (hours === 0) hours = 12;
  const hh = String(hours).padStart(2, '0');

  return {
    dateText: `${dd}/${mm}/${yyyy}`,
    timeText: `${hh}:${minutes} ${ampm}`,
  };
}

export interface ReceiptSummaryRow {
  label: string;
  value: string;
  bold?: boolean;
}

export function buildReceiptSummaryRows(
  sale: Sale,
  cfg: ReceiptConfig,
  context?: ReceiptRenderContext
): ReceiptSummaryRow[] {
  const rows: ReceiptSummaryRow[] = [];
  const totalDisc = Math.round((sale.itemDiscountTotal + sale.billDiscountAmount) * 100) / 100;
  const returnedCredit =
    sale.returnedTotal ??
    sale.items
      .filter((l) => l.qty < 0 || l.isReturnLine)
      .reduce((acc, l) => acc + Math.abs(l.lineTotal), 0);
  const isExchange = Boolean(
    sale.isExchange ||
      sale.exchangeOfInvoiceNo ||
      sale.items.some((l) => l.qty < 0 || l.isReturnLine)
  );

  let newItemsNet = 0;
  if (isExchange) {
    newItemsNet =
      sale.newItemsTotal ??
      sale.items
        .filter((l) => l.qty > 0 && !l.isReturnLine)
        .reduce((acc, l) => acc + l.lineTotal, 0);
    rows.push({
      label: 'New Items',
      value: formatReceiptNumber(newItemsNet),
    });
    if (returnedCredit > 0) {
      rows.push({
        label: 'Exchange Credit',
        value: `-${formatReceiptNumber(returnedCredit)}`,
      });
    }
    const noRefundAdj = Math.round((returnedCredit - newItemsNet) * 100) / 100;
    if (noRefundAdj > 0) {
      rows.push({
        label: 'No Refund Adj.',
        value: formatReceiptNumber(noRefundAdj),
      });
    }
  } else {
    rows.push({
      label: 'Sub Total',
      value: formatReceiptNumber(sale.subtotal),
    });

    if (totalDisc > 0) {
      rows.push({
        label: 'Disc.',
        value: `-${formatReceiptNumber(totalDisc)}`,
      });
    }
  }

  if (sale.additionalCharges > 0) {
    rows.push({
      label: 'Addl. Charges',
      value: formatReceiptNumber(sale.additionalCharges),
    });
  }

  const rawNetBeforeRound = isExchange
    ? Math.max(0, Math.round((newItemsNet - returnedCredit + sale.additionalCharges) * 100) / 100)
    : Math.max(0, Math.round((sale.subtotal - totalDisc + sale.additionalCharges) * 100) / 100);
  const roundOff = Math.round((sale.netTotal - rawNetBeforeRound) * 100) / 100;
  if (Math.abs(roundOff) >= 0.005) {
    rows.push({
      label: 'Round Off',
      value: `${roundOff > 0 ? '+' : '-'}${formatReceiptNumber(Math.abs(roundOff))}`,
    });
  }

  rows.push({
    label: 'Total',
    value: formatReceiptNumber(sale.netTotal),
    bold: true,
  });

  rows.push({
    label: 'Received',
    value: formatReceiptNumber(sale.amountReceived),
  });

  rows.push({
    label: 'Balance',
    value: formatReceiptNumber(sale.balanceDue),
  });

  if (cfg.showCurrentBalance) {
    const currentBal =
      context?.partyCurrentBalance !== undefined
        ? context.partyCurrentBalance
        : sale.balanceDue;
    rows.push({
      label: 'Current Bal.',
      value: formatReceiptNumber(currentBal),
      bold: true,
    });
  }

  return rows;
}

/**
 * Generates Vyapar Theme-2 inspired Thermal Printer HTML receipt for KST VastraDesk Apparel.
 */
export function buildThermalReceiptHtml(
  sale: Sale,
  settings: ShopSettings,
  context?: ReceiptRenderContext
): string {
  const cfg = getResolvedReceiptConfig(settings);
  const { pageWidthMm, bodyWidthMm } = getReceiptWidthMm(cfg);
  const baseFontPx = getReceiptFontSizePx(cfg);
  const { dateText, timeText } = formatReceiptDateParts(sale.saleDate);
  const isExchangeBill = Boolean(
    sale.isExchange ||
      sale.exchangeOfInvoiceNo ||
      sale.items.some((l) => l.isReturnLine || l.qty < 0)
  );
  const totalQty = sale.items.reduce((acc, l) => acc + l.qty, 0);
  const newQty = sale.items
    .filter((l) => !(l.isReturnLine || l.qty < 0))
    .reduce((acc, l) => acc + l.qty, 0);
  const returnedQty = sale.items
    .filter((l) => l.isReturnLine || l.qty < 0)
    .reduce((acc, l) => acc + Math.abs(l.qty), 0);
  const totalQtyLabel = isExchangeBill
    ? `+${formatReceiptNumber(newQty)}/-${formatReceiptNumber(returnedQty)}`
    : formatReceiptNumber(totalQty);
  const itemsGrossTotal = sale.items.reduce((acc, l) => acc + l.lineTotal, 0);
  const displayItemsTotal = isExchangeBill ? Math.max(0, itemsGrossTotal) : itemsGrossTotal;
  const displayRemarks = (sale.remarks || '')
    .replace(/\[EXCHANGE of Bill #[^\]]+\]\s*·?\s*/i, '')
    .trim();
  const summaryRows = buildReceiptSummaryRows(sale, cfg, context);
  const customerDisplay = getReceiptCustomerDisplay(sale);
  const paymentModeText = formatPaymentModeLabel(sale);

  const rowsHtml = sale.items
    .map((line, i) => {
      const isRet = Boolean(line.isReturnLine || line.qty < 0);

      return `
        <tr class="item-row">
          <td class="col-idx">${i + 1}</td>
          <td class="col-name">
            <div class="item-title">${escapeHtml(line.itemName)}${isRet ? ' (Return)' : ''}</div>
          </td>
          <td class="col-qty">${formatReceiptNumber(line.qty)}</td>
          <td class="col-price">${formatReceiptNumber(line.unitPrice)}</td>
          <td class="col-amt">${formatReceiptNumber(line.lineTotal)}</td>
        </tr>`;
    })
    .join('');

  const summaryHtml = summaryRows
    .map(
      (row) => `
      <tr class="${row.bold ? 'sum-bold' : ''}">
        <td class="sum-spacer"></td>
        <td class="sum-label">${escapeHtml(row.label)}</td>
        <td class="sum-colon">:</td>
        <td class="sum-val">${escapeHtml(row.value)}</td>
      </tr>`
    )
    .join('');

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  @page { size: ${pageWidthMm}mm auto; margin: 2mm 2.5mm; }
  * { box-sizing: border-box; }
  body {
    width: ${bodyWidthMm}mm;
    margin: 0 auto;
    font-family: 'Segoe UI', Arial, Helvetica, sans-serif;
    font-size: ${baseFontPx}px;
    color: #111;
    line-height: 1.38;
    background: #fff;
  }
  .c { text-align: center; }
  .r { text-align: right; }
  .b { font-weight: 700; }
  .logo-wrap { margin: 1px auto 3px; text-align: center; }
  .logo-img {
    width: 22mm;
    max-width: 42%;
    height: auto;
    display: inline-block;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
    image-rendering: -webkit-optimize-contrast;
    filter: contrast(1.15);
  }
  .shop-title-fallback { font-size: ${baseFontPx + 5}px; font-weight: 800; letter-spacing: 0.2px; }
  .shop-meta { font-size: ${Math.max(8, baseFontPx - 0.8)}px; color: #111; line-height: 1.42; }
  .dashed { border-top: 1px dashed #222; margin: 6px 0; }
  .doc-title { font-size: ${baseFontPx + 1.2}px; font-weight: 700; text-align: center; margin: 4px 0 6px; }
  .ws-badge {
    display: inline-block;
    border: 1px solid #111;
    padding: 0.5px 5px;
    font-size: ${Math.max(7.5, baseFontPx - 1.8)}px;
    font-weight: 700;
    margin-bottom: 4px;
    letter-spacing: 0.4px;
  }
  .meta-table { width: 100%; border-collapse: collapse; margin-bottom: 4px; }
  .meta-table td { vertical-align: top; padding: 0; font-size: ${Math.max(8.2, baseFontPx - 0.6)}px; line-height: 1.45; }
  .meta-left { width: 60%; padding-right: 4px; }
  .meta-right { width: 40%; text-align: right; white-space: nowrap; }
  .items-table { width: 100%; border-collapse: collapse; }
  .items-table thead th {
    font-size: ${Math.max(8.5, baseFontPx - 0.3)}px;
    font-weight: 700;
    padding: 4px 2px;
    border-top: 1px dashed #222;
    border-bottom: 1px dashed #222;
    text-align: left;
  }
  .items-table thead th.col-qty { text-align: center; }
  .items-table thead th.col-price,
  .items-table thead th.col-amt { text-align: right; }
  .item-row td {
    vertical-align: top;
    padding: 4px 2px 3px;
    font-size: ${Math.max(8.2, baseFontPx - 0.5)}px;
  }
  .col-idx { width: 7%; }
  .col-name { width: 45%; }
  .col-qty { width: 14%; text-align: center; white-space: nowrap; }
  .col-price { width: 15%; text-align: right; white-space: nowrap; }
  .col-amt { width: 19%; text-align: right; white-space: nowrap; }
  .item-title { font-weight: 500; color: #111; }
  .item-desc { font-style: italic; font-size: ${Math.max(7.5, baseFontPx - 1.4)}px; color: #333; margin-top: 1px; }
  .item-mrp { font-size: ${Math.max(7.5, baseFontPx - 1.4)}px; color: #222; margin-top: 1px; }
  .total-row td {
    border-top: 1px dashed #222;
    padding: 5px 2px 3px;
    font-weight: 700;
    font-size: ${Math.max(8.5, baseFontPx - 0.2)}px;
  }
  .summary-table { width: 100%; border-collapse: collapse; margin-top: 2px; }
  .summary-table td {
    padding: 1.5px 2px;
    font-size: ${Math.max(8.2, baseFontPx - 0.5)}px;
    line-height: 1.38;
  }
  .sum-spacer { width: 14%; }
  .sum-label { width: 44%; text-align: left; }
  .sum-colon { width: 6%; text-align: center; }
  .sum-val { width: 36%; text-align: right; white-space: nowrap; }
  .sum-bold td { font-weight: 700; }
  .pay-mode {
    margin-top: 6px;
    padding-top: 4px;
    border-top: 1px dashed #222;
    font-size: ${Math.max(8.4, baseFontPx - 0.3)}px;
    font-weight: 700;
    text-align: center;
    letter-spacing: 0.2px;
  }
  .remarks { margin-top: 6px; font-size: ${Math.max(8, baseFontPx - 1)}px; border-top: 1px dashed #999; padding-top: 4px; }
  .footer { margin-top: 8px; text-align: center; font-size: ${Math.max(8, baseFontPx - 1)}px; color: #222; }
</style>
</head>
<body>
  <div class="c">
    ${
      cfg.showLogo
        ? `<div class="logo-wrap"><img class="logo-img" src="${KST_LOGO_DATA_URI}" alt="${escapeHtml(settings.shopName)}" /></div>`
        : `<div class="shop-title-fallback">${escapeHtml(settings.shopName)}</div>`
    }
    <div class="shop-meta">
      ${settings.shopAddress ? `<div>${escapeHtml(settings.shopAddress)}</div>` : ''}
      ${cfg.shopState ? `<div>State: ${escapeHtml(cfg.shopState)}</div>` : ''}
      ${settings.shopPhone ? `<div>Ph.No.: ${escapeHtml(settings.shopPhone)}</div>` : ''}
      ${cfg.shopEmail ? `<div>Email: ${escapeHtml(cfg.shopEmail)}</div>` : ''}
    </div>
  </div>

  <div class="dashed"></div>

  <div class="doc-title">${escapeHtml(cfg.receiptTitle || 'Tax Invoice')}</div>
  ${sale.pricingMode === 'WHOLESALE' ? `<div class="c"><span class="ws-badge">WHOLESALE BILL</span></div>` : ''}
  ${
    sale.isExchange || sale.exchangeOfInvoiceNo
      ? `<div class="c"><span class="ws-badge">EXCHANGE BILL${
          sale.exchangeOfInvoiceNo ? ` · REF #${escapeHtml(sale.exchangeOfInvoiceNo)}` : ''
        }</span></div>`
      : ''
  }

  <table class="meta-table">
    <tr>
      <td class="meta-left">
        <div class="b">${escapeHtml(customerDisplay.primaryLabel)}</div>
        ${customerDisplay.phoneLine ? `<div>Ph. No.: ${escapeHtml(customerDisplay.phoneLine)}</div>` : ''}
        ${
          context?.customerAddress
            ? `<div class="b">Bill To:</div><div>${escapeHtml(context.customerAddress)}</div>`
            : ''
        }
      </td>
      <td class="meta-right">
        <div>Date: ${escapeHtml(dateText)}</div>
        <div>Time: ${escapeHtml(timeText)}</div>
        <div>Invoice No.: ${escapeHtml(sale.invoiceNo)}</div>
      </td>
    </tr>
  </table>

  <table class="items-table">
    <thead>
      <tr>
        <th class="col-idx">#</th>
        <th class="col-name">Name</th>
        <th class="col-qty">Qty</th>
        <th class="col-price">Price</th>
        <th class="col-amt">Amount</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
      <tr class="total-row">
        <td colspan="2">Total</td>
        <td class="col-qty">${escapeHtml(totalQtyLabel)}</td>
        <td></td>
        <td class="col-amt">${formatReceiptNumber(displayItemsTotal)}</td>
      </tr>
    </tbody>
  </table>

  <table class="summary-table">
    <tbody>
      ${summaryHtml}
    </tbody>
  </table>

  <div class="pay-mode">Payment Mode: ${escapeHtml(paymentModeText)}</div>

  ${displayRemarks ? `<div class="remarks"><b>Note:</b> ${escapeHtml(displayRemarks)}</div>` : ''}
  ${settings.receiptFooter ? `<div class="footer">${escapeHtml(settings.receiptFooter)}</div>` : ''}
</body>
</html>`;
}

/**
 * Generates HTML pages sized for True-Ally 4" 2-Up Direct Thermal roll (50mm W x 38mm H per label),
 * matching the VASTRADESK APPAREL garment tag design (bold serif header, item + size, bold underlined MRP,
 * Code 128 barcode with code printed below, and 3 bold underlined exchange/refund policy lines).
 */
export function buildTwoUpStickerHtml(
  tags: ExpandableTag[],
  settings: ShopSettings,
  calibration?: LabelCalibration
): string {
  const cal = getResolvedLabelCalibration(settings, calibration);
  const cols = Math.max(1, cal.columns || 2);
  const pageWidthMm =
    cal.marginLeftMm * 2 + cal.labelWidthMm * cols + cal.colGapMm * Math.max(0, cols - 1);
  const pageHeightMm = cal.labelHeightMm;

  const rows: ExpandableTag[][] = [];
  for (let i = 0; i < tags.length; i += cols) {
    rows.push(tags.slice(i, i + cols));
  }

  const policyLines = cal.showPolicyLines
    ? [cal.policyLine1, cal.policyLine2, cal.policyLine3].filter((l) => Boolean(l && l.trim()))
    : [];

  const rowsHtml = rows
    .map((pair) => {
      const cells = Array.from({ length: cols })
        .map((_, idx) => {
          const t = pair[idx];
          if (!t) {
            return `<div class="label empty"></div>`;
          }
          const barcodeUri = renderCode128SvgDataUri(t.barcode, {
            displayValue: false,
            height: 30,
            width: 1.8,
          });
          const titleLine = formatStickerTitleLine(t, cal.showSize);
          const mrpLine = formatStickerMrpLine(t, cal.showMrp);

          return `
            <div class="label">
              ${cal.showShopName ? `<div class="shop">${escapeHtml(settings.shopName.toUpperCase())}</div>` : ''}
              <div class="item-line">${escapeHtml(titleLine)}</div>
              <div class="mrp-wrap"><span class="mrp-line">${escapeHtml(mrpLine)}</span></div>
              <div class="bc-wrap">
                <img class="bc" src="${barcodeUri}" alt="${escapeHtml(t.barcode)}" />
                <div class="bc-code">${escapeHtml(t.barcode)}</div>
              </div>
              ${
                policyLines.length > 0
                  ? `<div class="policies">${policyLines
                      .map((line) => `<div class="policy-line"><span>${escapeHtml(line)}</span></div>`)
                      .join('')}</div>`
                  : ''
              }
            </div>`;
        })
        .join('');
      return `<div class="row">${cells}</div>`;
    })
    .join('');

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  @page {
    size: ${pageWidthMm}mm ${pageHeightMm}mm;
    margin: 0;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    color: #000;
    background: #fff;
  }
  .row {
    width: ${pageWidthMm}mm;
    height: ${pageHeightMm}mm;
    padding-left: ${cal.marginLeftMm + cal.offsetXmm}mm;
    padding-top: ${Math.max(0, cal.offsetYmm)}mm;
    display: flex;
    flex-direction: row;
    gap: ${cal.colGapMm}mm;
    page-break-after: always;
    break-after: page;
    overflow: hidden;
  }
  .row:last-child { page-break-after: auto; break-after: auto; }
  .label {
    width: ${cal.labelWidthMm}mm;
    height: ${cal.labelHeightMm - 0.5}mm;
    padding: 1.4mm 0.8mm 1mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    align-items: center;
    text-align: center;
    overflow: hidden;
  }
  .label.empty { visibility: hidden; }
  .shop {
    width: 100%;
    font-family: 'Times New Roman', Georgia, Cambria, serif;
    font-size: 11.2pt;
    font-weight: 700;
    letter-spacing: -0.15px;
    line-height: 1.02;
    text-transform: uppercase;
    white-space: nowrap;
    overflow: hidden;
  }
  .item-line {
    width: 100%;
    font-family: 'Times New Roman', Georgia, Cambria, serif;
    font-size: 9pt;
    font-weight: 700;
    line-height: 1.04;
    text-transform: uppercase;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .mrp-wrap {
    width: 100%;
    line-height: 1.02;
  }
  .mrp-line {
    font-family: 'Arial Black', 'Segoe UI', Arial, sans-serif;
    font-size: 10.2pt;
    font-weight: 900;
    border-bottom: 1.3pt solid #000;
    padding-bottom: 0.2mm;
    display: inline-block;
    letter-spacing: 0.1px;
  }
  .bc-wrap {
    width: 100%;
    display: flex;
    flex-direction: column;
    justify-content: center;
    align-items: center;
    padding: 0.2mm 0;
  }
  .bc {
    width: 68%;
    height: 6.2mm;
    object-fit: fill;
    display: block;
  }
  .bc-code {
    font-family: 'Courier New', Consolas, monospace;
    font-size: 7.4pt;
    font-weight: 700;
    letter-spacing: 0.5px;
    line-height: 1.05;
    margin-top: 0.35mm;
    color: #000;
  }
  .policies {
    width: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.5mm;
  }
  .policy-line {
    width: 100%;
    font-family: 'Bookman Old Style', Georgia, 'Times New Roman', serif;
    font-size: 6.9pt;
    font-weight: 900;
    line-height: 1.06;
    letter-spacing: -0.35px;
    text-transform: uppercase;
    white-space: nowrap;
    overflow: hidden;
  }
  .policy-line span {
    border-bottom: 1pt solid #000;
    padding-bottom: 0.12mm;
    display: inline-block;
  }
</style>
</head>
<body>${rowsHtml}</body>
</html>`;
}

/**
 * Generates raw TSPL-EZ commands for TSC TE244 (203 DPI = 8 dots/mm)
 * calibrated for 2-up 50mm W x 38mm H Direct Thermal garment tags.
 */
export function buildTsplStickerScript(
  tags: ExpandableTag[],
  settings: ShopSettings,
  calibration?: LabelCalibration
): string {
  const cal = getResolvedLabelCalibration(settings, calibration);
  const dotsPerMm = 8; // TSC TE244 = 203 DPI
  const totalWidthMm =
    cal.marginLeftMm * 2 + cal.labelWidthMm * 2 + cal.colGapMm;
  const labelWidthDots = Math.round(cal.labelWidthMm * dotsPerMm);

  const lines: string[] = [
    `SIZE ${totalWidthMm} mm,${cal.labelHeightMm} mm`,
    `GAP ${cal.rowGapMm} mm,0 mm`,
    `DIRECTION 1,0`,
    `REFERENCE 0,0`,
    `DENSITY ${Math.min(15, Math.max(1, cal.darkness || 10))}`,
    `SET RIBBON OFF`,
    `SET TEAR ON`,
  ];

  const safeTspl = (s: string) => s.replace(/"/g, "'").replace(/₹/g, 'Rs.');
  const centerX = (baseX: number, textLen: number, charWidthDots: number) =>
    Math.max(baseX + 8, Math.round(baseX + (labelWidthDots - textLen * charWidthDots) / 2));

  for (let i = 0; i < tags.length; i += 2) {
    lines.push('CLS');
    const pair = [tags[i], tags[i + 1]];
    pair.forEach((tag, colIdx) => {
      if (!tag) return;
      const baseXmm =
        cal.marginLeftMm +
        cal.offsetXmm +
        colIdx * (cal.labelWidthMm + cal.colGapMm);
      const baseX = Math.max(0, Math.round(baseXmm * dotsPerMm));
      const yBase = Math.max(0, Math.round(cal.offsetYmm * dotsPerMm));

      if (cal.showShopName) {
        const shopTxt = safeTspl(settings.shopName.slice(0, 22).toUpperCase());
        const x = centerX(baseX, shopTxt.length, 16);
        lines.push(`TEXT ${x},${yBase + 10},"3",0,1,1,"${shopTxt}"`);
      }

      const itemTxt = safeTspl(formatStickerTitleLine(tag, cal.showSize).slice(0, 26));
      const itemX = centerX(baseX, itemTxt.length, 12);
      lines.push(`TEXT ${itemX},${yBase + 40},"2",0,1,1,"${itemTxt}"`);

      const mrpTxt = safeTspl(formatStickerMrpLine(tag, cal.showMrp));
      const mrpWidth = mrpTxt.length * 16;
      const mrpX = centerX(baseX, mrpTxt.length, 16);
      lines.push(`TEXT ${mrpX},${yBase + 66},"3",0,1,1,"${mrpTxt}"`);
      lines.push(`BAR ${mrpX},${yBase + 93},${Math.min(labelWidthDots - 16, mrpWidth)},3`);

      // Code 128 barcode with center-aligned human-readable code printed below (readable = 2)
      const bcCode = safeTspl(tag.barcode);
      const isNumeric = /^\d+$/.test(bcCode);
      const estModules = (isNumeric ? Math.ceil(bcCode.length / 2) : bcCode.length) * 11 + 35;
      const estWidthDots = estModules * 2;
      const bcX = Math.max(
        baseX + 16,
        Math.round(baseX + (labelWidthDots - estWidthDots) / 2)
      );
      lines.push(
        `BARCODE ${bcX},${yBase + 102},"128",46,2,0,2,4,"${bcCode}"`
      );

      if (cal.showPolicyLines) {
        const policyRows = [cal.policyLine1, cal.policyLine2, cal.policyLine3].filter((p) =>
          Boolean(p && p.trim())
        );
        policyRows.forEach((pLine, pIdx) => {
          const pTxt = safeTspl(pLine.trim().toUpperCase().slice(0, 36));
          const pWidth = pTxt.length * 9;
          const pX = centerX(baseX, pTxt.length, 9);
          const pY = yBase + 178 + pIdx * 30;
          lines.push(`TEXT ${pX},${pY},"1",0,1,1,"${pTxt}"`);
          lines.push(`BAR ${pX},${pY + 16},${Math.min(labelWidthDots - 12, pWidth)},2`);
        });
      }
    });
    lines.push('PRINT 1,1');
  }

  return `${lines.join('\r\n')}\r\n`;
}
