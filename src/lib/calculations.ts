import type {
  DiscountType,
  Item,
  Party,
  PosBillTab,
  PosCartLine,
  PricingMode,
  SaleLineInput,
} from '../types';

export function round2(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export function roundRupee(val: number): number {
  return Math.round(val);
}

/**
 * Resolves the unit price and default discount for an item depending on RETAIL vs WHOLESALE mode.
 * Wholesale mode uses wholesalePrice directly with 0 default discount (unless manually overridden).
 */
export function resolvePriceForMode(
  item: Pick<Item, 'retailPrice' | 'wholesalePrice' | 'defaultDiscountValue' | 'defaultDiscountType'>,
  mode: PricingMode
): { unitPrice: number; discountValue: number; discountType: DiscountType } {
  if (mode === 'WHOLESALE' && item.wholesalePrice > 0) {
    return {
      unitPrice: round2(item.wholesalePrice),
      discountValue: 0,
      discountType: 'FLAT',
    };
  }
  return {
    unitPrice: round2(item.retailPrice),
    discountValue: round2(item.defaultDiscountValue || 0),
    discountType: item.defaultDiscountType || 'PERCENT',
  };
}

/**
 * Re-prices all lines in a POS cart when pricingMode switches (e.g. when entering a wholesale mobile number),
 * preserving any rows where the cashier manually overrode rate or discount.
 */
export function applyPricingModeToLines(lines: PosCartLine[], mode: PricingMode): PosCartLine[] {
  return lines.map((line) => {
    const resolved = resolvePriceForMode(
      {
        retailPrice: line.retailPrice,
        wholesalePrice: line.wholesalePrice,
        defaultDiscountValue: line.retailDefaultDiscValue,
        defaultDiscountType: line.retailDefaultDiscType,
      },
      mode
    );

    return {
      ...line,
      unitPrice: line.customRateOverride ? line.unitPrice : resolved.unitPrice,
      discountValue: line.customDiscountOverride ? line.discountValue : resolved.discountValue,
      discountType: line.customDiscountOverride ? line.discountType : resolved.discountType,
    };
  });
}

export function computeLineTotals(line: Pick<PosCartLine, 'qty' | 'unitPrice' | 'discountValue' | 'discountType'>): {
  gross: number;
  discountAmount: number;
  lineTotal: number;
} {
  const qty = Math.max(0, Number(line.qty) || 0);
  const unitPrice = Math.max(0, Number(line.unitPrice) || 0);
  const gross = round2(qty * unitPrice);

  let discountAmount = 0;
  const discVal = Math.max(0, Number(line.discountValue) || 0);
  if (line.discountType === 'PERCENT') {
    discountAmount = round2((gross * Math.min(100, discVal)) / 100);
  } else {
    discountAmount = round2(Math.min(gross, discVal));
  }

  return {
    gross,
    discountAmount,
    lineTotal: round2(Math.max(0, gross - discountAmount)),
  };
}

export interface BillSummary {
  totalQty: number;
  itemCount: number;
  subtotal: number;
  itemDiscountTotal: number;
  billDiscountAmount: number;
  additionalCharges: number;
  netTotal: number;
  balanceDue: number;
  changeToReturn: number;
  computedLines: SaleLineInput[];
}

export function computeBillSummary(bill: PosBillTab): BillSummary {
  let subtotal = 0;
  let itemDiscountTotal = 0;
  let totalQty = 0;

  const computedLines: SaleLineInput[] = bill.lines.map((line) => {
    const { gross, discountAmount, lineTotal } = computeLineTotals(line);
    subtotal = round2(subtotal + gross);
    itemDiscountTotal = round2(itemDiscountTotal + discountAmount);
    totalQty = round2(totalQty + line.qty);
    return {
      itemId: line.itemId,
      barcode: line.barcode,
      itemName: line.itemName,
      sizeRange: line.sizeRange,
      qty: line.qty,
      unit: line.unit,
      unitPrice: line.unitPrice,
      mrp: line.mrp ?? line.retailPrice,
      discountValue: line.discountValue,
      discountType: line.discountType,
      discountAmount,
      lineTotal,
      purchasePriceSnapshot: line.purchasePrice,
    };
  });

  const afterItemDisc = round2(Math.max(0, subtotal - itemDiscountTotal));
  const billDiscVal = Math.max(0, Number(bill.billDiscountValue) || 0);
  const billDiscountAmount =
    bill.billDiscountType === 'PERCENT'
      ? round2((afterItemDisc * Math.min(100, billDiscVal)) / 100)
      : round2(Math.min(afterItemDisc, billDiscVal));

  const additionalCharges = Math.max(0, round2(Number(bill.additionalCharges) || 0));
  const netTotal = roundRupee(Math.max(0, afterItemDisc - billDiscountAmount + additionalCharges));

  let received = Math.max(0, round2(Number(bill.amountReceived) || 0));
  if (bill.paymentMode === 'CREDIT') {
    received = 0;
  } else if (bill.paymentMode === 'SPLIT') {
    received = round2(
      bill.paymentSplit
        .filter((s) => s.mode !== 'CREDIT')
        .reduce((acc, s) => acc + Math.max(0, Number(s.amount) || 0), 0)
    );
  }

  const balanceDue = round2(Math.max(0, netTotal - received));
  const changeToReturn = round2(Math.max(0, received - netTotal));

  return {
    totalQty,
    itemCount: bill.lines.length,
    subtotal,
    itemDiscountTotal,
    billDiscountAmount,
    additionalCharges,
    netTotal,
    balanceDue,
    changeToReturn,
    computedLines,
  };
}

export function shouldTriggerWholesaleForParty(party: Pick<Party, 'partyType'> | null | undefined): PricingMode {
  if (!party) return 'RETAIL';
  return party.partyType === 'WHOLESALE' || party.partyType === 'BOTH' ? 'WHOLESALE' : 'RETAIL';
}

export function computeStockValuation(items: Pick<Item, 'currentStock' | 'purchasePrice' | 'isActive'>[]): number {
  return round2(
    items
      .filter((i) => i.isActive)
      .reduce((sum, item) => sum + Math.max(0, item.currentStock) * Math.max(0, item.purchasePrice), 0)
  );
}
