import * as XLSX from 'xlsx';
import type {
  AppDataSnapshot,
  DiscountType,
  Item,
  Party,
  PartyType,
  PaymentMode,
  PaymentRecord,
  PricingMode,
  Purchase,
  PurchaseLineInput,
  Sale,
  SaleLineInput,
} from '../types';
import { round2 } from './calculations';

export type VyaparSheetKind =
  | 'ITEMS'
  | 'PARTIES'
  | 'SALES'
  | 'SALE_ITEM_DETAILS'
  | 'PURCHASES'
  | 'PURCHASE_ITEM_DETAILS'
  | 'PAYMENTS'
  | 'ALL_TRANSACTIONS'
  | 'UNKNOWN';

export interface ParsedVyaparItem extends Omit<Item, 'id' | 'createdAt' | 'updatedAt'> {
  sourceFile?: string;
}

export interface ParsedVyaparParty
  extends Omit<Party, 'id' | 'createdAt' | 'currentBalance'> {
  currentBalance: number;
  sourceFile?: string;
}

export interface ParsedVyaparSale extends Omit<Sale, 'id'> {
  sourceFile?: string;
}

export interface ParsedVyaparPurchase extends Omit<Purchase, 'id'> {
  sourceFile?: string;
}

export interface ParsedVyaparPayment extends Omit<PaymentRecord, 'id'> {
  sourceFile?: string;
}

export interface ParsedSheetReport {
  fileName: string;
  sheetName: string;
  detectedKind: VyaparSheetKind;
  rowCount: number;
  headerRowIndex: number;
  warnings: string[];
}

export interface ParsedVyaparBundle {
  items: ParsedVyaparItem[];
  parties: ParsedVyaparParty[];
  sales: ParsedVyaparSale[];
  purchases: ParsedVyaparPurchase[];
  payments: ParsedVyaparPayment[];
  sheets: ParsedSheetReport[];
  warnings: string[];
}

export interface VyaparMigrationOptions {
  duplicateStrategy: 'UPDATE' | 'SKIP';
  clearStarterDemoData: boolean;
  /**
   * Default false: historical Vyapar sales/purchases are recorded without double-deducting
   * stock or double-adjusting party balances (since Vyapar Items/Parties exports already contain
   * current stock & current balances).
   */
  adjustBalancesFromTransactions: boolean;
  importItems: boolean;
  importParties: boolean;
  importSales: boolean;
  importPurchases: boolean;
  importPayments: boolean;
}

export interface EntityMigrationCounts {
  added: number;
  updated: number;
  skipped: number;
}

export interface VyaparMigrationResult {
  items: EntityMigrationCounts;
  parties: EntityMigrationCounts;
  sales: EntityMigrationCounts;
  purchases: EntityMigrationCounts;
  payments: EntityMigrationCounts;
  nextInvoiceNo: number;
  nextPurchaseNo: number;
  demoCleared: boolean;
}

interface RawItemDetailRow {
  refKey: string;
  invoiceNo: string;
  dateIso: string;
  partyName: string;
  txType: string;
  barcode: string;
  itemName: string;
  sizeRange: string;
  qty: number;
  unit: string;
  unitPrice: number;
  mrp: number;
  discountValue: number;
  discountType: DiscountType;
  discountAmount: number;
  lineTotal: number;
}

const STARTER_DEMO_BARCODES = new Set(['VK3P2699', 'ALP260', 'KIDS2232', 'KUR3438']);
const STARTER_DEMO_PARTY_MOBILES = new Set(['9833333333', '9822222222', '9855555555']);

function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `vy-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

interface FastColumnPicker {
  resolve: (candidates: string[]) => (row: Record<string, unknown>) => unknown;
}

const COMPACT_CACHE = new Map<string, string>();
const NORM_CACHE = new Map<string, string>();

function normHeader(h: unknown): string {
  const s = String(h ?? '');
  const cached = NORM_CACHE.get(s);
  if (cached !== undefined) return cached;
  const out = s
    .toLowerCase()
    .replace(/[\u00a0\s]+/g, ' ')
    .replace(/[^a-z0-9 %./#_-]/g, '')
    .trim();
  if (NORM_CACHE.size < 2000) NORM_CACHE.set(s, out);
  return out;
}

function compactKey(h: string): string {
  const cached = COMPACT_CACHE.get(h);
  if (cached !== undefined) return cached;
  const out = h.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (COMPACT_CACHE.size < 2000) COMPACT_CACHE.set(h, out);
  return out;
}

function hasCellValue(val: unknown): boolean {
  if (val === undefined || val === null) return false;
  if (typeof val === 'number') return true;
  if (typeof val === 'string') return val.trim() !== '';
  return String(val).trim() !== '';
}

function createFastColumnPicker(
  rows: Record<string, unknown>[],
  knownHeaders?: string[]
): FastColumnPicker {
  const keys: string[] = [];
  const seenKey = new Set<string>();
  const addKey = (k: string) => {
    if (!seenKey.has(k)) {
      seenKey.add(k);
      keys.push(k);
    }
  };

  if (knownHeaders && knownHeaders.length > 0) {
    for (let i = 0; i < knownHeaders.length; i += 1) addKey(knownHeaders[i]);
  } else if (rows.length > 0) {
    const sampleCount = rows.length <= 250 ? rows.length : 25;
    for (let i = 0; i < sampleCount; i += 1) {
      const rowKeys = Object.keys(rows[i]);
      for (let j = 0; j < rowKeys.length; j += 1) addKey(rowKeys[j]);
    }
  }

  const normMap = new Map<string, string[]>();
  const compMap = new Map<string, string[]>();
  for (let i = 0; i < keys.length; i += 1) {
    const k = keys[i];
    const nk = normHeader(k);
    if (nk) {
      const list = normMap.get(nk);
      if (list) list.push(k);
      else normMap.set(nk, [k]);
    }
    const ck = compactKey(k);
    if (ck) {
      const list = compMap.get(ck);
      if (list) list.push(k);
      else compMap.set(ck, [k]);
    }
  }

  return {
    resolve(candidates: string[]) {
      const matched: string[] = [];
      const seenMatched = new Set<string>();
      for (let i = 0; i < candidates.length; i += 1) {
        const list = normMap.get(normHeader(candidates[i]));
        if (list) {
          for (let j = 0; j < list.length; j += 1) {
            if (!seenMatched.has(list[j])) {
              seenMatched.add(list[j]);
              matched.push(list[j]);
            }
          }
        }
      }
      for (let i = 0; i < candidates.length; i += 1) {
        const list = compMap.get(compactKey(candidates[i]));
        if (list) {
          for (let j = 0; j < list.length; j += 1) {
            if (!seenMatched.has(list[j])) {
              seenMatched.add(list[j]);
              matched.push(list[j]);
            }
          }
        }
      }
      if (matched.length === 0) {
        return () => undefined;
      }
      if (matched.length === 1) {
        const key = matched[0];
        return (row: Record<string, unknown>) => {
          const v = row[key];
          return hasCellValue(v) ? v : undefined;
        };
      }
      return (row: Record<string, unknown>) => {
        for (let i = 0; i < matched.length; i += 1) {
          const v = row[matched[i]];
          if (hasCellValue(v)) return v;
        }
        return undefined;
      };
    },
  };
}

function pickCell(row: Record<string, unknown>, candidates: string[]): unknown {
  const keys = Object.keys(row);
  for (const cand of candidates) {
    const cNorm = normHeader(cand);
    const hit = keys.find((k) => normHeader(k) === cNorm);
    if (hit !== undefined && hasCellValue(row[hit])) {
      return row[hit];
    }
  }
  for (const cand of candidates) {
    const cComp = compactKey(cand);
    const hit = keys.find((k) => compactKey(k) === cComp);
    if (hit !== undefined && hasCellValue(row[hit])) {
      return row[hit];
    }
  }
  return undefined;
}

export function parseVyaparNumber(v: unknown, fallback = 0): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const raw = String(v ?? '').trim();
  if (!raw) return fallback;
  const isParenNegative = /^\(.*\)$/.test(raw);
  const cleaned = raw
    .replace(/[₹,\s%]/g, '')
    .replace(/^rs\.?/i, '')
    .replace(/(dr|cr|to receive|to pay)$/i, '')
    .replace(/[()]/g, '')
    .trim();
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return fallback;
  return isParenNegative ? -Math.abs(n) : n;
}

export function normalizeIndianMobile(v: unknown): string {
  const digits = String(v ?? '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  if (digits.length >= 10) return digits.slice(-10);
  return digits;
}

const MONTH_MAP: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  sept: 8,
  oct: 9,
  nov: 10,
  dec: 11,
};

/**
 * Parses Indian DD/MM/YYYY, DD-MM-YYYY, DD-MMM-YYYY, ISO, or Excel serial date values into ISO string.
 */
export function parseVyaparDate(v: unknown, fallbackIso?: string): string {
  const fallback = fallbackIso ?? new Date().toISOString();
  if (v === undefined || v === null || v === '') return fallback;

  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return v.toISOString();
  }

  // Excel serial date number (typically between 20000 and 70000 for 1954-2091)
  if (typeof v === 'number' && Number.isFinite(v) && v > 20000 && v < 80000) {
    const utcMs = Math.round((v - 25569) * 86400 * 1000);
    const d = new Date(utcMs);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }

  const raw = String(v).trim();
  if (!raw) return fallback;

  // Numeric string Excel serial
  if (/^\d{5}(\.\d+)?$/.test(raw)) {
    const serial = Number(raw);
    if (serial > 20000 && serial < 80000) {
      const utcMs = Math.round((serial - 25569) * 86400 * 1000);
      const d = new Date(utcMs);
      if (!Number.isNaN(d.getTime())) return d.toISOString();
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY with optional time (HH:mm[:ss] [AM|PM])
  const dmy = raw.match(
    /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?)?$/i
  );
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]) - 1;
    let year = Number(dmy[3]);
    if (year < 100) year += year >= 70 ? 1900 : 2000;
    let hour = dmy[4] ? Number(dmy[4]) : 12;
    const min = dmy[5] ? Number(dmy[5]) : 0;
    const sec = dmy[6] ? Number(dmy[6]) : 0;
    const mer = (dmy[7] || '').toLowerCase();
    if (mer === 'pm' && hour < 12) hour += 12;
    if (mer === 'am' && hour === 12) hour = 0;
    if (month >= 0 && month <= 11 && day >= 1 && day <= 31) {
      const d = new Date(year, month, day, hour, min, sec);
      if (!Number.isNaN(d.getTime())) return d.toISOString();
    }
  }

  // DD-MMM-YYYY or DD MMM YYYY (e.g. 05-Mar-2025)
  const dMonY = raw.match(
    /^(\d{1,2})[\s/-]+([a-z]{3,4})[\s/-]+(\d{2,4})(?:[,\s]+(\d{1,2}):(\d{2})\s*(am|pm)?)?$/i
  );
  if (dMonY) {
    const day = Number(dMonY[1]);
    const mon = MONTH_MAP[dMonY[2].toLowerCase()];
    let year = Number(dMonY[3]);
    if (year < 100) year += 2000;
    let hour = dMonY[4] ? Number(dMonY[4]) : 12;
    const min = dMonY[5] ? Number(dMonY[5]) : 0;
    const mer = (dMonY[6] || '').toLowerCase();
    if (mer === 'pm' && hour < 12) hour += 12;
    if (mer === 'am' && hour === 12) hour = 0;
    if (mon !== undefined && day >= 1 && day <= 31) {
      const d = new Date(year, mon, day, hour, min, 0);
      if (!Number.isNaN(d.getTime())) return d.toISOString();
    }
  }

  // YYYY-MM-DD[T...]
  const ymd = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (ymd) {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }

  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  return fallback;
}

export function normalizeVyaparPaymentMode(
  rawMode: unknown,
  received = 0,
  balanceDue = 0
): PaymentMode {
  const s = String(rawMode ?? '')
    .trim()
    .toLowerCase();
  if (s.includes('phonepe') || s.includes('upi') || s.includes('gpay') || s.includes('paytm') || s.includes('bhim') || s.includes('qr') || s.includes('online')) {
    return 'PHONEPE';
  }
  if (s.includes('card') || s.includes('swipe') || s.includes('pos') || s.includes('visa') || s.includes('master')) {
    return 'CARD';
  }
  if (
    s.includes('bank') ||
    s.includes('cheque') ||
    s.includes('check') ||
    s.includes('neft') ||
    s.includes('rtgs') ||
    s.includes('imps') ||
    s.includes('hdfc') ||
    s.includes('sbi') ||
    s.includes('icici') ||
    s.includes('axis')
  ) {
    return 'BANK';
  }
  if (s.includes('credit') || s.includes('udhaar') || s.includes('unpaid')) {
    return 'CREDIT';
  }
  if (s.includes('cash')) {
    return 'CASH';
  }
  if (received <= 0 && balanceDue > 0) {
    return 'CREDIT';
  }
  return 'CASH';
}

export function parseVyaparDateCached(
  v: unknown,
  cache: Map<string, string>,
  fallbackIso: string
): string {
  if (v === undefined || v === null || v === '') return fallbackIso;
  if (typeof v === 'string') {
    const key = v.trim();
    if (!key) return fallbackIso;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const parsed = parseVyaparDate(key, fallbackIso);
    if (cache.size < 10000) cache.set(key, parsed);
    return parsed;
  }
  if (typeof v === 'number') {
    const key = `#${v}`;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    const parsed = parseVyaparDate(v, fallbackIso);
    if (cache.size < 10000) cache.set(key, parsed);
    return parsed;
  }
  return parseVyaparDate(v, fallbackIso);
}

const KNOWN_HEADER_TOKENS = [
  'item name',
  'item code',
  'sale price',
  'purchase price',
  'wholesale price',
  'current stock',
  'opening stock',
  'stock qty',
  'party name',
  'phone no',
  'phone number',
  'mobile',
  'receivable balance',
  'payable balance',
  'to receive',
  'to pay',
  'opening balance',
  'current balance',
  'invoice no',
  'ref no',
  'bill no',
  'order no',
  'date',
  'transaction type',
  'payment type',
  'payment mode',
  'total amount',
  'total',
  'received',
  'received/paid',
  'balance',
  'quantity',
  'qty',
  'unitprice',
  'price/ unit',
  'price/unit',
  'discount',
  'amount',
  'category',
  'mrp',
  'gstin',
  'address',
];

/**
 * Extracts header row + row objects from a worksheet, automatically skipping Vyapar's
 * top report title / company banner rows (rows 0..19).
 */
export function extractSheetTable(sheet: XLSX.WorkSheet): {
  headers: string[];
  rows: Record<string, unknown>[];
  headerRowIndex: number;
} {
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    raw: true,
  });

  if (!matrix || matrix.length === 0) {
    return { headers: [], rows: [], headerRowIndex: 0 };
  }

  let bestIdx = 0;
  let bestScore = -1;
  const scanLimit = Math.min(20, matrix.length);

  for (let r = 0; r < scanLimit; r += 1) {
    const cells = matrix[r];
    if (!Array.isArray(cells)) continue;
    let score = 0;
    let nonEmpty = 0;
    for (const cell of cells) {
      const norm = normHeader(cell);
      if (!norm) continue;
      nonEmpty += 1;
      const comp = compactKey(norm);
      if (
        KNOWN_HEADER_TOKENS.some((tok) => norm === tok || compactKey(tok) === comp)
      ) {
        score += 3;
      } else if (
        KNOWN_HEADER_TOKENS.some((tok) => norm.includes(tok) && norm.length <= 28)
      ) {
        score += 1;
      }
    }
    if (nonEmpty >= 2 && score > bestScore) {
      bestScore = score;
      bestIdx = r;
    }
  }

  const headerCells = Array.isArray(matrix[bestIdx]) ? matrix[bestIdx] : [];
  const headers: string[] = [];
  const usedCounts = new Map<string, number>();

  for (let cIdx = 0; cIdx < headerCells.length; cIdx += 1) {
    const base = String(headerCells[cIdx] ?? '').trim() || `Column_${cIdx + 1}`;
    const count = usedCounts.get(base) ?? 0;
    usedCounts.set(base, count + 1);
    headers.push(count === 0 ? base : `${base}_${count + 1}`);
  }

  const colCount = headers.length;
  const rows: Record<string, unknown>[] = [];
  for (let r = bestIdx + 1; r < matrix.length; r += 1) {
    const rawRow = matrix[r];
    if (!Array.isArray(rawRow)) continue;

    let hasValue = false;
    let firstNonEmpty = '';
    const obj: Record<string, unknown> = {};
    const limit = Math.min(colCount, rawRow.length);

    for (let cIdx = 0; cIdx < limit; cIdx += 1) {
      const val = rawRow[cIdx];
      if (val !== '' && val !== null && val !== undefined) {
        if (!hasValue) {
          const strVal = typeof val === 'string' ? val.trim() : String(val).trim();
          if (strVal !== '') {
            hasValue = true;
            firstNonEmpty = strVal.toLowerCase();
          }
        }
        obj[headers[cIdx]] = val;
      }
    }
    if (!hasValue) continue;
    if (
      firstNonEmpty === 'total' ||
      firstNonEmpty === 'grand total' ||
      firstNonEmpty === 'sub total' ||
      firstNonEmpty === 'subtotal' ||
      firstNonEmpty.startsWith('total:') ||
      firstNonEmpty.startsWith('total ')
    ) {
      continue;
    }
    rows.push(obj);
  }

  return { headers, rows, headerRowIndex: bestIdx };
}

function hasAnyHeader(headers: string[], candidates: string[]): boolean {
  const normList = headers.map(normHeader);
  const compList = headers.map((h) => compactKey(normHeader(h)));
  return candidates.some((c) => {
    const cn = normHeader(c);
    const cc = compactKey(cn);
    return normList.includes(cn) || compList.includes(cc);
  });
}

/**
 * Classifies a Vyapar sheet automatically based on its sheet name and detected headers.
 */
export function classifyVyaparSheet(
  sheetName: string,
  headers: string[],
  rows: Record<string, unknown>[]
): VyaparSheetKind {
  const sn = sheetName.toLowerCase();

  const hasItemName = hasAnyHeader(headers, ['Item Name', 'Product Name', 'Item']);
  const hasPartyName = hasAnyHeader(headers, ['Party Name', 'Customer Name', 'Supplier Name', 'Name']);
  const hasInvoiceNo = hasAnyHeader(headers, [
    'Invoice No.',
    'Invoice No',
    'Invoice No./Txn No.',
    'Invoice No/Txn No',
    'Ref No.',
    'Ref No',
    'Ref. No.',
    'Bill No.',
    'Bill No',
    'Order No.',
    'Order No',
    'Receipt No',
  ]);
  const hasDate = hasAnyHeader(headers, ['Date', 'Invoice Date', 'Bill Date', 'Sale Date', 'Purchase Date']);
  const hasQty = hasAnyHeader(headers, ['Quantity', 'Qty']);
  const hasUnitPrice = hasAnyHeader(headers, [
    'UnitPrice',
    'Unit Price',
    'Price/ Unit',
    'Price/Unit',
    'Rate',
    'Price',
  ]);
  const hasStockOrCatalogPrice = hasAnyHeader(headers, [
    'Sale Price',
    'Retail Price',
    'Selling Price',
    'Wholesale Price',
    'Purchase Price',
    'Current Stock',
    'Opening Stock',
    'Stock Qty',
    'Stock Quantity',
    'Opening Stock Qty',
    'Min Stock',
  ]);
  const hasPartyBalanceCols = hasAnyHeader(headers, [
    'Receivable Balance',
    'Payable Balance',
    'To Receive',
    'To Pay',
    'Opening Balance',
    'Current Balance',
    'Phone No.',
    'Phone No',
    'Phone Number',
    'Mobile',
    'Billing Address',
    'Address',
    'GSTIN',
  ]);
  const hasTxType = hasAnyHeader(headers, ['Transaction Type', 'Type', 'Txn Type']);
  const hasTotals = hasAnyHeader(headers, [
    'Total Amount',
    'Total',
    'Net Total',
    'Amount',
    'Received',
    'Received/Paid',
    'Paid',
    'Balance',
    'Balance Due',
  ]);

  // 1. Vyapar Sheet 2 "Item Details" inside Sale/Purchase Excel exports
  if (
    hasItemName &&
    hasQty &&
    (hasInvoiceNo || sn.includes('item detail')) &&
    (hasUnitPrice || hasDate || hasTotals) &&
    !hasStockOrCatalogPrice
  ) {
    if (sn.includes('purchase')) return 'PURCHASE_ITEM_DETAILS';
    const sampleTxTypes = rows
      .slice(0, 15)
      .map((r) => String(pickCell(r, ['Transaction Type', 'Type']) ?? '').toLowerCase());
    if (sampleTxTypes.some((t) => t.includes('purchase')) && !sampleTxTypes.some((t) => t.includes('sale'))) {
      return 'PURCHASE_ITEM_DETAILS';
    }
    return 'SALE_ITEM_DETAILS';
  }

  // 2. Items catalog sheet
  if (hasItemName && hasStockOrCatalogPrice && !hasInvoiceNo) {
    return 'ITEMS';
  }
  if ((sn.includes('item') || sn.includes('stock') || sn.includes('product')) && hasItemName && !hasInvoiceNo) {
    return 'ITEMS';
  }

  // 3. All Transactions / Daybook (mixed Sale, Purchase, Payment-In, Payment-Out)
  if (hasDate && hasTxType && hasTotals) {
    const types = new Set(
      rows
        .slice(0, 40)
        .map((r) => String(pickCell(r, ['Transaction Type', 'Type', 'Txn Type']) ?? '').toLowerCase())
        .filter(Boolean)
    );
    const hasSaleType = Array.from(types).some((t) => t.includes('sale'));
    const hasPurchaseType = Array.from(types).some((t) => t.includes('purchase'));
    const hasPaymentType = Array.from(types).some((t) => t.includes('payment'));
    const distinctKinds = [hasSaleType, hasPurchaseType, hasPaymentType].filter(Boolean).length;
    if (distinctKinds >= 2 || sn.includes('all transaction') || sn.includes('day book') || sn.includes('daybook')) {
      return 'ALL_TRANSACTIONS';
    }
    if (hasPaymentType && !hasSaleType && !hasPurchaseType) return 'PAYMENTS';
    if (hasPurchaseType && !hasSaleType) return 'PURCHASES';
    if (hasSaleType) return 'SALES';
  }

  // 4. Purchase Report
  if (sn.includes('purchase') && hasDate && hasTotals) {
    return 'PURCHASES';
  }

  // 5. Payment Report
  if ((sn.includes('payment') || sn.includes('receipt')) && hasDate && hasTotals && !hasItemName) {
    return 'PAYMENTS';
  }

  // 6. Sale Report
  if ((sn.includes('sale') || sn.includes('invoice') || sn.includes('bill')) && hasDate && hasTotals) {
    return 'SALES';
  }
  if (hasDate && hasInvoiceNo && hasTotals && !hasStockOrCatalogPrice) {
    return 'SALES';
  }

  // 7. Parties Report
  if (hasPartyName && hasPartyBalanceCols && !hasInvoiceNo && !hasItemName) {
    return 'PARTIES';
  }
  if ((sn.includes('part') || sn.includes('customer') || sn.includes('supplier') || sn.includes('contact')) && hasPartyName) {
    return 'PARTIES';
  }

  return 'UNKNOWN';
}

export function parseVyaparItemRows(
  rows: Record<string, unknown>[],
  sourceFile?: string,
  knownHeaders?: string[]
): ParsedVyaparItem[] {
  if (rows.length === 0) return [];
  const picker = createFastColumnPicker(rows, knownHeaders);
  const gName = picker.resolve(['Item Name', 'Item name', 'Product Name', 'Name', 'Item']);
  const gCode = picker.resolve(['Item Code', 'Item code', 'Barcode', 'Code', 'SKU', 'Model No', 'Batch No']);
  const gCat = picker.resolve(['Category', 'Item Category', 'Group']);
  const gSize = picker.resolve(['Size', 'Size Range', 'Description', 'Variant']);
  const gUnit = picker.resolve(['Base Unit', 'Unit', 'Primary Unit', 'Base Unit (x)']);
  const gRetail = picker.resolve(['Sale Price', 'Sale price', 'Retail Price', 'Selling Price', 'Price']);
  const gWholesale = picker.resolve(['Wholesale Price', 'Wholesale price', 'Wholesale Rate']);
  const gPurchase = picker.resolve(['Purchase Price', 'Purchase price', 'Cost Price', 'Buy Price']);
  const gMrp = picker.resolve(['MRP', 'Max Retail Price']);
  const gStock = picker.resolve([
    'Current Stock',
    'Current stock',
    'Stock Qty',
    'Stock Quantity',
    'Opening Stock',
    'Opening Stock Qty',
    'Opening stock quantity',
    'Qty',
  ]);
  const gMinStock = picker.resolve(['Min Stock', 'Minimum Stock', 'Minimum Stock Qty', 'Low Stock']);
  const gDisc = picker.resolve(['Disc. On Sale Price', 'Discount On Sale Price', 'Sale Discount', 'Discount']);
  const gDiscType = picker.resolve(['Discount Type', 'Disc Type', 'Disc. Type']);

  const out: ParsedVyaparItem[] = [];
  for (let idx = 0; idx < rows.length; idx += 1) {
    const row = rows[idx];
    const name = String(gName(row) ?? '').trim();
    if (!name) continue;

    const rawCode = String(gCode(row) ?? '').trim();
    const barcode = (rawCode || `VYP${String(1001 + idx)}`).toUpperCase();
    const category = String(gCat(row) ?? 'GENERAL').trim().toUpperCase();
    const sizeRange = String(gSize(row) ?? 'FREE SIZE').trim().toUpperCase();
    const unit = String(gUnit(row) ?? 'PCS').trim().toUpperCase();

    const retailPrice = round2(parseVyaparNumber(gRetail(row)));
    const wholesalePrice = round2(parseVyaparNumber(gWholesale(row)));
    const purchasePrice = round2(parseVyaparNumber(gPurchase(row)));
    const mrp = round2(parseVyaparNumber(gMrp(row), retailPrice));
    const currentStock = round2(parseVyaparNumber(gStock(row)));
    const minStockAlert = round2(parseVyaparNumber(gMinStock(row), 5));

    const rawDiscCell = gDisc(row);
    const rawDiscStr = String(rawDiscCell ?? '');
    const defaultDiscountValue = round2(parseVyaparNumber(rawDiscCell, 0));
    const rawDiscType = String(gDiscType(row) ?? '').toUpperCase();

    let defaultDiscountType: DiscountType = 'PERCENT';
    if (
      rawDiscType.includes('AMT') ||
      rawDiscType.includes('FLAT') ||
      rawDiscType.includes('AMOUNT') ||
      rawDiscType.includes('₹') ||
      rawDiscStr.includes('₹')
    ) {
      defaultDiscountType = 'FLAT';
    } else if (rawDiscType.includes('PER') || rawDiscType.includes('%') || rawDiscStr.includes('%')) {
      defaultDiscountType = 'PERCENT';
    } else if (defaultDiscountValue > 100) {
      defaultDiscountType = 'FLAT';
    }

    out.push({
      barcode,
      name,
      category: category || 'GENERAL',
      sizeRange: sizeRange || 'FREE SIZE',
      unit: unit || 'PCS',
      retailPrice,
      defaultDiscountValue,
      defaultDiscountType,
      wholesalePrice,
      purchasePrice,
      mrp: mrp || retailPrice,
      currentStock,
      minStockAlert,
      taxRate: 0,
      isActive: true,
      sourceFile,
    });
  }
  return out;
}

export function parseVyaparPartyRows(
  rows: Record<string, unknown>[],
  sourceFile?: string,
  knownHeaders?: string[]
): ParsedVyaparParty[] {
  if (rows.length === 0) return [];
  const picker = createFastColumnPicker(rows, knownHeaders);
  const gName = picker.resolve(['Party Name', 'Name', 'Customer Name', 'Supplier Name']);
  const gMobile = picker.resolve([
    'Phone No.',
    'Phone No',
    'Phone Number',
    'Mobile',
    'Mobile No',
    'Mobile No.',
    'Contact No.',
    'Contact No',
    'Phone',
  ]);
  const gAddr = picker.resolve(['Address', 'Billing Address', 'Shipping Address']);
  const gGstin = picker.resolve(['GSTIN', 'GST No.', 'GST No', 'GST Number']);
  const gEmail = picker.resolve(['Email', 'Email ID']);
  const gNotes = picker.resolve(['Notes', 'Remarks', 'Additional Field', 'Additional Field 1', 'Description']);
  const gRec = picker.resolve(['Receivable Balance', 'To Receive', 'Receivable']);
  const gPay = picker.resolve(['Payable Balance', 'To Pay', 'Payable']);
  const gBal = picker.resolve(['Current Balance', 'Balance', 'Opening Balance', 'Closing Balance']);
  const gBalType = picker.resolve(['Balance Type', 'Receivable/Payable', 'Dr/Cr', 'Type']);
  const gOpening = picker.resolve(['Opening Balance']);
  const gPartyType = picker.resolve(['Party Type', 'Party Group', 'Group', 'Category']);

  const out: ParsedVyaparParty[] = [];

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const rawName = String(gName(row) ?? '').trim();
    const mobile = normalizeIndianMobile(gMobile(row));

    const name = rawName || mobile;
    if (!name) continue;

    const address = String(gAddr(row) ?? '').trim();
    const gstin = String(gGstin(row) ?? '').trim().toUpperCase();
    const email = String(gEmail(row) ?? '').trim();
    const rawNotes = String(gNotes(row) ?? '').trim();
    const notes = email && rawNotes ? `Email: ${email} · ${rawNotes}` : email ? `Email: ${email}` : rawNotes;

    const recCell = gRec(row);
    const payCell = gPay(row);
    const balCell = gBal(row);
    const balType = String(gBalType(row) ?? '').toLowerCase();

    let currentBalance = 0;
    const recNum = parseVyaparNumber(recCell, 0);
    const payNum = parseVyaparNumber(payCell, 0);
    if (recCell !== undefined || payCell !== undefined) {
      currentBalance = round2(Math.abs(recNum) - Math.abs(payNum));
    } else if (balCell !== undefined) {
      const rawBalStr = String(balCell).toLowerCase();
      const balVal = parseVyaparNumber(balCell, 0);
      if (
        balType.includes('pay') ||
        balType.includes('cr') ||
        rawBalStr.includes('to pay') ||
        rawBalStr.includes('cr')
      ) {
        currentBalance = -Math.abs(balVal);
      } else if (
        balType.includes('rec') ||
        balType.includes('dr') ||
        rawBalStr.includes('to receive') ||
        rawBalStr.includes('dr')
      ) {
        currentBalance = Math.abs(balVal);
      } else {
        currentBalance = round2(balVal);
      }
    }

    const openingCell = gOpening(row);
    const openingBalance =
      openingCell !== undefined ? round2(parseVyaparNumber(openingCell, currentBalance)) : currentBalance;

    const rawType = String(gPartyType(row) ?? '').toLowerCase();
    const nameLower = name.toLowerCase();

    let partyType: PartyType = 'RETAIL';
    if (rawType.includes('both')) {
      partyType = 'BOTH';
    } else if (rawType.includes('supplier') || rawType.includes('vendor')) {
      partyType = 'SUPPLIER';
    } else if (rawType.includes('wholesale') || rawType.includes('dealer') || rawType.includes('b2b')) {
      partyType = 'WHOLESALE';
    } else if (rawType.includes('retail') || rawType.includes('customer')) {
      partyType = 'RETAIL';
    } else if (currentBalance < 0 || (payNum > 0 && recNum === 0)) {
      partyType = 'SUPPLIER';
    } else if (
      /\b(wholesale|agency|agencies|traders|garments|textile|textiles|enterprise|enterprises|collection|fashion)\b/i.test(
        nameLower
      )
    ) {
      partyType = 'WHOLESALE';
    }

    out.push({
      name,
      mobile,
      partyType,
      address,
      openingBalance,
      currentBalance,
      gstin,
      loyaltyPoints: 0,
      notes,
      sourceFile,
    });
  }

  return out;
}

function makeInvoiceJoinKey(invoiceNo: string): string {
  return invoiceNo
    .trim()
    .replace(/^#/, '')
    .replace(/^inv[-\s]*/i, '')
    .toUpperCase();
}

function parseItemDetailRows(
  rows: Record<string, unknown>[],
  knownHeaders?: string[],
  dateCache: Map<string, string> = new Map(),
  fallbackIso: string = new Date().toISOString()
): RawItemDetailRow[] {
  if (rows.length === 0) return [];
  const picker = createFastColumnPicker(rows, knownHeaders);
  const gItemName = picker.resolve(['Item Name', 'Item name', 'Product Name', 'Item']);
  const gInvNo = picker.resolve([
    'Invoice No.',
    'Invoice No',
    'Invoice No./Txn No.',
    'Invoice No/Txn No',
    'Ref No.',
    'Ref No',
    'Ref. No.',
    'Bill No.',
    'Bill No',
    'Order No.',
    'Order No',
  ]);
  const gQty = picker.resolve(['Quantity', 'Qty']);
  const gUnitPrice = picker.resolve(['UnitPrice', 'Unit Price', 'Price/ Unit', 'Price/Unit', 'Sale Price', 'Rate', 'Price']);
  const gMrp = picker.resolve(['MRP']);
  const gDiscAmt = picker.resolve(['Discount Amount', 'Discount', 'Disc. Amount', 'Disc Amt']);
  const gDiscPct = picker.resolve(['Discount %', 'Discount Percent', 'Disc %', 'Discount Percentage']);
  const gAmount = picker.resolve(['Amount', 'Total', 'Line Total', 'Net Amount', 'Total Amount']);
  const gCode = picker.resolve(['Item Code', 'Item code', 'Barcode', 'Code', 'SKU']);
  const gSize = picker.resolve(['Size', 'Size Range', 'Description', 'Batch No']);
  const gUnit = picker.resolve(['Unit', 'Base Unit']);
  const gDate = picker.resolve(['Date', 'Invoice Date', 'Bill Date']);
  const gParty = picker.resolve(['Party Name', 'Customer Name', 'Party']);
  const gTxType = picker.resolve(['Transaction Type', 'Type']);

  const out: RawItemDetailRow[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const itemName = String(gItemName(row) ?? '').trim();
    if (!itemName) continue;

    const invoiceNo = String(gInvNo(row) ?? '').trim().replace(/^#/, '');
    if (!invoiceNo) continue;

    const qty = round2(parseVyaparNumber(gQty(row), 1));
    const unitPrice = round2(parseVyaparNumber(gUnitPrice(row)));
    const mrp = round2(parseVyaparNumber(gMrp(row), unitPrice));
    const rawDiscAmt = parseVyaparNumber(gDiscAmt(row), 0);
    const rawDiscPct = parseVyaparNumber(gDiscPct(row), 0);
    const gross = round2(Math.abs(qty) * unitPrice);

    let discountAmount = round2(Math.abs(rawDiscAmt));
    let discountValue = discountAmount;
    let discountType: DiscountType = 'FLAT';

    if (rawDiscPct > 0) {
      discountType = 'PERCENT';
      discountValue = round2(rawDiscPct);
      if (discountAmount === 0 && gross > 0) {
        discountAmount = round2((gross * rawDiscPct) / 100);
      }
    }

    const explicitAmount = gAmount(row);
    const computedLineTotal =
      explicitAmount !== undefined
        ? round2(parseVyaparNumber(explicitAmount, gross - discountAmount))
        : round2(Math.max(0, gross - discountAmount));

    const barcode = String(gCode(row) ?? '').trim().toUpperCase();
    const sizeRange = String(gSize(row) ?? '').trim();
    const unit = String(gUnit(row) ?? 'PCS').trim().toUpperCase();

    out.push({
      refKey: makeInvoiceJoinKey(invoiceNo),
      invoiceNo,
      dateIso: parseVyaparDateCached(gDate(row), dateCache, fallbackIso),
      partyName: String(gParty(row) ?? '').trim(),
      txType: String(gTxType(row) ?? '').trim(),
      barcode: barcode || itemName.slice(0, 10).replace(/\s+/g, '').toUpperCase(),
      itemName,
      sizeRange,
      qty,
      unit: unit || 'PCS',
      unitPrice,
      mrp: mrp || unitPrice,
      discountValue,
      discountType,
      discountAmount,
      lineTotal: computedLineTotal,
    });
  }

  return out;
}

function buildSalesFromRows(
  rows: Record<string, unknown>[],
  knownHeaders: string[] | undefined,
  detailMap: Map<string, RawItemDetailRow[]>,
  dateCache: Map<string, string>,
  fallbackIso: string,
  sourceFile?: string
): ParsedVyaparSale[] {
  if (rows.length === 0) return [];
  const picker = createFastColumnPicker(rows, knownHeaders);
  const gTxType = picker.resolve(['Transaction Type', 'Type', 'Txn Type']);
  const gInvNo = picker.resolve([
    'Invoice No.',
    'Invoice No',
    'Invoice No./Txn No.',
    'Invoice No/Txn No',
    'Ref No.',
    'Ref No',
    'Ref. No.',
    'Bill No.',
    'Bill No',
    'Order No.',
    'Order No',
  ]);
  const gParty = picker.resolve(['Party Name', 'Customer Name', 'Party', 'Customer']);
  const gMobile = picker.resolve([
    'Party Phone No.',
    'Party Phone No',
    'Phone No.',
    'Phone No',
    'Phone Number',
    'Mobile',
    'Contact No.',
  ]);
  const gTotal = picker.resolve(['Total Amount', 'Total', 'Net Total', 'Amount', 'Grand Total']);
  const gDate = picker.resolve(['Date', 'Invoice Date', 'Bill Date', 'Sale Date']);
  const gReceived = picker.resolve([
    'Received/Paid Amount',
    'Received',
    'Received/Paid',
    'Paid Amount',
    'Amount Received',
  ]);
  const gBalance = picker.resolve(['Balance Due', 'Balance', 'Due Amount']);
  const gPayMode = picker.resolve(['Payment Type', 'Payment Mode', 'Mode']);
  const gCashCol = picker.resolve(['Cash']);
  const gCardCol = picker.resolve(['CARD SWIPE', 'Card', 'Card Swipe']);
  const gGpayCol = picker.resolve(['GPAY', 'GPay']);
  const gPhonePeCol = picker.resolve(['PHONEPE', 'PhonePe', 'UPI']);
  const gRemarks = picker.resolve(['Description', 'Remarks', 'Notes']);
  const gPricing = picker.resolve(['Pricing Mode', 'Price Type']);
  const gHeaderDisc = picker.resolve(['Discount', 'Discount Amount', 'Total Discount']);

  const sales: ParsedVyaparSale[] = [];

  for (let idx = 0; idx < rows.length; idx += 1) {
    const row = rows[idx];
    const txTypeRaw = String(gTxType(row) ?? 'Sale').toLowerCase();

    if (
      txTypeRaw &&
      !txTypeRaw.includes('sale') &&
      !txTypeRaw.includes('invoice') &&
      !txTypeRaw.includes('credit note') &&
      !txTypeRaw.includes('estimate')
    ) {
      continue;
    }

    const rawInvNo = String(gInvNo(row) ?? '').trim().replace(/^#/, '');
    const rawParty = String(gParty(row) ?? '').trim();
    const mobileFromCol = normalizeIndianMobile(gMobile(row));

    const partyDigitsOnly = rawParty.replace(/\D/g, '');
    const partyLooksLikeMobile =
      partyDigitsOnly.length === 10 && rawParty.replace(/[\d\s+\-()]/g, '') === '';
    const customerMobile = mobileFromCol || (partyLooksLikeMobile ? partyDigitsOnly : '');
    const customerName = rawParty || customerMobile || 'Walk-in Customer';

    const netTotal = round2(Math.abs(parseVyaparNumber(gTotal(row))));
    if (!rawInvNo && netTotal === 0 && !rawParty) continue;

    const invoiceNo = rawInvNo || `VYP-S-${idx + 1}`;
    const saleDate = parseVyaparDateCached(gDate(row), dateCache, fallbackIso);

    const receivedCell = gReceived(row);
    const balanceCell = gBalance(row);

    let amountReceived =
      receivedCell !== undefined ? round2(Math.abs(parseVyaparNumber(receivedCell, 0))) : netTotal;
    const balanceDue =
      balanceCell !== undefined
        ? round2(Math.max(0, parseVyaparNumber(balanceCell, 0)))
        : round2(Math.max(0, netTotal - amountReceived));

    if (receivedCell === undefined && balanceCell !== undefined) {
      amountReceived = round2(Math.max(0, netTotal - balanceDue));
    }

    const cashSplit = round2(Math.max(0, parseVyaparNumber(gCashCol(row), 0)));
    const cardSplit = round2(Math.max(0, parseVyaparNumber(gCardCol(row), 0)));
    const upiSplit = round2(
      Math.max(0, parseVyaparNumber(gGpayCol(row), 0)) +
        Math.max(0, parseVyaparNumber(gPhonePeCol(row), 0))
    );
    const splitList: Sale['paymentSplit'] = [];
    if (cashSplit > 0) splitList.push({ mode: 'CASH', amount: cashSplit });
    if (cardSplit > 0) splitList.push({ mode: 'CARD', amount: cardSplit });
    if (upiSplit > 0) splitList.push({ mode: 'PHONEPE', amount: upiSplit });

    const paymentMode: PaymentMode =
      splitList.length > 1
        ? 'SPLIT'
        : normalizeVyaparPaymentMode(gPayMode(row), amountReceived, balanceDue);

    const docType: Sale['docType'] =
      txTypeRaw.includes('return') || txTypeRaw.includes('credit note')
        ? 'RETURN'
        : txTypeRaw.includes('estimate') || txTypeRaw.includes('quotation')
          ? 'ESTIMATE'
          : 'SALE';

    const remarks = String(gRemarks(row) ?? '').trim();
    const pricingRaw = String(gPricing(row) ?? '').toUpperCase();
    const pricingMode: PricingMode = pricingRaw.includes('WHOLESALE') ? 'WHOLESALE' : 'RETAIL';

    const joinKey = makeInvoiceJoinKey(invoiceNo);
    const matchedDetails = detailMap.get(joinKey) ?? [];

    let items: SaleLineInput[];
    let subtotal: number;
    let itemDiscountTotal: number;
    let billDiscountAmount: number;
    let additionalCharges = 0;

    if (matchedDetails.length > 0) {
      items = new Array(matchedDetails.length);
      let sub = 0;
      let discTot = 0;
      let linesSum = 0;
      for (let j = 0; j < matchedDetails.length; j += 1) {
        const d = matchedDetails[j];
        items[j] = {
          barcode: d.barcode,
          itemName: d.itemName,
          sizeRange: d.sizeRange,
          qty: d.qty,
          unit: d.unit,
          unitPrice: d.unitPrice,
          mrp: d.mrp,
          discountValue: d.discountValue,
          discountType: d.discountType,
          discountAmount: d.discountAmount,
          lineTotal: d.lineTotal,
          purchasePriceSnapshot: 0,
        };
        sub += d.qty * d.unitPrice;
        discTot += d.discountAmount;
        linesSum += d.lineTotal;
      }
      subtotal = round2(sub);
      itemDiscountTotal = round2(discTot);
      const diff = round2(round2(linesSum) - netTotal);
      if (diff > 0.01) {
        billDiscountAmount = diff;
      } else if (diff < -0.01) {
        billDiscountAmount = 0;
        additionalCharges = round2(Math.abs(diff));
      } else {
        billDiscountAmount = 0;
      }
    } else {
      const headerDisc = round2(Math.abs(parseVyaparNumber(gHeaderDisc(row), 0)));
      subtotal = round2(netTotal + headerDisc);
      itemDiscountTotal = 0;
      billDiscountAmount = headerDisc;
      items = [
        {
          barcode: 'VYAPAR',
          itemName: `Vyapar Bill #${invoiceNo} Items`,
          sizeRange: '',
          qty: 1,
          unit: 'PCS',
          unitPrice: subtotal,
          mrp: subtotal,
          discountValue: 0,
          discountType: 'FLAT',
          discountAmount: 0,
          lineTotal: subtotal,
          purchasePriceSnapshot: 0,
        },
      ];
    }

    sales.push({
      docType,
      invoiceNo,
      saleDate,
      customerName,
      customerMobile,
      pricingMode,
      subtotal,
      itemDiscountTotal,
      billDiscountValue: billDiscountAmount,
      billDiscountType: 'FLAT',
      billDiscountAmount,
      additionalCharges,
      netTotal: netTotal || round2(Math.max(0, subtotal - itemDiscountTotal - billDiscountAmount + additionalCharges)),
      amountReceived,
      balanceDue,
      paymentMode,
      paymentSplit: splitList.length > 1 ? splitList : [],
      remarks,
      items,
      sourceFile,
    });
  }

  return sales;
}

function buildPurchasesFromRows(
  rows: Record<string, unknown>[],
  knownHeaders: string[] | undefined,
  detailMap: Map<string, RawItemDetailRow[]>,
  dateCache: Map<string, string>,
  fallbackIso: string,
  sourceFile?: string
): ParsedVyaparPurchase[] {
  if (rows.length === 0) return [];
  const picker = createFastColumnPicker(rows, knownHeaders);
  const gTxType = picker.resolve(['Transaction Type', 'Type', 'Txn Type']);
  const gBillNo = picker.resolve([
    'Bill No.',
    'Bill No',
    'Invoice No.',
    'Invoice No',
    'Invoice No./Txn No.',
    'Ref No.',
    'Ref No',
    'Ref. No.',
    'Purchase No',
  ]);
  const gSupplier = picker.resolve(['Party Name', 'Supplier Name', 'Supplier', 'Party']);
  const gTotal = picker.resolve(['Total Amount', 'Total', 'Amount', 'Grand Total']);
  const gDate = picker.resolve(['Date', 'Purchase Date', 'Bill Date', 'Invoice Date']);
  const gPaid = picker.resolve(['Paid', 'Received/Paid', 'Received/Paid Amount', 'Amount Paid', 'Paid Amount']);
  const gBalance = picker.resolve(['Balance Due', 'Balance', 'Due Amount']);
  const gPayMode = picker.resolve(['Payment Type', 'Payment Mode', 'Mode']);
  const gNotes = picker.resolve(['Description', 'Notes', 'Remarks']);

  const out: ParsedVyaparPurchase[] = [];
  for (let idx = 0; idx < rows.length; idx += 1) {
    const row = rows[idx];
    const txTypeRaw = String(gTxType(row) ?? 'Purchase').toLowerCase();
    if (txTypeRaw && !txTypeRaw.includes('purchase') && !txTypeRaw.includes('debit note')) {
      continue;
    }

    const rawBillNo = String(gBillNo(row) ?? '').trim().replace(/^#/, '');
    const supplierName = String(gSupplier(row) ?? '').trim();
    const totalAmount = round2(Math.abs(parseVyaparNumber(gTotal(row))));
    if (!rawBillNo && totalAmount === 0 && !supplierName) continue;

    const purchaseNo = rawBillNo || `VYP-P-${idx + 1}`;
    const purchaseDate = parseVyaparDateCached(gDate(row), dateCache, fallbackIso);

    const paidCell = gPaid(row);
    const balCell = gBalance(row);

    let amountPaid =
      paidCell !== undefined ? round2(Math.abs(parseVyaparNumber(paidCell, 0))) : totalAmount;
    const balanceDue =
      balCell !== undefined
        ? round2(Math.max(0, parseVyaparNumber(balCell, 0)))
        : round2(Math.max(0, totalAmount - amountPaid));
    if (paidCell === undefined && balCell !== undefined) {
      amountPaid = round2(Math.max(0, totalAmount - balanceDue));
    }

    const rawMode = normalizeVyaparPaymentMode(gPayMode(row), amountPaid, balanceDue);
    const paymentMode: Exclude<PaymentMode, 'SPLIT'> = rawMode === 'SPLIT' ? 'CASH' : rawMode;
    const notes = String(gNotes(row) ?? '').trim();

    const matchedDetails = detailMap.get(makeInvoiceJoinKey(purchaseNo)) ?? [];
    const items: PurchaseLineInput[] =
      matchedDetails.length > 0
        ? matchedDetails.map((d) => ({
            barcode: d.barcode,
            itemName: d.itemName,
            sizeRange: d.sizeRange,
            qty: d.qty,
            unit: d.unit,
            purchaseRate: d.unitPrice,
            retailPriceSnapshot: d.mrp || d.unitPrice,
            wholesalePriceSnapshot: 0,
            lineTotal: d.lineTotal,
          }))
        : [
            {
              barcode: 'VYAPAR-PUR',
              itemName: `Vyapar Purchase #${purchaseNo} Items`,
              sizeRange: '',
              qty: 1,
              unit: 'PCS',
              purchaseRate: totalAmount,
              retailPriceSnapshot: 0,
              wholesalePriceSnapshot: 0,
              lineTotal: totalAmount,
            },
          ];

    out.push({
      purchaseNo,
      supplierBillNo: rawBillNo,
      purchaseDate,
      supplierName: supplierName || 'Vyapar Supplier',
      totalAmount,
      amountPaid,
      balanceDue,
      paymentMode,
      notes,
      items,
      sourceFile,
    });
  }
  return out;
}

function buildPaymentsFromRows(
  rows: Record<string, unknown>[],
  knownHeaders: string[] | undefined,
  sheetName: string,
  dateCache: Map<string, string>,
  fallbackIso: string,
  sourceFile?: string
): ParsedVyaparPayment[] {
  if (rows.length === 0) return [];
  const picker = createFastColumnPicker(rows, knownHeaders);
  const gTxType = picker.resolve(['Transaction Type', 'Type', 'Txn Type', 'Payment Type']);
  const gAmt = picker.resolve(['Received', 'Paid', 'Received/Paid', 'Received/Paid Amount', 'Total Amount', 'Total', 'Amount']);
  const gParty = picker.resolve(['Party Name', 'Customer Name', 'Supplier Name', 'Party']);
  const gDate = picker.resolve(['Date', 'Payment Date']);
  const gMode = picker.resolve(['Payment Mode', 'Payment Type', 'Mode']);
  const gRef = picker.resolve(['Receipt No', 'Ref No.', 'Ref No', 'Invoice No.', 'Invoice No']);
  const gDesc = picker.resolve(['Description', 'Notes', 'Remarks']);

  const out: ParsedVyaparPayment[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const txTypeRaw = String(gTxType(row) ?? sheetName).toLowerCase();

    let paymentType: PaymentRecord['paymentType'];
    if (txTypeRaw.includes('payment-out') || txTypeRaw.includes('payment out') || txTypeRaw.includes('paid')) {
      paymentType = 'PAYMENT_OUT';
    } else if (txTypeRaw.includes('payment-in') || txTypeRaw.includes('payment in') || txTypeRaw.includes('receipt')) {
      paymentType = 'PAYMENT_IN';
    } else if (txTypeRaw.includes('transfer')) {
      paymentType = 'TRANSFER';
    } else {
      continue;
    }

    const amount = round2(Math.abs(parseVyaparNumber(gAmt(row))));
    if (amount <= 0) continue;

    const partyName = String(gParty(row) ?? 'Walk-in Customer').trim();
    const paymentDate = parseVyaparDateCached(gDate(row), dateCache, fallbackIso);
    const mode = normalizeVyaparPaymentMode(gMode(row), amount, 0);
    const refNo = String(gRef(row) ?? '').trim();
    const desc = String(gDesc(row) ?? '').trim();
    const notes = refNo && desc ? `Ref #${refNo} · ${desc}` : refNo ? `Ref #${refNo}` : desc;

    out.push({
      paymentType,
      paymentDate,
      partyName,
      amount,
      mode,
      notes,
      sourceFile,
    });
  }
  return out;
}

/**
 * Parses one or more Vyapar workbooks (each provided as ArrayBuffer + fileName) into a unified,
 * previewable migration bundle. Joins multi-sheet Sale/Purchase headers with Item Details
 * automatically (even across separate uploaded files!).
 */
export function parseVyaparWorkbooks(
  files: Array<{ fileName: string; data: ArrayBuffer | Uint8Array; forceKind?: VyaparSheetKind }>
): ParsedVyaparBundle {
  const items: ParsedVyaparItem[] = [];
  const parties: ParsedVyaparParty[] = [];
  const rawSaleHeaderBatches: Array<{ rows: Record<string, unknown>[]; headers: string[]; fileName: string }> = [];
  const rawPurchaseHeaderBatches: Array<{ rows: Record<string, unknown>[]; headers: string[]; fileName: string }> = [];
  const saleDetailRows: RawItemDetailRow[] = [];
  const purchaseDetailRows: RawItemDetailRow[] = [];
  const payments: ParsedVyaparPayment[] = [];
  const sheets: ParsedSheetReport[] = [];
  const warnings: string[] = [];
  const dateCache = new Map<string, string>();
  const fallbackIso = new Date().toISOString();

  for (const file of files) {
    let wb: XLSX.WorkBook;
    try {
      wb = XLSX.read(file.data, {
        type: 'array',
        cellDates: false,
        cellStyles: false,
        cellHTML: false,
        cellNF: false,
        bookVBA: false,
      });
    } catch (err) {
      warnings.push(
        `Could not read "${file.fileName}": ${err instanceof Error ? err.message : 'Unsupported file'}`
      );
      continue;
    }

    for (const sheetName of wb.SheetNames) {
      const sheet = wb.Sheets[sheetName];
      if (!sheet) continue;
      const { headers, rows, headerRowIndex } = extractSheetTable(sheet);
      if (rows.length === 0) {
        sheets.push({
          fileName: file.fileName,
          sheetName,
          detectedKind: 'UNKNOWN',
          rowCount: 0,
          headerRowIndex,
          warnings: ['Sheet has no data rows'],
        });
        continue;
      }

      const detectedKind =
        file.forceKind && wb.SheetNames.length === 1
          ? file.forceKind
          : classifyVyaparSheet(sheetName, headers, rows);

      const sheetWarnings: string[] = [];

      if (detectedKind === 'ITEMS') {
        items.push(...parseVyaparItemRows(rows, file.fileName, headers));
      } else if (detectedKind === 'PARTIES') {
        parties.push(...parseVyaparPartyRows(rows, file.fileName, headers));
      } else if (detectedKind === 'SALE_ITEM_DETAILS') {
        saleDetailRows.push(...parseItemDetailRows(rows, headers, dateCache, fallbackIso));
      } else if (detectedKind === 'PURCHASE_ITEM_DETAILS') {
        purchaseDetailRows.push(...parseItemDetailRows(rows, headers, dateCache, fallbackIso));
      } else if (detectedKind === 'SALES') {
        rawSaleHeaderBatches.push({ rows, headers, fileName: file.fileName });
      } else if (detectedKind === 'PURCHASES') {
        rawPurchaseHeaderBatches.push({ rows, headers, fileName: file.fileName });
      } else if (detectedKind === 'PAYMENTS') {
        payments.push(...buildPaymentsFromRows(rows, headers, sheetName, dateCache, fallbackIso, file.fileName));
      } else if (detectedKind === 'ALL_TRANSACTIONS') {
        rawSaleHeaderBatches.push({ rows, headers, fileName: file.fileName });
        rawPurchaseHeaderBatches.push({ rows, headers, fileName: file.fileName });
        payments.push(...buildPaymentsFromRows(rows, headers, sheetName, dateCache, fallbackIso, file.fileName));
      } else {
        sheetWarnings.push(
          `Could not auto-detect Vyapar data type for sheet "${sheetName}". Ensure column headers like Item Name, Party Name, or Invoice No. are present.`
        );
        warnings.push(`${file.fileName} (${sheetName}): unrecognized columns`);
      }

      sheets.push({
        fileName: file.fileName,
        sheetName,
        detectedKind,
        rowCount: rows.length,
        headerRowIndex,
        warnings: sheetWarnings,
      });
    }
  }

  return finalizeParsedBundle(
    items,
    parties,
    rawSaleHeaderBatches,
    rawPurchaseHeaderBatches,
    saleDetailRows,
    purchaseDetailRows,
    payments,
    sheets,
    warnings,
    dateCache,
    fallbackIso
  );
}

/**
 * Asynchronous, event-loop-yielding version of parseVyaparWorkbooks for UI uploads so
 * large 10k+ row Excel files never freeze the browser tab and can show live progress.
 */
export async function parseVyaparWorkbooksAsync(
  files: Array<{ fileName: string; data: ArrayBuffer | Uint8Array; forceKind?: VyaparSheetKind }>,
  onProgress?: (label: string) => void
): Promise<ParsedVyaparBundle> {
  const yieldFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  const items: ParsedVyaparItem[] = [];
  const parties: ParsedVyaparParty[] = [];
  const rawSaleHeaderBatches: Array<{ rows: Record<string, unknown>[]; headers: string[]; fileName: string }> = [];
  const rawPurchaseHeaderBatches: Array<{ rows: Record<string, unknown>[]; headers: string[]; fileName: string }> = [];
  const saleDetailRows: RawItemDetailRow[] = [];
  const purchaseDetailRows: RawItemDetailRow[] = [];
  const payments: ParsedVyaparPayment[] = [];
  const sheets: ParsedSheetReport[] = [];
  const warnings: string[] = [];
  const dateCache = new Map<string, string>();
  const fallbackIso = new Date().toISOString();

  for (let fIdx = 0; fIdx < files.length; fIdx += 1) {
    const file = files[fIdx];
    onProgress?.(`Reading ${file.fileName} (${fIdx + 1}/${files.length})...`);
    await yieldFrame();

    let wb: XLSX.WorkBook;
    try {
      wb = XLSX.read(file.data, {
        type: 'array',
        cellDates: false,
        cellStyles: false,
        cellHTML: false,
        cellNF: false,
        bookVBA: false,
      });
    } catch (err) {
      warnings.push(
        `Could not read "${file.fileName}": ${err instanceof Error ? err.message : 'Unsupported file'}`
      );
      continue;
    }

    for (let sIdx = 0; sIdx < wb.SheetNames.length; sIdx += 1) {
      const sheetName = wb.SheetNames[sIdx];
      const sheet = wb.Sheets[sheetName];
      if (!sheet) continue;

      onProgress?.(`Extracting ${file.fileName} → ${sheetName}...`);
      await yieldFrame();

      const { headers, rows, headerRowIndex } = extractSheetTable(sheet);
      if (rows.length === 0) {
        sheets.push({
          fileName: file.fileName,
          sheetName,
          detectedKind: 'UNKNOWN',
          rowCount: 0,
          headerRowIndex,
          warnings: ['Sheet has no data rows'],
        });
        continue;
      }

      const detectedKind =
        file.forceKind && wb.SheetNames.length === 1
          ? file.forceKind
          : classifyVyaparSheet(sheetName, headers, rows);

      const sheetWarnings: string[] = [];
      onProgress?.(`Parsing ${rows.length.toLocaleString()} rows in ${sheetName}...`);
      await yieldFrame();

      if (detectedKind === 'ITEMS') {
        items.push(...parseVyaparItemRows(rows, file.fileName, headers));
      } else if (detectedKind === 'PARTIES') {
        parties.push(...parseVyaparPartyRows(rows, file.fileName, headers));
      } else if (detectedKind === 'SALE_ITEM_DETAILS') {
        saleDetailRows.push(...parseItemDetailRows(rows, headers, dateCache, fallbackIso));
      } else if (detectedKind === 'PURCHASE_ITEM_DETAILS') {
        purchaseDetailRows.push(...parseItemDetailRows(rows, headers, dateCache, fallbackIso));
      } else if (detectedKind === 'SALES') {
        rawSaleHeaderBatches.push({ rows, headers, fileName: file.fileName });
      } else if (detectedKind === 'PURCHASES') {
        rawPurchaseHeaderBatches.push({ rows, headers, fileName: file.fileName });
      } else if (detectedKind === 'PAYMENTS') {
        payments.push(...buildPaymentsFromRows(rows, headers, sheetName, dateCache, fallbackIso, file.fileName));
      } else if (detectedKind === 'ALL_TRANSACTIONS') {
        rawSaleHeaderBatches.push({ rows, headers, fileName: file.fileName });
        rawPurchaseHeaderBatches.push({ rows, headers, fileName: file.fileName });
        payments.push(...buildPaymentsFromRows(rows, headers, sheetName, dateCache, fallbackIso, file.fileName));
      } else {
        sheetWarnings.push(
          `Could not auto-detect Vyapar data type for sheet "${sheetName}". Ensure column headers like Item Name, Party Name, or Invoice No. are present.`
        );
        warnings.push(`${file.fileName} (${sheetName}): unrecognized columns`);
      }

      sheets.push({
        fileName: file.fileName,
        sheetName,
        detectedKind,
        rowCount: rows.length,
        headerRowIndex,
        warnings: sheetWarnings,
      });
    }
  }

  onProgress?.('Linking invoices and item line details...');
  await yieldFrame();

  return finalizeParsedBundle(
    items,
    parties,
    rawSaleHeaderBatches,
    rawPurchaseHeaderBatches,
    saleDetailRows,
    purchaseDetailRows,
    payments,
    sheets,
    warnings,
    dateCache,
    fallbackIso
  );
}

function finalizeParsedBundle(
  items: ParsedVyaparItem[],
  parties: ParsedVyaparParty[],
  rawSaleHeaderBatches: Array<{ rows: Record<string, unknown>[]; headers: string[]; fileName: string }>,
  rawPurchaseHeaderBatches: Array<{ rows: Record<string, unknown>[]; headers: string[]; fileName: string }>,
  saleDetailRows: RawItemDetailRow[],
  purchaseDetailRows: RawItemDetailRow[],
  payments: ParsedVyaparPayment[],
  sheets: ParsedSheetReport[],
  warnings: string[],
  dateCache: Map<string, string>,
  fallbackIso: string
): ParsedVyaparBundle {
  const saleDetailMap = new Map<string, RawItemDetailRow[]>();
  for (let i = 0; i < saleDetailRows.length; i += 1) {
    const d = saleDetailRows[i];
    const arr = saleDetailMap.get(d.refKey);
    if (arr) arr.push(d);
    else saleDetailMap.set(d.refKey, [d]);
  }

  const purchaseDetailMap = new Map<string, RawItemDetailRow[]>();
  for (let i = 0; i < purchaseDetailRows.length; i += 1) {
    const d = purchaseDetailRows[i];
    const arr = purchaseDetailMap.get(d.refKey);
    if (arr) arr.push(d);
    else purchaseDetailMap.set(d.refKey, [d]);
  }

  const sales: ParsedVyaparSale[] = [];
  const seenSaleKeys = new Set<string>();

  for (let i = 0; i < rawSaleHeaderBatches.length; i += 1) {
    const batch = rawSaleHeaderBatches[i];
    const batchSales = buildSalesFromRows(
      batch.rows,
      batch.headers,
      saleDetailMap,
      dateCache,
      fallbackIso,
      batch.fileName
    );
    for (let j = 0; j < batchSales.length; j += 1) {
      const built = batchSales[j];
      sales.push(built);
      seenSaleKeys.add(makeInvoiceJoinKey(built.invoiceNo));
    }
  }

  for (const [refKey, lines] of saleDetailMap.entries()) {
    if (seenSaleKeys.has(refKey)) continue;
    const first = lines[0];
    const saleItems: SaleLineInput[] = lines.map((d) => ({
      barcode: d.barcode,
      itemName: d.itemName,
      sizeRange: d.sizeRange,
      qty: d.qty,
      unit: d.unit,
      unitPrice: d.unitPrice,
      mrp: d.mrp,
      discountValue: d.discountValue,
      discountType: d.discountType,
      discountAmount: d.discountAmount,
      lineTotal: d.lineTotal,
      purchasePriceSnapshot: 0,
    }));
    const subtotal = round2(saleItems.reduce((s, l) => s + l.qty * l.unitPrice, 0));
    const itemDiscountTotal = round2(saleItems.reduce((s, l) => s + l.discountAmount, 0));
    const netTotal = round2(saleItems.reduce((s, l) => s + l.lineTotal, 0));
    const partyDigits = first.partyName.replace(/\D/g, '');
    const isMob = partyDigits.length === 10 && first.partyName.replace(/[\d\s+\-()]/g, '') === '';
    sales.push({
      docType: first.txType.toLowerCase().includes('return') ? 'RETURN' : 'SALE',
      invoiceNo: first.invoiceNo,
      saleDate: first.dateIso,
      customerName: first.partyName || 'Walk-in Customer',
      customerMobile: isMob ? partyDigits : '',
      pricingMode: 'RETAIL',
      subtotal,
      itemDiscountTotal,
      billDiscountValue: 0,
      billDiscountType: 'FLAT',
      billDiscountAmount: 0,
      additionalCharges: 0,
      netTotal,
      amountReceived: netTotal,
      balanceDue: 0,
      paymentMode: 'CASH',
      paymentSplit: [],
      remarks: '',
      items: saleItems,
    });
  }

  const purchases: ParsedVyaparPurchase[] = [];
  const seenPurchaseKeys = new Set<string>();
  for (let i = 0; i < rawPurchaseHeaderBatches.length; i += 1) {
    const batch = rawPurchaseHeaderBatches[i];
    const batchPurchases = buildPurchasesFromRows(
      batch.rows,
      batch.headers,
      purchaseDetailMap,
      dateCache,
      fallbackIso,
      batch.fileName
    );
    for (let j = 0; j < batchPurchases.length; j += 1) {
      const built = batchPurchases[j];
      purchases.push(built);
      seenPurchaseKeys.add(makeInvoiceJoinKey(built.purchaseNo));
    }
  }

  for (const [refKey, lines] of purchaseDetailMap.entries()) {
    if (seenPurchaseKeys.has(refKey)) continue;
    const first = lines[0];
    const purchaseItems: PurchaseLineInput[] = lines.map((d) => ({
      barcode: d.barcode,
      itemName: d.itemName,
      sizeRange: d.sizeRange,
      qty: d.qty,
      unit: d.unit,
      purchaseRate: d.unitPrice,
      retailPriceSnapshot: d.mrp || d.unitPrice,
      wholesalePriceSnapshot: 0,
      lineTotal: d.lineTotal,
    }));
    const totalAmount = round2(purchaseItems.reduce((s, l) => s + l.lineTotal, 0));
    purchases.push({
      purchaseNo: first.invoiceNo,
      supplierBillNo: first.invoiceNo,
      purchaseDate: first.dateIso,
      supplierName: first.partyName || 'Vyapar Supplier',
      totalAmount,
      amountPaid: totalAmount,
      balanceDue: 0,
      paymentMode: 'CASH',
      notes: '',
      items: purchaseItems,
    });
  }

  return {
    items,
    parties,
    sales,
    purchases,
    payments,
    sheets,
    warnings,
  };
}

export async function parseVyaparFiles(
  files: File[],
  forceKind?: VyaparSheetKind
): Promise<ParsedVyaparBundle> {
  const buffers = await Promise.all(
    files.map(async (f) => ({
      fileName: f.name,
      data: await f.arrayBuffer(),
      forceKind,
    }))
  );
  return parseVyaparWorkbooks(buffers);
}

function extractTrailingNumber(invoiceNo: string): number {
  const m = invoiceNo.trim().match(/(\d+)$/);
  return m ? Number(m[1]) : 0;
}

/**
 * Pure, deterministic snapshot merger for migrating Vyapar items, parties, sales, purchases,
 * and payments into VastraDesk POS. Links partyId/itemId automatically and updates nextInvoiceNo.
 */
export function applyVyaparMigrationToSnapshot(
  currentSnap: AppDataSnapshot,
  bundle: ParsedVyaparBundle,
  options: VyaparMigrationOptions
): { nextSnapshot: AppDataSnapshot; result: VyaparMigrationResult } {
  const now = new Date().toISOString();
  const snap: AppDataSnapshot = {
    settings: { ...currentSnap.settings },
    cashAccounts: currentSnap.cashAccounts.map((a) => ({ ...a })),
    items: currentSnap.items.map((i) => ({ ...i })),
    parties: currentSnap.parties.map((p) => ({ ...p })),
    sales: currentSnap.sales.map((s) => ({ ...s, items: s.items.map((l) => ({ ...l })) })),
    purchases: currentSnap.purchases.map((p) => ({ ...p, items: p.items.map((l) => ({ ...l })) })),
    payments: currentSnap.payments.map((p) => ({ ...p })),
    tagQueue: currentSnap.tagQueue.map((t) => ({ ...t })),
  };

  let demoCleared = false;
  if (options.clearStarterDemoData) {
    const beforeItems = snap.items.length;
    const beforeParties = snap.parties.length;
    snap.items = snap.items.filter((i) => !STARTER_DEMO_BARCODES.has(i.barcode.toUpperCase()));
    snap.parties = snap.parties.filter((p) => !STARTER_DEMO_PARTY_MOBILES.has(p.mobile));
    if (snap.items.length !== beforeItems || snap.parties.length !== beforeParties) {
      demoCleared = true;
    }
  }

  const counts = {
    items: { added: 0, updated: 0, skipped: 0 },
    parties: { added: 0, updated: 0, skipped: 0 },
    sales: { added: 0, updated: 0, skipped: 0 },
    purchases: { added: 0, updated: 0, skipped: 0 },
    payments: { added: 0, updated: 0, skipped: 0 },
  };

  // Build O(1) lookup indices to eliminate quadratic N*M scans on 10k+ row migrations
  const partyIdxByMobile = new Map<string, number>();
  const partyIdxByName = new Map<string, number>();
  const indexPartyAt = (p: Party, idx: number) => {
    const m = normalizeIndianMobile(p.mobile);
    if (m && !partyIdxByMobile.has(m)) partyIdxByMobile.set(m, idx);
    const nl = p.name.trim().toLowerCase();
    if (nl && !partyIdxByName.has(nl)) partyIdxByName.set(nl, idx);
  };
  for (let i = 0; i < snap.parties.length; i += 1) indexPartyAt(snap.parties[i], i);

  // 1. Parties first (so Sales/Purchases/Payments can link partyId!)
  if (options.importParties) {
    for (const raw of bundle.parties) {
      const mobile = normalizeIndianMobile(raw.mobile);
      const nameLower = raw.name.trim().toLowerCase();
      let idx = mobile ? (partyIdxByMobile.get(mobile) ?? -1) : -1;
      if (idx < 0 && nameLower) {
        idx = partyIdxByName.get(nameLower) ?? -1;
      }
      if (idx >= 0) {
        if (options.duplicateStrategy === 'SKIP') {
          counts.parties.skipped += 1;
          continue;
        }
        snap.parties[idx] = {
          ...snap.parties[idx],
          name: raw.name.trim(),
          mobile: mobile || snap.parties[idx].mobile,
          partyType: raw.partyType,
          address: raw.address || snap.parties[idx].address,
          openingBalance: raw.openingBalance,
          currentBalance: raw.currentBalance,
          gstin: raw.gstin || snap.parties[idx].gstin,
          notes: raw.notes || snap.parties[idx].notes,
        };
        indexPartyAt(snap.parties[idx], idx);
        counts.parties.updated += 1;
      } else {
        const created: Party = {
          id: makeId(),
          name: raw.name.trim(),
          mobile,
          partyType: raw.partyType,
          address: raw.address,
          openingBalance: raw.openingBalance,
          currentBalance: raw.currentBalance,
          gstin: raw.gstin,
          loyaltyPoints: raw.loyaltyPoints ?? 0,
          notes: raw.notes,
          createdAt: now,
        };
        const newIdx = snap.parties.length;
        snap.parties.push(created);
        indexPartyAt(created, newIdx);
        counts.parties.added += 1;
      }
    }
  }

  // 2. Items second (so Sales/Purchases line items can link itemId!)
  const itemIdxByBarcode = new Map<string, number>();
  const itemIdxByName = new Map<string, number>();
  const indexItemAt = (it: Item, idx: number) => {
    const bc = it.barcode.trim().toUpperCase();
    if (bc && !itemIdxByBarcode.has(bc)) itemIdxByBarcode.set(bc, idx);
    const nl = it.name.trim().toLowerCase();
    if (nl && !itemIdxByName.has(nl)) itemIdxByName.set(nl, idx);
  };
  for (let i = 0; i < snap.items.length; i += 1) indexItemAt(snap.items[i], i);

  if (options.importItems) {
    for (const raw of bundle.items) {
      const code = raw.barcode.trim().toUpperCase();
      const nameLower = raw.name.trim().toLowerCase();
      let idx = code ? (itemIdxByBarcode.get(code) ?? -1) : -1;
      if (idx < 0 && nameLower) {
        idx = itemIdxByName.get(nameLower) ?? -1;
      }
      if (idx >= 0) {
        if (options.duplicateStrategy === 'SKIP') {
          counts.items.skipped += 1;
          continue;
        }
        snap.items[idx] = {
          ...snap.items[idx],
          barcode: code,
          name: raw.name.trim(),
          category: raw.category,
          sizeRange: raw.sizeRange,
          unit: raw.unit,
          retailPrice: raw.retailPrice,
          defaultDiscountValue: raw.defaultDiscountValue,
          defaultDiscountType: raw.defaultDiscountType,
          wholesalePrice: raw.wholesalePrice,
          purchasePrice: raw.purchasePrice,
          mrp: raw.mrp,
          currentStock: raw.currentStock,
          minStockAlert: raw.minStockAlert,
          taxRate: raw.taxRate,
          isActive: true,
          updatedAt: now,
        };
        indexItemAt(snap.items[idx], idx);
        counts.items.updated += 1;
      } else {
        const created: Item = {
          id: makeId(),
          barcode: code,
          name: raw.name.trim(),
          category: raw.category,
          sizeRange: raw.sizeRange,
          unit: raw.unit,
          retailPrice: raw.retailPrice,
          defaultDiscountValue: raw.defaultDiscountValue,
          defaultDiscountType: raw.defaultDiscountType,
          wholesalePrice: raw.wholesalePrice,
          purchasePrice: raw.purchasePrice,
          mrp: raw.mrp,
          currentStock: raw.currentStock,
          minStockAlert: raw.minStockAlert,
          taxRate: raw.taxRate,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        };
        const newIdx = snap.items.length;
        snap.items.push(created);
        indexItemAt(created, newIdx);
        counts.items.added += 1;
      }
    }
  }

  // O(1) Lookup helpers
  const findParty = (name: string, mobile: string): Party | undefined => {
    const m = normalizeIndianMobile(mobile);
    if (m) {
      const idx = partyIdxByMobile.get(m);
      if (idx !== undefined) return snap.parties[idx];
    }
    const nl = name.trim().toLowerCase();
    if (!nl || nl === 'walk-in customer' || nl === 'cash sale') return undefined;
    const idx = partyIdxByName.get(nl);
    return idx !== undefined ? snap.parties[idx] : undefined;
  };

  const findItem = (barcode: string, itemName: string): Item | undefined => {
    const c = barcode.trim().toUpperCase();
    if (c && c !== 'VYAPAR' && c !== 'VYAPAR-PUR') {
      const idx = itemIdxByBarcode.get(c);
      if (idx !== undefined) return snap.items[idx];
    }
    const nl = itemName.trim().toLowerCase();
    const idx = itemIdxByName.get(nl);
    return idx !== undefined ? snap.items[idx] : undefined;
  };

  const partyById = new Map<string, Party>();
  for (let i = 0; i < snap.parties.length; i += 1) partyById.set(snap.parties[i].id, snap.parties[i]);
  const itemById = new Map<string, Item>();
  for (let i = 0; i < snap.items.length; i += 1) itemById.set(snap.items[i].id, snap.items[i]);

  // 3. Sale Invoices
  const saleIdxByKey = new Map<string, number>();
  for (let i = 0; i < snap.sales.length; i += 1) {
    const k = makeInvoiceJoinKey(snap.sales[i].invoiceNo);
    if (!saleIdxByKey.has(k)) saleIdxByKey.set(k, i);
  }

  let highestSaleNo = snap.settings.nextInvoiceNo - 1;
  if (options.importSales) {
    for (const raw of bundle.sales) {
      const invKey = makeInvoiceJoinKey(raw.invoiceNo);
      const matchedParty = findParty(raw.customerName, raw.customerMobile);
      const linkedItems: SaleLineInput[] = raw.items.map((l) => {
        const matchedItem = findItem(l.barcode, l.itemName);
        return {
          ...l,
          itemId: matchedItem?.id ?? l.itemId,
          barcode: matchedItem?.barcode ?? l.barcode,
          sizeRange: l.sizeRange || matchedItem?.sizeRange || '',
          purchasePriceSnapshot: l.purchasePriceSnapshot || matchedItem?.purchasePrice || 0,
        };
      });

      const saleObj: Sale = {
        id: makeId(),
        docType: raw.docType,
        invoiceNo: raw.invoiceNo,
        saleDate: raw.saleDate,
        partyId: matchedParty?.id,
        customerName: matchedParty?.name || raw.customerName || 'Walk-in Customer',
        customerMobile: normalizeIndianMobile(raw.customerMobile) || matchedParty?.mobile || '',
        pricingMode:
          raw.pricingMode === 'WHOLESALE' || matchedParty?.partyType === 'WHOLESALE'
            ? 'WHOLESALE'
            : 'RETAIL',
        subtotal: raw.subtotal,
        itemDiscountTotal: raw.itemDiscountTotal,
        billDiscountValue: raw.billDiscountValue,
        billDiscountType: raw.billDiscountType,
        billDiscountAmount: raw.billDiscountAmount,
        additionalCharges: raw.additionalCharges,
        netTotal: raw.netTotal,
        amountReceived: raw.amountReceived,
        balanceDue: raw.balanceDue,
        paymentMode: raw.paymentMode,
        paymentSplit: raw.paymentSplit ?? [],
        remarks: raw.remarks,
        items: linkedItems,
      };

      const numNo = extractTrailingNumber(saleObj.invoiceNo);
      if (numNo > highestSaleNo) highestSaleNo = numNo;

      const idx = saleIdxByKey.get(invKey) ?? -1;
      if (idx >= 0) {
        if (options.duplicateStrategy === 'SKIP') {
          counts.sales.skipped += 1;
          continue;
        }
        snap.sales[idx] = { ...saleObj, id: snap.sales[idx].id };
        counts.sales.updated += 1;
      } else {
        saleIdxByKey.set(invKey, snap.sales.length);
        snap.sales.push(saleObj);
        counts.sales.added += 1;
        if (options.adjustBalancesFromTransactions) {
          for (const line of saleObj.items) {
            if (!line.itemId) continue;
            const it = itemById.get(line.itemId);
            if (it) it.currentStock = round2(it.currentStock - line.qty);
          }
          if (saleObj.partyId && saleObj.balanceDue > 0) {
            const pt = partyById.get(saleObj.partyId);
            if (pt) pt.currentBalance = round2(pt.currentBalance + saleObj.balanceDue);
          }
        }
      }
    }
  }

  // 4. Purchase Bills
  const purchaseIdxByKey = new Map<string, number>();
  for (let i = 0; i < snap.purchases.length; i += 1) {
    const k = makeInvoiceJoinKey(snap.purchases[i].purchaseNo);
    if (!purchaseIdxByKey.has(k)) purchaseIdxByKey.set(k, i);
  }

  let highestPurchaseNo = snap.settings.nextPurchaseNo - 1;
  if (options.importPurchases) {
    for (const raw of bundle.purchases) {
      const pKey = makeInvoiceJoinKey(raw.purchaseNo);
      const matchedSupplier = findParty(raw.supplierName, '');
      const linkedItems: PurchaseLineInput[] = raw.items.map((l) => {
        const matchedItem = findItem(l.barcode, l.itemName);
        return {
          ...l,
          itemId: matchedItem?.id ?? l.itemId,
          barcode: matchedItem?.barcode ?? l.barcode,
          sizeRange: l.sizeRange || matchedItem?.sizeRange || '',
        };
      });

      const purchaseObj: Purchase = {
        id: makeId(),
        purchaseNo: raw.purchaseNo,
        supplierBillNo: raw.supplierBillNo,
        purchaseDate: raw.purchaseDate,
        partyId: matchedSupplier?.id,
        supplierName: matchedSupplier?.name || raw.supplierName || 'Vyapar Supplier',
        totalAmount: raw.totalAmount,
        amountPaid: raw.amountPaid,
        balanceDue: raw.balanceDue,
        paymentMode: raw.paymentMode,
        notes: raw.notes,
        items: linkedItems,
      };

      const numNo = extractTrailingNumber(purchaseObj.purchaseNo);
      if (numNo > highestPurchaseNo) highestPurchaseNo = numNo;

      const idx = purchaseIdxByKey.get(pKey) ?? -1;
      if (idx >= 0) {
        if (options.duplicateStrategy === 'SKIP') {
          counts.purchases.skipped += 1;
          continue;
        }
        snap.purchases[idx] = { ...purchaseObj, id: snap.purchases[idx].id };
        counts.purchases.updated += 1;
      } else {
        purchaseIdxByKey.set(pKey, snap.purchases.length);
        snap.purchases.push(purchaseObj);
        counts.purchases.added += 1;
        if (options.adjustBalancesFromTransactions) {
          for (const line of purchaseObj.items) {
            if (!line.itemId) continue;
            const it = itemById.get(line.itemId);
            if (it) it.currentStock = round2(it.currentStock + line.qty);
          }
          if (purchaseObj.partyId && purchaseObj.balanceDue > 0) {
            const pt = partyById.get(purchaseObj.partyId);
            if (pt) pt.currentBalance = round2(pt.currentBalance - purchaseObj.balanceDue);
          }
        }
      }
    }
  }

  // 5. Payments
  const paymentKeys = new Set<string>();
  for (let i = 0; i < snap.payments.length; i += 1) {
    const p = snap.payments[i];
    paymentKeys.add(`${p.paymentType}|${p.amount}|${p.partyName.toLowerCase()}|${p.paymentDate.slice(0, 10)}`);
  }
  if (options.importPayments) {
    for (const raw of bundle.payments) {
      const matchedParty = findParty(raw.partyName, '');
      const partyNameFinal = matchedParty?.name || raw.partyName;
      const pKey = `${raw.paymentType}|${raw.amount}|${partyNameFinal.toLowerCase()}|${raw.paymentDate.slice(0, 10)}`;
      if (paymentKeys.has(pKey)) {
        counts.payments.skipped += 1;
        continue;
      }
      paymentKeys.add(pKey);
      snap.payments.push({
        id: makeId(),
        paymentType: raw.paymentType,
        paymentDate: raw.paymentDate,
        partyId: matchedParty?.id,
        partyName: partyNameFinal,
        amount: raw.amount,
        mode: raw.mode,
        notes: raw.notes,
      });
      counts.payments.added += 1;
    }
  }

  // Sort chronological tables newest-first
  snap.sales.sort((a, b) => new Date(b.saleDate).getTime() - new Date(a.saleDate).getTime());
  snap.purchases.sort(
    (a, b) => new Date(b.purchaseDate).getTime() - new Date(a.purchaseDate).getTime()
  );
  snap.payments.sort(
    (a, b) => new Date(b.paymentDate).getTime() - new Date(a.paymentDate).getTime()
  );

  snap.settings.nextInvoiceNo = Math.max(snap.settings.nextInvoiceNo, highestSaleNo + 1);
  snap.settings.nextPurchaseNo = Math.max(snap.settings.nextPurchaseNo, highestPurchaseNo + 1);

  return {
    nextSnapshot: snap,
    result: {
      ...counts,
      nextInvoiceNo: snap.settings.nextInvoiceNo,
      nextPurchaseNo: snap.settings.nextPurchaseNo,
      demoCleared,
    },
  };
}

/**
 * Generates and downloads a ready-to-use Vyapar-compatible multi-sheet Excel template workbook
 * so shop owners can verify column layouts or test migration immediately.
 */
export function downloadVyaparSampleWorkbook(): void {
  const wb = XLSX.utils.book_new();

  const partiesSheet = XLSX.utils.json_to_sheet([
    {
      'Party Name': 'Meera Boutique (Wholesale)',
      'Phone No.': '9844444444',
      Address: 'Station Road, Demo City',
      'Receivable Balance': 4500,
      'Payable Balance': 0,
      'Party Type': 'Wholesale',
      GSTIN: '',
    },
    {
      'Party Name': 'Priya Verma',
      'Phone No.': '9811111111',
      Address: 'Market Road, Demo City',
      'Receivable Balance': 0,
      'Payable Balance': 0,
      'Party Type': 'Retail',
      GSTIN: '',
    },
    {
      'Party Name': 'Surat Silk Mills',
      'Phone No.': '9898011223',
      Address: 'Ring Road, Surat',
      'Receivable Balance': 0,
      'Payable Balance': 18500,
      'Party Type': 'Supplier',
      GSTIN: '',
    },
  ]);
  XLSX.utils.book_append_sheet(wb, partiesSheet, 'Parties');

  const itemsSheet = XLSX.utils.json_to_sheet([
    {
      'Item Code': 'KST501',
      'Item Name': 'RAYON ANARKALI SET',
      Category: '3 PIECE SET',
      Size: 'M-XXL',
      'Base Unit': 'PCS',
      'Sale Price': 1450,
      'Disc. On Sale Price': 10,
      'Discount Type': 'Percentage',
      'Wholesale Price': 980,
      'Purchase Price': 760,
      MRP: 1599,
      'Current Stock': 16,
      'Min Stock': 4,
    },
    {
      'Item Code': 'KST502',
      'Item Name': 'COTTON PRINTED NIGHTY',
      Category: 'NIGHTY',
      Size: 'FREE SIZE',
      'Base Unit': 'PCS',
      'Sale Price': 550,
      'Disc. On Sale Price': 50,
      'Discount Type': 'Amount',
      'Wholesale Price': 320,
      'Purchase Price': 240,
      MRP: 599,
      'Current Stock': 30,
      'Min Stock': 6,
    },
  ]);
  XLSX.utils.book_append_sheet(wb, itemsSheet, 'Items');

  const salesSheet = XLSX.utils.json_to_sheet([
    {
      Date: '12/03/2026',
      'Invoice No.': '9985',
      'Party Name': 'Priya Verma',
      'Party Phone No.': '9811111111',
      'Transaction Type': 'Sale',
      'Payment Type': 'PhonePe',
      Total: 1805,
      Received: 1805,
      Balance: 0,
    },
    {
      Date: '14/03/2026',
      'Invoice No.': '9986',
      'Party Name': 'Meera Boutique (Wholesale)',
      'Party Phone No.': '9844444444',
      'Transaction Type': 'Sale',
      'Payment Type': 'Card Swipe',
      Total: 4900,
      Received: 3000,
      Balance: 1900,
    },
  ]);
  XLSX.utils.book_append_sheet(wb, salesSheet, 'Sale Report');

  const saleItemsSheet = XLSX.utils.json_to_sheet([
    {
      Date: '12/03/2026',
      'Invoice No.': '9985',
      'Party Name': 'Priya Verma',
      'Item Name': 'RAYON ANARKALI SET',
      'Item Code': 'KST501',
      Quantity: 1,
      Unit: 'PCS',
      'Price/ Unit': 1450,
      'Discount %': 10,
      'Discount Amount': 145,
      Amount: 1305,
    },
    {
      Date: '12/03/2026',
      'Invoice No.': '9985',
      'Party Name': 'Priya Verma',
      'Item Name': 'COTTON PRINTED NIGHTY',
      'Item Code': 'KST502',
      Quantity: 1,
      Unit: 'PCS',
      'Price/ Unit': 550,
      'Discount %': 0,
      'Discount Amount': 50,
      Amount: 500,
    },
    {
      Date: '14/03/2026',
      'Invoice No.': '9986',
      'Party Name': 'Meera Boutique (Wholesale)',
      'Item Name': 'RAYON ANARKALI SET',
      'Item Code': 'KST501',
      Quantity: 5,
      Unit: 'PCS',
      'Price/ Unit': 980,
      'Discount %': 0,
      'Discount Amount': 0,
      Amount: 4900,
    },
  ]);
  XLSX.utils.book_append_sheet(wb, saleItemsSheet, 'Item Details');

  const purchasesSheet = XLSX.utils.json_to_sheet([
    {
      Date: '10/03/2026',
      'Bill No.': 'SUP-402',
      'Party Name': 'Surat Silk Mills',
      'Transaction Type': 'Purchase',
      'Payment Type': 'Bank',
      Total: 15200,
      Paid: 10000,
      Balance: 5200,
    },
  ]);
  XLSX.utils.book_append_sheet(wb, purchasesSheet, 'Purchase Report');

  XLSX.writeFile(wb, 'KST_Vyapar_Migration_Sample.xlsx');
}
