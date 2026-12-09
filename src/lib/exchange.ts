import type { DiscountType, PaymentMode, PricingMode, Sale, SaleLineInput } from '../types';
import { computeLineTotals, round2, roundToNearest10 } from './calculations';

export const EXCHANGE_POLICY_WINDOW_HOURS = 48;

export interface ExchangeReturnSelection {
  lineIndex: number;
  sourceLine: SaleLineInput;
  maxReturnableQty: number;
  returnQty: number;
  effectiveUnitRefund: number;
}

export interface ExchangeNewLine {
  uid: string;
  itemId?: string;
  barcode: string;
  itemName: string;
  sizeRange: string;
  qty: number;
  unit: string;
  unitPrice: number;
  mrp?: number;
  discountValue: number;
  discountType: DiscountType;
  purchasePrice: number;
}

export interface ExchangeSummary {
  returnedQty: number;
  returnedCredit: number;
  newQty: number;
  newItemsGross: number;
  newItemsDiscount: number;
  newItemsNet: number;
  /** Difference customer must pay today (>= 0, No Refund policy) */
  netPayable: number;
  /** Positive if returned item value exceeded replacement value (non-refundable per # NO REFUND #) */
  nonRefundableExcess: number;
  amountReceived: number;
  balanceDue: number;
  changeToReturn: number;
  computedLines: SaleLineInput[];
}

const EXCHANGE_REMARK_REGEX = /\[EXCHANGE of Bill #([^\]]+)\]/i;

export function isSaleAnExchange(sale: Pick<Sale, 'isExchange' | 'exchangeOfInvoiceNo' | 'items' | 'remarks'>): boolean {
  if (sale.isExchange || sale.exchangeOfInvoiceNo) return true;
  if (sale.items.some((l) => l.isReturnLine || l.qty < 0)) return true;
  return EXCHANGE_REMARK_REGEX.test(sale.remarks || '');
}

export function getExchangeRefInvoiceNo(
  sale: Pick<Sale, 'exchangeOfInvoiceNo' | 'remarks'>
): string | null {
  if (sale.exchangeOfInvoiceNo) return sale.exchangeOfInvoiceNo;
  const match = (sale.remarks || '').match(EXCHANGE_REMARK_REGEX);
  return match ? match[1] : null;
}

export function getHoursSinceSale(saleDateIso: string, nowMs = Date.now()): number {
  const saleMs = new Date(saleDateIso).getTime();
  if (Number.isNaN(saleMs)) return 0;
  return Math.max(0, (nowMs - saleMs) / (1000 * 60 * 60));
}

export function isWithinExchangeWindow(
  saleDateIso: string,
  windowHours = EXCHANGE_POLICY_WINDOW_HOURS,
  nowMs = Date.now()
): boolean {
  return getHoursSinceSale(saleDateIso, nowMs) <= windowHours;
}

function lineKey(line: Pick<SaleLineInput, 'itemId' | 'barcode' | 'sizeRange'>): string {
  return `${line.itemId || ''}|${(line.barcode || '').toUpperCase()}|${(line.sizeRange || '').toUpperCase()}`;
}

/**
 * Counts how many units of each line from `originalSale` have already been returned
 * in previous exchange bills so the same garment piece cannot be exchanged twice.
 */
export function getAlreadyExchangedQtyMap(
  originalSale: Sale,
  allSales: Sale[]
): Map<string, number> {
  const map = new Map<string, number>();
  for (const s of allSales) {
    if (s.id === originalSale.id) continue;
    const matchesById = s.exchangeOfSaleId && s.exchangeOfSaleId === originalSale.id;
    const refInv = getExchangeRefInvoiceNo(s);
    const matchesByNo = refInv && refInv === originalSale.invoiceNo;
    if (!matchesById && !matchesByNo) continue;

    for (const line of s.items) {
      if (line.qty < 0 || line.isReturnLine) {
        const key = lineKey(line);
        map.set(key, round2((map.get(key) ?? 0) + Math.abs(line.qty)));
      }
    }
  }
  return map;
}

/**
 * Builds the selectable list of items from an original sale that can still be returned.
 * Accounts for proportional bill-level discounts so the return credit matches what the customer actually paid.
 */
export function buildReturnableLines(
  originalSale: Sale,
  allSales: Sale[]
): ExchangeReturnSelection[] {
  const usedByKey = getAlreadyExchangedQtyMap(originalSale, allSales);
  const remainingUsed = new Map(usedByKey);

  // Sum of positive line totals on original bill (for prorating any bill-level discount)
  const positiveLineSum = originalSale.items
    .filter((l) => l.qty > 0 && !l.isReturnLine)
    .reduce((sum, l) => sum + Math.max(0, l.lineTotal), 0);

  const billDiscRatio =
    positiveLineSum > 0 && originalSale.billDiscountAmount > 0
      ? Math.min(1, originalSale.billDiscountAmount / positiveLineSum)
      : 0;

  return originalSale.items
    .map((line, lineIndex) => {
      if (line.qty <= 0 || line.isReturnLine) return null;
      const key = lineKey(line);
      const alreadyUsed = remainingUsed.get(key) ?? 0;
      const consumedHere = Math.min(line.qty, alreadyUsed);
      remainingUsed.set(key, round2(Math.max(0, alreadyUsed - consumedHere)));

      const maxReturnableQty = round2(Math.max(0, line.qty - consumedHere));
      const lineNetAfterBillDisc = round2(line.lineTotal * (1 - billDiscRatio));
      const effectiveUnitRefund =
        line.qty > 0 ? round2(lineNetAfterBillDisc / line.qty) : line.unitPrice;

      return {
        lineIndex,
        sourceLine: line,
        maxReturnableQty,
        returnQty: 0,
        effectiveUnitRefund,
      };
    })
    .filter((x): x is ExchangeReturnSelection => x !== null);
}

/**
 * Computes exchange bill totals & sale lines:
 * - Returned lines carry negative qty & negative lineTotal (re-adding stock +1 automatically)
 * - Replacement lines carry positive qty & positive lineTotal (deducting stock -1 automatically)
 * - Under # NO REFUND #, if returnedCredit > newItemsNet, netPayable floors at 0 (no cash refund)
 */
export function computeExchangeSummary(params: {
  returnSelections: ExchangeReturnSelection[];
  newLines: ExchangeNewLine[];
  paymentMode: PaymentMode;
  amountReceived: number;
}): ExchangeSummary {
  const returnedLines: SaleLineInput[] = [];
  let returnedQty = 0;
  let returnedCredit = 0;

  for (const sel of params.returnSelections) {
    const qty = round2(Math.min(sel.maxReturnableQty, Math.max(0, sel.returnQty)));
    if (qty <= 0) continue;
    const credit = round2(qty * sel.effectiveUnitRefund);
    returnedQty = round2(returnedQty + qty);
    returnedCredit = round2(returnedCredit + credit);
    returnedLines.push({
      itemId: sel.sourceLine.itemId,
      barcode: sel.sourceLine.barcode,
      itemName: sel.sourceLine.itemName,
      sizeRange: sel.sourceLine.sizeRange,
      qty: -qty,
      unit: sel.sourceLine.unit,
      unitPrice: sel.effectiveUnitRefund,
      mrp: sel.sourceLine.mrp,
      discountValue: 0,
      discountType: 'FLAT',
      discountAmount: 0,
      lineTotal: -credit,
      purchasePriceSnapshot: sel.sourceLine.purchasePriceSnapshot,
      isReturnLine: true,
    });
  }

  const replacementLines: SaleLineInput[] = [];
  let newQty = 0;
  let newItemsGross = 0;
  let newItemsDiscount = 0;
  let newItemsNet = 0;

  for (const line of params.newLines) {
    const qty = Math.max(0, Number(line.qty) || 0);
    if (qty <= 0) continue;
    const { gross, discountAmount, lineTotal } = computeLineTotals(line);
    newQty = round2(newQty + qty);
    newItemsGross = round2(newItemsGross + gross);
    newItemsDiscount = round2(newItemsDiscount + discountAmount);
    newItemsNet = round2(newItemsNet + lineTotal);
    replacementLines.push({
      itemId: line.itemId,
      barcode: line.barcode,
      itemName: line.itemName,
      sizeRange: line.sizeRange,
      qty,
      unit: line.unit,
      unitPrice: line.unitPrice,
      mrp: line.mrp ?? line.unitPrice,
      discountValue: line.discountValue,
      discountType: line.discountType,
      discountAmount,
      lineTotal,
      purchasePriceSnapshot: line.purchasePrice,
      isReturnLine: false,
    });
  }

  const rawDiff = round2(newItemsNet - returnedCredit);
  const netPayable = rawDiff > 0 ? roundToNearest10(rawDiff) : 0;
  const nonRefundableExcess = rawDiff < 0 ? round2(Math.abs(rawDiff)) : 0;

  const effectiveReceived =
    params.paymentMode === 'CREDIT' || netPayable === 0
      ? 0
      : Math.max(0, round2(Number(params.amountReceived) || 0));

  const balanceDue = round2(Math.max(0, netPayable - effectiveReceived));
  const changeToReturn = round2(Math.max(0, effectiveReceived - netPayable));

  return {
    returnedQty,
    returnedCredit,
    newQty,
    newItemsGross,
    newItemsDiscount,
    newItemsNet,
    netPayable,
    nonRefundableExcess,
    amountReceived: effectiveReceived,
    balanceDue,
    changeToReturn,
    // Replacement items listed first, returned items below
    computedLines: [...replacementLines, ...returnedLines],
  };
}

export function buildExchangeSaleInput(params: {
  originalSale: Sale;
  pricingMode: PricingMode;
  summary: ExchangeSummary;
  paymentMode: PaymentMode;
  remarks: string;
  saleDateIso?: string;
}): Omit<Sale, 'id' | 'invoiceNo'> {
  const { originalSale, pricingMode, summary, paymentMode, remarks, saleDateIso } = params;
  const tagParts = [`[EXCHANGE of Bill #${originalSale.invoiceNo}]`];
  if (summary.nonRefundableExcess > 0) {
    tagParts.push(`No Refund Policy (₹${summary.nonRefundableExcess} non-refundable)`);
  }
  if (remarks.trim()) {
    tagParts.push(remarks.trim());
  }

  return {
    docType: 'SALE',
    saleDate: saleDateIso || new Date().toISOString(),
    partyId: originalSale.partyId,
    customerName: originalSale.customerName,
    customerMobile: originalSale.customerMobile,
    pricingMode,
    subtotal: summary.newItemsGross,
    itemDiscountTotal: summary.newItemsDiscount,
    billDiscountValue: 0,
    billDiscountType: 'FLAT',
    billDiscountAmount: 0,
    additionalCharges: 0,
    netTotal: summary.netPayable,
    amountReceived: summary.amountReceived,
    balanceDue: summary.balanceDue,
    paymentMode: summary.netPayable === 0 ? 'CASH' : paymentMode,
    paymentSplit: [],
    remarks: tagParts.join(' · '),
    items: summary.computedLines,
    isExchange: true,
    exchangeOfSaleId: originalSale.id,
    exchangeOfInvoiceNo: originalSale.invoiceNo,
    returnedTotal: summary.returnedCredit,
    newItemsTotal: summary.newItemsNet,
  };
}
