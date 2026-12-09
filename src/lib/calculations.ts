import type {
  DiscountType,
  Item,
  Party,
  PosBillTab,
  PosCartLine,
  PricingMode,
  Sale,
  SaleLineInput,
} from '../types';

export function round2(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export function roundRupee(val: number): number {
  return Math.round(val);
}

/**
 * Rounds an amount to the nearest multiple of ₹10 (e.g. 674 -> 670, 675 -> 680).
 */
export function roundToNearest10(val: number): number {
  if (!Number.isFinite(val) || val === 0) return 0;
  const sign = val < 0 ? -1 : 1;
  return sign * Math.round((Math.abs(val) + Number.EPSILON) / 10) * 10 || 0;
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
  roundOff: number;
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
  const rawNetTotal = round2(Math.max(0, afterItemDisc - billDiscountAmount + additionalCharges));
  const netTotal = roundToNearest10(rawNetTotal);
  const roundOff = round2(netTotal - rawNetTotal);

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
    roundOff,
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

/**
 * Applies a manual stock adjustment (Add or Reduce) directly without creating any bill.
 * Allows negative balances when physical stock reduction exceeds tracked quantity.
 */
export function computeStockAdjustment(
  currentStock: number,
  mode: 'ADD' | 'REDUCE',
  qty: number
): number {
  const cleanQty = Math.max(0, Number(qty) || 0);
  const delta = mode === 'ADD' ? cleanQty : -cleanQty;
  return round2((Number(currentStock) || 0) + delta);
}

/**
 * Verified Drik Panchang Diwali (Lakshmi Puja) dates in India (month 1-12, day 1-31).
 * Used for traditional Indian Diwali-to-Diwali (Samvat / Chopda Pujan) business years.
 */
export const DIWALI_DATE_BY_YEAR: Record<number, [number, number]> = {
  2023: [11, 12],
  2024: [11, 1],
  2025: [10, 20],
  2026: [11, 8],
  2027: [10, 29],
  2028: [10, 17],
  2029: [11, 5],
  2030: [10, 26],
};

export function getDiwaliStartDate(year: number): Date {
  const [month, day] = DIWALI_DATE_BY_YEAR[year] ?? [11, 1];
  return new Date(year, month - 1, day, 0, 0, 0, 0);
}

export function getActiveDiwaliYear(now = new Date()): number {
  const y = now.getFullYear();
  return now.getTime() >= getDiwaliStartDate(y).getTime() ? y : y - 1;
}

export type DashboardPeriodId = 'THIS_MONTH' | 'LAST_MONTH' | `DIWALI_${number}`;

export interface DashboardPeriodOption {
  id: DashboardPeriodId;
  label: string;
}

export function getDashboardPeriodOptions(now = new Date()): DashboardPeriodOption[] {
  const activeDiwaliYear = getActiveDiwaliYear(now);
  const topDiwaliYear = Math.max(2026, activeDiwaliYear);
  const options: DashboardPeriodOption[] = [
    { id: 'THIS_MONTH', label: 'This Month' },
    { id: 'LAST_MONTH', label: 'Last Month' },
  ];
  for (let y = topDiwaliYear; y >= 2024; y -= 1) {
    options.push({ id: `DIWALI_${y}`, label: `${y} DIWALI` });
  }
  return options;
}

export interface DashboardChartPoint {
  key: string;
  label: string;
  total: number;
}

export interface DashboardSalesSeries {
  periodId: DashboardPeriodId;
  label: string;
  rangeLabel: string;
  granularity: 'DAY' | 'MONTH';
  points: DashboardChartPoint[];
  periodTotal: number;
  periodSalesCount: number;
  periodAvgBill: number;
}

function formatShortPeriodDate(d: Date): string {
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function toDayBucketKey(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function toMonthBucketKey(d: Date): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${yyyy}-${mm}`;
}

/**
 * Computes chart points and summary KPIs for Monthly or Diwali-to-Diwali dashboard periods.
 * Example: `DIWALI_2025` includes sales from 2025 Diwali (20 Oct 2025) up to the day before 2026 Diwali (07 Nov 2026).
 */
export function buildDashboardSalesSeries(
  sales: Pick<Sale, 'docType' | 'saleDate' | 'netTotal'>[],
  periodId: DashboardPeriodId,
  now = new Date()
): DashboardSalesSeries {
  let start: Date;
  let endExclusive: Date;
  let granularity: 'DAY' | 'MONTH' = 'DAY';
  let label = 'This Month';

  if (periodId === 'THIS_MONTH') {
    start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    endExclusive = new Date(now.getFullYear(), now.getMonth() + 1, 1, 0, 0, 0, 0);
    label = 'This Month';
  } else if (periodId === 'LAST_MONTH') {
    start = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
    endExclusive = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    label = 'Last Month';
  } else {
    const year = Number(periodId.replace('DIWALI_', '')) || getActiveDiwaliYear(now);
    start = getDiwaliStartDate(year);
    endExclusive = getDiwaliStartDate(year + 1);
    granularity = 'MONTH';
    label = `${year} DIWALI`;
  }

  const startMs = start.getTime();
  const endMs = endExclusive.getTime();
  const endInclusive = new Date(endMs - 1);
  const rangeLabel = `${formatShortPeriodDate(start)} – ${formatShortPeriodDate(endInclusive)}`;

  const matchingSales = sales.filter((s) => {
    if (s.docType !== 'SALE') return false;
    const ts = new Date(s.saleDate).getTime();
    return Number.isFinite(ts) && ts >= startMs && ts < endMs;
  });

  const bucketTotals = new Map<string, number>();
  for (const s of matchingSales) {
    const d = new Date(s.saleDate);
    const key = granularity === 'DAY' ? toDayBucketKey(d) : toMonthBucketKey(d);
    bucketTotals.set(key, round2((bucketTotals.get(key) ?? 0) + s.netTotal));
  }

  const points: DashboardChartPoint[] = [];
  if (granularity === 'DAY') {
    const cursor = new Date(start);
    while (cursor.getTime() < endMs) {
      const key = toDayBucketKey(cursor);
      points.push({
        key,
        label: cursor.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }),
        total: bucketTotals.get(key) ?? 0,
      });
      cursor.setDate(cursor.getDate() + 1);
    }
  } else {
    const cursor = new Date(start.getFullYear(), start.getMonth(), 1, 0, 0, 0, 0);
    while (cursor.getTime() < endMs) {
      const key = toMonthBucketKey(cursor);
      points.push({
        key,
        label: cursor.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' }),
        total: bucketTotals.get(key) ?? 0,
      });
      cursor.setMonth(cursor.getMonth() + 1);
    }
  }

  const periodTotal = round2(matchingSales.reduce((sum, s) => sum + s.netTotal, 0));
  const periodSalesCount = matchingSales.length;
  const periodAvgBill = periodSalesCount > 0 ? Math.round(periodTotal / periodSalesCount) : 0;

  return {
    periodId,
    label,
    rangeLabel,
    granularity,
    points,
    periodTotal,
    periodSalesCount,
    periodAvgBill,
  };
}
