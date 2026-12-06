import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import type {
  AppDataSnapshot,
  CashAccount,
  Item,
  Party,
  PaymentRecord,
  Purchase,
  PurchaseLineInput,
  Sale,
  SaleLineInput,
  ShopSettings,
  TagQueueEntry,
} from '../types';
import { round2 } from './calculations';
import { getExchangeRefInvoiceNo } from './exchange';
import {
  applyPaymentEffectsToSnapshot,
  applyPurchaseEffectsToSnapshot,
  applySaleEffectsToSnapshot,
  deleteSaleInSnapshot,
  mapPaymentModeToAccountType,
  updateSaleInSnapshot,
} from './saleLedger';
import {
  applyVyaparMigrationToSnapshot,
  type ParsedVyaparBundle,
  type VyaparMigrationOptions,
  type VyaparMigrationResult,
} from './vyaparImport';
import {
  enqueueOfflineMutation,
  isLikelyNetworkError,
  markOfflineMutationError,
  readCloudCacheSnapshot,
  readOfflineQueue,
  removeOfflineMutation,
  writeCloudCacheSnapshot,
} from './cloudSync';

const LOCAL_STORAGE_KEY = 'kst_bills_data_v1';
const SUPABASE_CONFIG_KEY = 'kst_bills_supabase_cfg_v1';

export interface SupabaseConfig {
  url: string;
  anonKey: string;
}

function cleanCfgValue(raw: string): string {
  return raw.trim().replace(/^['"]+|['"]+$/g, '').trim();
}

export function getSavedSupabaseConfig(): SupabaseConfig | null {
  const envUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const envKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  if (envUrl && envKey) {
    const url = cleanCfgValue(envUrl).replace(/\/+$/, '');
    const anonKey = cleanCfgValue(envKey);
    if (url && anonKey) return { url, anonKey };
  }
  try {
    const raw = localStorage.getItem(SUPABASE_CONFIG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SupabaseConfig;
    if (parsed.url && parsed.anonKey) {
      return {
        url: cleanCfgValue(parsed.url).replace(/\/+$/, ''),
        anonKey: cleanCfgValue(parsed.anonKey),
      };
    }
  } catch {
    // ignore invalid local config
  }
  return null;
}

export function saveSupabaseConfig(cfg: SupabaseConfig | null): void {
  cachedClient = null;
  cachedClientKey = '';
  if (!cfg || !cleanCfgValue(cfg.url) || !cleanCfgValue(cfg.anonKey)) {
    localStorage.removeItem(SUPABASE_CONFIG_KEY);
    return;
  }
  localStorage.setItem(
    SUPABASE_CONFIG_KEY,
    JSON.stringify({
      url: cleanCfgValue(cfg.url).replace(/\/+$/, ''),
      anonKey: cleanCfgValue(cfg.anonKey),
    })
  );
}

let cachedClientKey = '';
let cachedClient: SupabaseClient | null = null;

function getSupabaseClient(): SupabaseClient | null {
  const cfg = getSavedSupabaseConfig();
  if (!cfg || !/^https?:\/\//i.test(cfg.url)) return null;
  const key = `${cfg.url}|${cfg.anonKey}`;
  if (cachedClient && cachedClientKey === key) return cachedClient;
  try {
    cachedClient = createClient(cfg.url, cfg.anonKey, {
      realtime: {
        params: {
          eventsPerSecond: 10,
        },
      },
    });
    cachedClientKey = key;
    return cachedClient;
  } catch {
    return null;
  }
}

export function getActiveSupabaseClient(): SupabaseClient | null {
  return getSupabaseClient();
}

export function getStorageMode(): 'SUPABASE' | 'LOCAL' {
  return getSupabaseClient() ? 'SUPABASE' : 'LOCAL';
}

export async function getSupabaseAuthSession(): Promise<Session | null> {
  const sb = getSupabaseClient();
  if (!sb) return null;
  const { data } = await sb.auth.getSession();
  return data.session ?? null;
}

export async function signInSupabase(email: string, password: string): Promise<Session> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error('Supabase is not configured');
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw error;
  if (!data.session) throw new Error('Sign in succeeded but no session returned');
  return data.session;
}

export async function signUpSupabase(
  email: string,
  password: string
): Promise<{ hasSession: boolean }> {
  const sb = getSupabaseClient();
  if (!sb) throw new Error('Supabase is not configured');
  const { data, error } = await sb.auth.signUp({ email, password });
  if (error) throw error;
  return { hasSession: Boolean(data.session) };
}

export async function signOutSupabase(): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) return;
  await sb.auth.signOut();
}

export function onSupabaseAuthChange(callback: (session: Session | null) => void): () => void {
  const sb = getSupabaseClient();
  if (!sb) return () => {};
  const { data } = sb.auth.onAuthStateChange((_event, session) => {
    callback(session);
  });
  return () => {
    data.subscription.unsubscribe();
  };
}

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function createDefaultSnapshot(): AppDataSnapshot {
  const now = new Date().toISOString();
  return {
    settings: {
      id: 1,
      shopName: 'VastraDesk Apparel',
      shopPhone: '9800000000',
      shopAddress: '12 Market Square, Textile Plaza, Demo City-01',
      receiptFooter: 'Thank you for shopping with VastraDesk Apparel!',
      nextInvoiceNo: 9971,
      nextPurchaseNo: 1001,
      printerName: 'TSC TE244',
      printMode: 'DRIVER',
      labelCalibration: {
        labelWidthMm: 50,
        labelHeightMm: 38,
        columns: 2,
        colGapMm: 2,
        rowGapMm: 3,
        marginLeftMm: 1,
        offsetXmm: 0,
        offsetYmm: 0,
        showMrp: true,
        showSize: true,
        showShopName: true,
        showPolicyLines: true,
        policyLine1: '# NO REFUND #',
        policyLine2: '# ONLY EXCHANGE WITHIN 48 HOURS',
        policyLine3: '# NO BILL NO EXCHANGE',
        darkness: 10,
      },
      receiptConfig: {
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
        waGroupInviteUrl: 'https://chat.whatsapp.com/demo-shop-group',
      },
      whatsappAutoSend: true,
      waProvider: 'QR_PACED',
      waCloudPhoneNumberId: '',
      waCloudAccessToken: '',
      waCloudTemplateName: 'vastradesk_bill_receipt',
      enableGst: false,
      enableLoyalty: false,
    },
    cashAccounts: [
      { id: 'acct-cash', name: 'Cash Drawer', accountType: 'CASH', balance: 0 },
      { id: 'acct-upi', name: 'PhonePe / UPI', accountType: 'UPI', balance: 0 },
      { id: 'acct-bank', name: 'Bank Account', accountType: 'BANK', balance: 0 },
    ],
    items: [
      {
        id: makeUuid(),
        barcode: 'VK3P2699',
        name: 'VICHITRA KALI 3 PIS',
        category: '3 PIECE SET',
        sizeRange: 'LXL',
        unit: 'PCS',
        retailPrice: 2699,
        defaultDiscountValue: 0,
        defaultDiscountType: 'FLAT',
        wholesalePrice: 1850,
        purchasePrice: 1450,
        mrp: 2699,
        currentStock: 12,
        minStockAlert: 4,
        taxRate: 0,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: makeUuid(),
        barcode: 'ALP260',
        name: 'ALPHINE NIGHTY',
        category: 'NIGHTY',
        sizeRange: 'M-XXL',
        unit: 'PCS',
        retailPrice: 700,
        defaultDiscountValue: 50,
        defaultDiscountType: 'PERCENT',
        wholesalePrice: 280,
        purchasePrice: 210,
        mrp: 700,
        currentStock: 24,
        minStockAlert: 5,
        taxRate: 0,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: makeUuid(),
        barcode: 'KIDS2232',
        name: 'COTTON FROCK SET',
        category: 'KIDS WEAR',
        sizeRange: '22-32',
        unit: 'PCS',
        retailPrice: 480,
        defaultDiscountValue: 10,
        defaultDiscountType: 'PERCENT',
        wholesalePrice: 310,
        purchasePrice: 240,
        mrp: 520,
        currentStock: 18,
        minStockAlert: 6,
        taxRate: 0,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: makeUuid(),
        barcode: 'KUR3438',
        name: 'RAYON PRINT KURTI',
        category: 'KURTI',
        sizeRange: '34-38',
        unit: 'PCS',
        retailPrice: 650,
        defaultDiscountValue: 0,
        defaultDiscountType: 'FLAT',
        wholesalePrice: 440,
        purchasePrice: 350,
        mrp: 699,
        currentStock: 15,
        minStockAlert: 5,
        taxRate: 0,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
    ],
    parties: [
      {
        id: makeUuid(),
        name: 'Shree Sai Garments (Wholesale)',
        mobile: '9833333333',
        partyType: 'WHOLESALE',
        address: 'Main Cloth Market',
        openingBalance: 0,
        currentBalance: 0,
        gstin: '',
        loyaltyPoints: 0,
        notes: 'Wholesale buyer - auto wholesale price on mobile match',
        createdAt: now,
      },
      {
        id: makeUuid(),
        name: 'Kavita Sharma',
        mobile: '9822222222',
        partyType: 'RETAIL',
        address: '',
        openingBalance: 0,
        currentBalance: 0,
        gstin: '',
        loyaltyPoints: 0,
        notes: '',
        createdAt: now,
      },
      {
        id: makeUuid(),
        name: 'Laxmi Textile Agency (Supplier)',
        mobile: '9855555555',
        partyType: 'SUPPLIER',
        address: 'Surat Textile Market',
        openingBalance: 0,
        currentBalance: 0,
        gstin: '',
        loyaltyPoints: 0,
        notes: '',
        createdAt: now,
      },
    ],
    sales: [],
    purchases: [],
    payments: [],
    tagQueue: [],
  };
}

function readLocalSnapshot(): AppDataSnapshot {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as AppDataSnapshot;
      const defaults = createDefaultSnapshot();
      parsed.settings = {
        ...defaults.settings,
        ...parsed.settings,
        shopPhone: parsed.settings.shopPhone || defaults.settings.shopPhone,
        shopAddress: parsed.settings.shopAddress || defaults.settings.shopAddress,
        labelCalibration: {
          ...defaults.settings.labelCalibration,
          ...(parsed.settings.labelCalibration ?? {}),
        },
        receiptConfig: {
          ...defaults.settings.receiptConfig!,
          ...(parsed.settings.receiptConfig ?? {}),
        },
      };
      return parsed;
    }
  } catch {
    // ignore corrupt storage
  }
  const initial = createDefaultSnapshot();
  localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(initial));
  return initial;
}

function writeLocalSnapshot(snapshot: AppDataSnapshot): void {
  localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(snapshot));
}

export async function loadSnapshot(): Promise<AppDataSnapshot> {
  const sb = getSupabaseClient();
  if (!sb) {
    return readLocalSnapshot();
  }

  try {
    return finalizeCloudSnapshot(await loadSnapshotFromSupabase(sb));
  } catch (err) {
    if (isLikelyNetworkError(err)) {
      const cached = readCloudCacheSnapshot();
      if (cached) return cached;
    }
    throw err;
  }
}

let bulkOperationActive = false;

export function isCloudBulkOperationActive(): boolean {
  return bulkOperationActive;
}

async function fetchAllRows<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>
): Promise<T[]> {
  const pageSize = 1000;
  const first = await fetchPage(0, pageSize - 1);
  if (first.error) throw first.error;
  const firstRows = first.data ?? [];
  if (firstRows.length < pageSize) {
    return firstRows;
  }

  // Probe parallel pages in batches of 4 so 10k-15k rows finish in ~1s instead of 15+ sequential RTTs
  const all: T[] = [...firstRows];
  let offset = pageSize;
  const waveSize = 4;
  while (true) {
    const offsets = Array.from({ length: waveSize }, (_, idx) => offset + idx * pageSize);
    const results = await Promise.all(
      offsets.map((start) => fetchPage(start, start + pageSize - 1))
    );
    let reachedEnd = false;
    for (const res of results) {
      if (res.error) throw res.error;
      const chunk = res.data ?? [];
      all.push(...chunk);
      if (chunk.length < pageSize) {
        reachedEnd = true;
        break;
      }
    }
    if (reachedEnd) break;
    offset += waveSize * pageSize;
  }
  return all;
}

async function loadSnapshotFromSupabase(sb: SupabaseClient): Promise<AppDataSnapshot> {
  const [
    settingsRes,
    acctRes,
    itemsData,
    partiesData,
    salesData,
    saleItemsData,
    purchasesData,
    purchaseItemsData,
    paymentsData,
    tagData,
  ] = await Promise.all([
    sb.from('shop_settings').select('*').eq('id', 1).maybeSingle(),
    sb.from('cash_accounts').select('*').order('name'),
    fetchAllRows((from, to) => sb.from('items').select('*').order('name').order('id').range(from, to)),
    fetchAllRows((from, to) => sb.from('parties').select('*').order('name').order('id').range(from, to)),
    fetchAllRows((from, to) =>
      sb.from('sales').select('*').order('sale_date', { ascending: false }).order('id').range(from, to)
    ),
    fetchAllRows((from, to) => sb.from('sale_items').select('*').order('id').range(from, to)),
    fetchAllRows((from, to) =>
      sb.from('purchases').select('*').order('purchase_date', { ascending: false }).order('id').range(from, to)
    ),
    fetchAllRows((from, to) => sb.from('purchase_items').select('*').order('id').range(from, to)),
    fetchAllRows((from, to) =>
      sb.from('payments').select('*').order('payment_date', { ascending: false }).order('id').range(from, to)
    ),
    fetchAllRows((from, to) =>
      sb.from('tag_print_queue').select('*').order('created_at', { ascending: false }).order('id').range(from, to)
    ),
  ]);

  if (settingsRes.error) throw settingsRes.error;
  if (acctRes.error) throw acctRes.error;

  const saleItemsBySale = new Map<string, SaleLineInput[]>();
  for (const row of saleItemsData) {
    const list = saleItemsBySale.get(row.sale_id) ?? [];
    const qtyNum = Number(row.qty);
    list.push({
      itemId: row.item_id ?? undefined,
      barcode: row.barcode,
      itemName: row.item_name,
      sizeRange: row.size_range ?? '',
      qty: qtyNum,
      unit: row.unit,
      unitPrice: Number(row.unit_price),
      discountValue: Number(row.discount_value),
      discountType: row.discount_type,
      discountAmount: Number(row.discount_amount),
      lineTotal: Number(row.line_total),
      purchasePriceSnapshot: Number(row.purchase_price_snapshot),
      isReturnLine: qtyNum < 0,
    });
    saleItemsBySale.set(row.sale_id, list);
  }

  const purchaseItemsByPurchase = new Map<string, PurchaseLineInput[]>();
  for (const row of purchaseItemsData) {
    const list = purchaseItemsByPurchase.get(row.purchase_id) ?? [];
    list.push({
      itemId: row.item_id ?? undefined,
      barcode: row.barcode,
      itemName: row.item_name,
      sizeRange: row.size_range ?? '',
      qty: Number(row.qty),
      unit: row.unit,
      purchaseRate: Number(row.purchase_rate),
      retailPriceSnapshot: Number(row.retail_price_snapshot),
      wholesalePriceSnapshot: Number(row.wholesale_price_snapshot),
      lineTotal: Number(row.line_total),
    });
    purchaseItemsByPurchase.set(row.purchase_id, list);
  }

  const s = settingsRes.data;
  const defaults = createDefaultSnapshot().settings;
  if (!s) {
    await sb
      .from('shop_settings')
      .upsert({ id: 1, shop_name: defaults.shopName }, { onConflict: 'id' });
  }
  const rawCal = ((s?.label_calibration ?? {}) as Record<string, unknown>);
  const { __receiptConfig, ...cleanCal } = rawCal;
  return {
    settings: s
      ? {
          id: s.id,
          shopName: s.shop_name,
          shopPhone: s.shop_phone || defaults.shopPhone,
          shopAddress: s.shop_address || defaults.shopAddress,
          receiptFooter: s.receipt_footer,
          nextInvoiceNo: s.next_invoice_no,
          nextPurchaseNo: s.next_purchase_no,
          printerName: s.printer_name,
          printMode: s.print_mode,
          labelCalibration: {
            ...defaults.labelCalibration,
            ...(cleanCal as Partial<ShopSettings['labelCalibration']>),
          },
          receiptConfig: {
            ...defaults.receiptConfig!,
            ...((__receiptConfig as Partial<NonNullable<ShopSettings['receiptConfig']>>) ?? {}),
          },
          whatsappAutoSend: Boolean(s.whatsapp_auto_send),
          waProvider: (s.wa_provider as 'QR_PACED' | 'CLOUD_API') || 'QR_PACED',
          waCloudPhoneNumberId: s.wa_cloud_phone_number_id ?? '',
          waCloudAccessToken: s.wa_cloud_access_token ?? '',
          waCloudTemplateName: s.wa_cloud_template_name ?? 'vastradesk_bill_receipt',
          enableGst: s.enable_gst,
          enableLoyalty: s.enable_loyalty,
        }
      : defaults,
    cashAccounts: (acctRes.data ?? []).map((a) => ({
      id: a.id,
      name: a.name,
      accountType: a.account_type,
      balance: Number(a.balance),
    })),
    items: itemsData.map((i) => ({
      id: i.id,
      barcode: i.barcode,
      name: i.name,
      category: i.category,
      sizeRange: i.size_range,
      unit: i.unit,
      retailPrice: Number(i.retail_price),
      defaultDiscountValue: Number(i.default_discount_value),
      defaultDiscountType: i.default_discount_type,
      wholesalePrice: Number(i.wholesale_price),
      purchasePrice: Number(i.purchase_price),
      mrp: Number(i.mrp),
      currentStock: Number(i.current_stock),
      minStockAlert: Number(i.min_stock_alert),
      taxRate: Number(i.tax_rate),
      isActive: Boolean(i.is_active),
      createdAt: i.created_at,
      updatedAt: i.updated_at,
    })),
    parties: partiesData.map((p) => ({
      id: p.id,
      name: p.name,
      mobile: p.mobile ?? '',
      partyType: p.party_type,
      address: p.address ?? '',
      openingBalance: Number(p.opening_balance),
      currentBalance: Number(p.current_balance),
      gstin: p.gstin ?? '',
      loyaltyPoints: Number(p.loyalty_points ?? 0),
      notes: p.notes ?? '',
      createdAt: p.created_at,
    })),
    sales: salesData.map((row) => {
      const items = saleItemsBySale.get(row.id) ?? [];
      const refNo = getExchangeRefInvoiceNo({ remarks: row.remarks ?? '' });
      const isEx = Boolean(refNo) || items.some((l) => l.isReturnLine || l.qty < 0);
      const returnedTotal = isEx
        ? round2(
            items
              .filter((l) => l.isReturnLine || l.qty < 0)
              .reduce((sum, l) => sum + Math.abs(l.lineTotal), 0)
          )
        : undefined;
      const newItemsTotal = isEx
        ? round2(
            items
              .filter((l) => !(l.isReturnLine || l.qty < 0))
              .reduce((sum, l) => sum + l.lineTotal, 0)
          )
        : undefined;
      return {
        id: row.id,
        docType: row.doc_type,
        invoiceNo: row.invoice_no,
        saleDate: row.sale_date,
        partyId: row.party_id ?? undefined,
        customerName: row.customer_name,
        customerMobile: row.customer_mobile ?? '',
        pricingMode: row.pricing_mode,
        subtotal: Number(row.subtotal),
        itemDiscountTotal: Number(row.item_discount_total),
        billDiscountValue: Number(row.bill_discount_value),
        billDiscountType: row.bill_discount_type,
        billDiscountAmount: Number(row.bill_discount_amount),
        additionalCharges: Number(row.additional_charges),
        netTotal: Number(row.net_total),
        amountReceived: Number(row.amount_received),
        balanceDue: Number(row.balance_due),
        paymentMode: row.payment_mode,
        paymentSplit: row.payment_split ?? [],
        remarks: row.remarks ?? '',
        items,
        ...(isEx
          ? {
              isExchange: true,
              exchangeOfInvoiceNo: refNo ?? undefined,
              returnedTotal,
              newItemsTotal,
            }
          : {}),
      };
    }),
    purchases: purchasesData.map((row) => ({
      id: row.id,
      purchaseNo: row.purchase_no,
      supplierBillNo: row.supplier_bill_no ?? '',
      purchaseDate: row.purchase_date,
      partyId: row.party_id ?? undefined,
      supplierName: row.supplier_name,
      totalAmount: Number(row.total_amount),
      amountPaid: Number(row.amount_paid),
      balanceDue: Number(row.balance_due),
      paymentMode: row.payment_mode,
      notes: row.notes ?? '',
      items: purchaseItemsByPurchase.get(row.id) ?? [],
    })),
    payments: paymentsData.map((row) => ({
      id: row.id,
      paymentType: row.payment_type,
      paymentDate: row.payment_date,
      partyId: row.party_id ?? undefined,
      partyName: row.party_name ?? '',
      cashAccountId: row.cash_account_id ?? undefined,
      toCashAccountId: row.to_cash_account_id ?? undefined,
      saleId: row.sale_id ?? undefined,
      purchaseId: row.purchase_id ?? undefined,
      amount: Number(row.amount),
      mode: row.mode,
      notes: row.notes ?? '',
    })),
    tagQueue: tagData.map((t) => ({
      id: t.id,
      itemId: t.item_id ?? undefined,
      barcode: t.barcode,
      itemName: t.item_name,
      sizeRange: t.size_range ?? '',
      retailPrice: Number(t.retail_price),
      mrp: Number(t.mrp),
      qtyToPrint: Number(t.qty_to_print),
      source: t.source,
      status: t.status,
      createdAt: t.created_at,
    })),
  };
}

function finalizeCloudSnapshot(snap: AppDataSnapshot): AppDataSnapshot {
  writeCloudCacheSnapshot(snap);
  return snap;
}

export async function saveSettings(settings: ShopSettings): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) {
    const snap = readLocalSnapshot();
    snap.settings = settings;
    writeLocalSnapshot(snap);
    return;
  }
  const { error } = await sb
    .from('shop_settings')
    .update({
      shop_name: settings.shopName,
      shop_phone: settings.shopPhone,
      shop_address: settings.shopAddress,
      receipt_footer: settings.receiptFooter,
      next_invoice_no: settings.nextInvoiceNo,
      next_purchase_no: settings.nextPurchaseNo,
      printer_name: settings.printerName,
      print_mode: settings.printMode,
      label_calibration: {
        ...settings.labelCalibration,
        __receiptConfig: settings.receiptConfig,
      },
      whatsapp_auto_send: settings.whatsappAutoSend,
      wa_provider: settings.waProvider,
      wa_cloud_phone_number_id: settings.waCloudPhoneNumberId,
      wa_cloud_access_token: settings.waCloudAccessToken,
      wa_cloud_template_name: settings.waCloudTemplateName,
      enable_gst: settings.enableGst,
      enable_loyalty: settings.enableLoyalty,
      updated_at: new Date().toISOString(),
    })
    .eq('id', 1);
  if (error) throw error;
}

export async function upsertItem(
  input: Omit<Item, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
): Promise<Item> {
  const now = new Date().toISOString();
  const sb = getSupabaseClient();
  if (!sb) {
    const snap = readLocalSnapshot();
    const barcodeNorm = input.barcode.trim().toUpperCase();
    const dup = snap.items.find(
      (i) => i.barcode.toUpperCase() === barcodeNorm && i.id !== input.id
    );
    if (dup) {
      throw new Error(`Barcode "${barcodeNorm}" already belongs to "${dup.name}"`);
    }

    if (input.id) {
      const idx = snap.items.findIndex((i) => i.id === input.id);
      if (idx >= 0) {
        const updated: Item = {
          ...snap.items[idx],
          ...input,
          barcode: barcodeNorm,
          updatedAt: now,
        };
        snap.items[idx] = updated;
        writeLocalSnapshot(snap);
        return updated;
      }
    }

    const created: Item = {
      ...input,
      id: makeUuid(),
      barcode: barcodeNorm,
      createdAt: now,
      updatedAt: now,
    };
    snap.items.unshift(created);
    writeLocalSnapshot(snap);
    return created;
  }

  const row = {
    ...(input.id ? { id: input.id } : {}),
    barcode: input.barcode.trim().toUpperCase(),
    name: input.name.trim(),
    category: input.category.trim().toUpperCase() || 'GENERAL',
    size_range: input.sizeRange.trim() || 'FREE SIZE',
    unit: input.unit.trim().toUpperCase() || 'PCS',
    retail_price: input.retailPrice,
    default_discount_value: input.defaultDiscountValue,
    default_discount_type: input.defaultDiscountType,
    wholesale_price: input.wholesalePrice,
    purchase_price: input.purchasePrice,
    mrp: input.mrp,
    current_stock: input.currentStock,
    min_stock_alert: input.minStockAlert,
    tax_rate: input.taxRate,
    is_active: input.isActive,
    updated_at: now,
  };
  const { data, error } = await sb.from('items').upsert(row).select().single();
  if (error) throw error;
  return {
    id: data.id,
    barcode: data.barcode,
    name: data.name,
    category: data.category,
    sizeRange: data.size_range,
    unit: data.unit,
    retailPrice: Number(data.retail_price),
    defaultDiscountValue: Number(data.default_discount_value),
    defaultDiscountType: data.default_discount_type,
    wholesalePrice: Number(data.wholesale_price),
    purchasePrice: Number(data.purchase_price),
    mrp: Number(data.mrp),
    currentStock: Number(data.current_stock),
    minStockAlert: Number(data.min_stock_alert),
    taxRate: Number(data.tax_rate),
    isActive: data.is_active,
    createdAt: data.created_at,
    updatedAt: data.updated_at,
  };
}

export async function deleteItem(id: string): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) {
    const snap = readLocalSnapshot();
    snap.items = snap.items.filter((i) => i.id !== id);
    snap.tagQueue = snap.tagQueue.filter((t) => t.itemId !== id);
    writeLocalSnapshot(snap);
    return;
  }
  const { error } = await sb.from('items').delete().eq('id', id);
  if (error) throw error;
}

export async function bulkImportItems(
  rows: Array<Omit<Item, 'id' | 'createdAt' | 'updatedAt'>>
): Promise<{ added: number; updated: number }> {
  const sb = getSupabaseClient();
  const now = new Date().toISOString();
  if (!sb) {
    const snap = readLocalSnapshot();
    let added = 0;
    let updated = 0;
    for (const r of rows) {
      const code = r.barcode.trim().toUpperCase();
      const idx = snap.items.findIndex((i) => i.barcode.toUpperCase() === code);
      if (idx >= 0) {
        snap.items[idx] = { ...snap.items[idx], ...r, barcode: code, updatedAt: now };
        updated += 1;
      } else {
        snap.items.push({ ...r, id: makeUuid(), barcode: code, createdAt: now, updatedAt: now });
        added += 1;
      }
    }
    writeLocalSnapshot(snap);
    return { added, updated };
  }

  let added = 0;
  let updated = 0;
  const existing = await sb.from('items').select('barcode');
  const existingSet = new Set((existing.data ?? []).map((e) => e.barcode.toUpperCase()));
  for (const r of rows) {
    const code = r.barcode.trim().toUpperCase();
    if (existingSet.has(code)) updated += 1;
    else added += 1;
  }
  const payload = rows.map((r) => ({
    barcode: r.barcode.trim().toUpperCase(),
    name: r.name.trim(),
    category: r.category.trim().toUpperCase() || 'GENERAL',
    size_range: r.sizeRange.trim() || 'FREE SIZE',
    unit: r.unit.trim().toUpperCase() || 'PCS',
    retail_price: r.retailPrice,
    default_discount_value: r.defaultDiscountValue,
    default_discount_type: r.defaultDiscountType,
    wholesale_price: r.wholesalePrice,
    purchase_price: r.purchasePrice,
    mrp: r.mrp,
    current_stock: r.currentStock,
    min_stock_alert: r.minStockAlert,
    tax_rate: r.taxRate,
    is_active: r.isActive,
    updated_at: now,
  }));
  const { error } = await sb.from('items').upsert(payload, { onConflict: 'barcode' });
  if (error) throw error;
  return { added, updated };
}

export async function upsertParty(
  input: Omit<Party, 'id' | 'createdAt' | 'currentBalance'> & { id?: string; currentBalance?: number }
): Promise<Party> {
  const now = new Date().toISOString();
  const mobileNorm = input.mobile.replace(/\D/g, '').slice(-10) || input.mobile.trim();
  const sb = getSupabaseClient();
  if (!sb) {
    const snap = readLocalSnapshot();
    if (mobileNorm) {
      const dup = snap.parties.find((p) => p.mobile === mobileNorm && p.id !== input.id);
      if (dup) {
        throw new Error(`Mobile ${mobileNorm} is already assigned to "${dup.name}"`);
      }
    }
    if (input.id) {
      const idx = snap.parties.findIndex((p) => p.id === input.id);
      if (idx >= 0) {
        const updated: Party = {
          ...snap.parties[idx],
          ...input,
          mobile: mobileNorm,
          currentBalance: input.currentBalance ?? snap.parties[idx].currentBalance,
        };
        snap.parties[idx] = updated;
        writeLocalSnapshot(snap);
        return updated;
      }
    }
    const created: Party = {
      ...input,
      id: makeUuid(),
      mobile: mobileNorm,
      currentBalance: input.currentBalance ?? input.openingBalance,
      createdAt: now,
    };
    snap.parties.unshift(created);
    writeLocalSnapshot(snap);
    return created;
  }

  const row = {
    ...(input.id ? { id: input.id } : {}),
    name: input.name.trim(),
    mobile: mobileNorm || null,
    party_type: input.partyType,
    address: input.address,
    opening_balance: input.openingBalance,
    current_balance: input.id ? input.currentBalance : input.openingBalance,
    gstin: input.gstin,
    loyalty_points: input.loyaltyPoints,
    notes: input.notes,
    updated_at: now,
  };
  const { data, error } = await sb.from('parties').upsert(row).select().single();
  if (error) throw error;
  return {
    id: data.id,
    name: data.name,
    mobile: data.mobile ?? '',
    partyType: data.party_type,
    address: data.address ?? '',
    openingBalance: Number(data.opening_balance),
    currentBalance: Number(data.current_balance),
    gstin: data.gstin ?? '',
    loyaltyPoints: Number(data.loyalty_points ?? 0),
    notes: data.notes ?? '',
    createdAt: data.created_at,
  };
}

export async function createSale(input: Omit<Sale, 'id' | 'invoiceNo'> & { invoiceNo?: string }): Promise<Sale> {
  const sb = getSupabaseClient();
  if (!sb) {
    const snap = readLocalSnapshot();
    const invoiceNo = input.invoiceNo?.trim() || String(snap.settings.nextInvoiceNo);
    if (!input.invoiceNo?.trim()) {
      snap.settings.nextInvoiceNo += 1;
    }

    const balanceDue = round2(Math.max(0, input.netTotal - input.amountReceived));

    const sale: Sale = {
      ...input,
      id: makeUuid(),
      invoiceNo,
      balanceDue,
    };

    applySaleEffectsToSnapshot(snap, sale);
    snap.sales.unshift(sale);
    writeLocalSnapshot(snap);
    return sale;
  }

  try {
    const { data, error } = await sb.rpc('create_sale_tx', { payload: input });
    if (error) throw error;
    return {
      ...input,
      id: data.id,
      invoiceNo: data.invoiceNo,
      balanceDue: round2(Math.max(0, input.netTotal - input.amountReceived)),
    };
  } catch (err) {
    if (!isLikelyNetworkError(err)) throw err;
    const cached = readCloudCacheSnapshot() ?? readLocalSnapshot();
    const invoiceNo = input.invoiceNo?.trim() || String(cached.settings.nextInvoiceNo);
    if (!input.invoiceNo?.trim()) cached.settings.nextInvoiceNo += 1;
    const balanceDue = round2(Math.max(0, input.netTotal - input.amountReceived));
    const sale: Sale = { ...input, id: makeUuid(), invoiceNo, balanceDue };
    applySaleEffectsToSnapshot(cached, sale);
    cached.sales.unshift(sale);
    writeCloudCacheSnapshot(cached);
    enqueueOfflineMutation('CREATE_SALE', `Sale Bill #${invoiceNo}`, { ...input, invoiceNo });
    return sale;
  }
}

interface LedgerDeltaBundle {
  itemDeltas: Map<string, number>;
  partyDeltas: Map<string, number>;
  cashIdDeltas: Map<string, number>;
  cashTypeDeltas: Map<CashAccount['accountType'], number>;
}

interface LedgerDeltaRows {
  items: Array<{ id: string; current_stock: number | string }>;
  parties: Array<{ id: string; current_balance: number | string }>;
  cashAccounts: Array<{ id: string; account_type: CashAccount['accountType']; balance: number | string }>;
}

function addLedgerDelta<K>(
  map: Map<K, number>,
  key: K | null | undefined,
  delta: number
): void {
  if (!key || !delta) return;
  const next = round2((map.get(key) ?? 0) + delta);
  if (Math.abs(next) < 0.0001) {
    map.delete(key);
  } else {
    map.set(key, next);
  }
}

function createEmptyDeltaBundle(): LedgerDeltaBundle {
  return {
    itemDeltas: new Map(),
    partyDeltas: new Map(),
    cashIdDeltas: new Map(),
    cashTypeDeltas: new Map(),
  };
}

async function fetchInBatchesById<T>(
  ids: string[],
  fetchChunk: (chunkIds: string[]) => PromiseLike<{ data: T[] | null; error: unknown }>
): Promise<T[]> {
  if (ids.length === 0) return [];
  const chunkSize = 200;
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += chunkSize) {
    chunks.push(ids.slice(i, i + chunkSize));
  }
  const results = await Promise.all(chunks.map((c) => fetchChunk(c)));
  const rows: T[] = [];
  for (const res of results) {
    if (res.error) throw res.error;
    if (res.data) rows.push(...res.data);
  }
  return rows;
}

async function fetchLedgerDeltaRows(
  sb: SupabaseClient,
  deltas: LedgerDeltaBundle
): Promise<LedgerDeltaRows> {
  const itemIds = [...deltas.itemDeltas.keys()];
  const partyIds = [...deltas.partyDeltas.keys()];
  const needCash = deltas.cashIdDeltas.size > 0 || deltas.cashTypeDeltas.size > 0;

  const [items, parties, cashRes] = await Promise.all([
    fetchInBatchesById<{ id: string; current_stock: number | string }>(itemIds, (chunk) =>
      sb.from('items').select('id, current_stock').in('id', chunk)
    ),
    fetchInBatchesById<{ id: string; current_balance: number | string }>(partyIds, (chunk) =>
      sb.from('parties').select('id, current_balance').in('id', chunk)
    ),
    needCash
      ? sb.from('cash_accounts').select('id, account_type, balance')
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (cashRes.error) throw cashRes.error;
  return {
    items,
    parties,
    cashAccounts: (cashRes.data ?? []) as LedgerDeltaRows['cashAccounts'],
  };
}

async function commitLedgerDeltaUpdates(
  sb: SupabaseClient,
  rows: LedgerDeltaRows,
  deltas: LedgerDeltaBundle
): Promise<void> {
  const now = new Date().toISOString();
  const updates: PromiseLike<{ error: unknown }>[] = [];

  for (const row of rows.items) {
    const delta = deltas.itemDeltas.get(row.id) ?? 0;
    if (Math.abs(delta) < 0.0001) continue;
    updates.push(
      sb
        .from('items')
        .update({
          current_stock: round2(Number(row.current_stock) + delta),
          updated_at: now,
        })
        .eq('id', row.id)
    );
  }

  for (const row of rows.parties) {
    const delta = deltas.partyDeltas.get(row.id) ?? 0;
    if (Math.abs(delta) < 0.005) continue;
    updates.push(
      sb
        .from('parties')
        .update({
          current_balance: round2(Number(row.current_balance) + delta),
          updated_at: now,
        })
        .eq('id', row.id)
    );
  }

  if (deltas.cashIdDeltas.size > 0 || deltas.cashTypeDeltas.size > 0) {
    const combinedCashDeltas = new Map<string, number>();
    for (const [acctId, delta] of deltas.cashIdDeltas.entries()) {
      addLedgerDelta(combinedCashDeltas, acctId, delta);
    }
    for (const [acctType, delta] of deltas.cashTypeDeltas.entries()) {
      const acct = rows.cashAccounts.find((a) => a.account_type === acctType);
      if (acct) {
        addLedgerDelta(combinedCashDeltas, acct.id, delta);
      }
    }
    for (const acct of rows.cashAccounts) {
      const delta = combinedCashDeltas.get(acct.id) ?? 0;
      if (Math.abs(delta) < 0.005) continue;
      updates.push(
        sb
          .from('cash_accounts')
          .update({ balance: round2(Number(acct.balance) + delta) })
          .eq('id', acct.id)
      );
    }
  }

  if (updates.length === 0) return;
  const results = await Promise.all(updates);
  for (const res of results) {
    if (res.error) throw res.error;
  }
}

function collectSaleReverseDeltas(
  existingSale: {
    invoice_no: string;
    party_id: string | null;
    balance_due: number | string;
    amount_received: number | string;
    net_total: number | string;
    payment_mode: string;
    payment_split: Array<{ mode: string; amount: number }> | null;
  },
  existingItems: Array<{ item_id: string | null; qty: number | string }>,
  linkedPayments: Array<{ cash_account_id: string | null; amount: number | string; mode: string }>,
  deltas: LedgerDeltaBundle = createEmptyDeltaBundle()
): LedgerDeltaBundle {
  for (const line of existingItems) {
    addLedgerDelta(deltas.itemDeltas, line.item_id, Number(line.qty));
  }

  let linkedSum = 0;
  for (const pay of linkedPayments) {
    const amt = Number(pay.amount);
    linkedSum = round2(linkedSum + amt);
    if (pay.cash_account_id) {
      addLedgerDelta(deltas.cashIdDeltas, pay.cash_account_id, -amt);
    } else {
      addLedgerDelta(deltas.cashTypeDeltas, mapPaymentModeToAccountType(pay.mode), -amt);
    }
  }

  const oldBalanceDue = Number(existingSale.balance_due);
  if (existingSale.party_id && oldBalanceDue > 0) {
    addLedgerDelta(deltas.partyDeltas, existingSale.party_id, -oldBalanceDue);
  }

  const oldReceivedAtSale = round2(
    Math.min(
      Math.max(0, Number(existingSale.amount_received) - linkedSum),
      Math.max(0, Number(existingSale.net_total))
    )
  );
  const oldSplit = existingSale.payment_split ?? [];
  if (existingSale.payment_mode === 'SPLIT' && oldSplit.length > 0) {
    for (const s of oldSplit) {
      if (s.mode !== 'CREDIT' && Number(s.amount) > 0) {
        addLedgerDelta(deltas.cashTypeDeltas, mapPaymentModeToAccountType(s.mode), -Number(s.amount));
      }
    }
  } else if (existingSale.payment_mode !== 'CREDIT' && oldReceivedAtSale > 0) {
    addLedgerDelta(
      deltas.cashTypeDeltas,
      mapPaymentModeToAccountType(existingSale.payment_mode),
      -oldReceivedAtSale
    );
  }

  return deltas;
}

export async function deleteSale(saleId: string): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) {
    const snap = readLocalSnapshot();
    deleteSaleInSnapshot(snap, saleId);
    writeLocalSnapshot(snap);
    return;
  }

  // Batch 1: load bill, items, and linked PAYMENT_IN receipts together
  const [{ data: existingSale, error: saleErr }, { data: existingItems, error: itemsErr }, { data: linkedPayments, error: payErr }] =
    await Promise.all([
      sb
        .from('sales')
        .select('invoice_no, party_id, balance_due, amount_received, net_total, payment_mode, payment_split')
        .eq('id', saleId)
        .single(),
      sb.from('sale_items').select('item_id, qty').eq('sale_id', saleId),
      sb
        .from('payments')
        .select('cash_account_id, amount, mode')
        .eq('sale_id', saleId)
        .eq('payment_type', 'PAYMENT_IN'),
    ]);
  if (saleErr || !existingSale) throw saleErr ?? new Error('Bill not found');
  if (itemsErr) throw itemsErr;
  if (payErr) throw payErr;

  const reverseDeltas = collectSaleReverseDeltas(
    existingSale,
    existingItems ?? [],
    linkedPayments ?? []
  );

  // Batch 2: fetch all affected stocks, party, and cash accounts in parallel
  const rows = await fetchLedgerDeltaRows(sb, reverseDeltas);

  // Batch 3: commit all stock/party/cash restorations and delete linked payments in parallel
  const hasLinkedPayments = (linkedPayments ?? []).length > 0;
  await Promise.all([
    commitLedgerDeltaUpdates(sb, rows, reverseDeltas),
    hasLinkedPayments
      ? sb
          .from('payments')
          .delete()
          .eq('sale_id', saleId)
          .eq('payment_type', 'PAYMENT_IN')
          .then((res) => {
            if (res.error) throw res.error;
          })
      : Promise.resolve(),
  ]);

  // Batch 4: remove the sale row (cascade removes sale_items)
  const { error } = await sb.from('sales').delete().eq('id', saleId);
  if (error) throw error;
}

export async function updateSale(
  saleId: string,
  input: Omit<Sale, 'id' | 'invoiceNo'> & { invoiceNo?: string }
): Promise<Sale> {
  const sb = getSupabaseClient();
  if (!sb) {
    const snap = readLocalSnapshot();
    const updated = updateSaleInSnapshot(snap, saleId, input);
    writeLocalSnapshot(snap);
    return updated;
  }

  // Batch 1: read existing sale state & line items
  const [{ data: existingSale, error: saleErr }, { data: existingItems, error: itemsErr }, { data: linkedPayments, error: payErr }] =
    await Promise.all([
      sb
        .from('sales')
        .select('invoice_no, party_id, balance_due, amount_received, net_total, payment_mode, payment_split')
        .eq('id', saleId)
        .single(),
      sb.from('sale_items').select('item_id, qty').eq('sale_id', saleId),
      sb
        .from('payments')
        .select('cash_account_id, amount, mode')
        .eq('sale_id', saleId)
        .eq('payment_type', 'PAYMENT_IN'),
    ]);
  if (saleErr || !existingSale) throw saleErr ?? new Error('Bill not found');
  if (itemsErr) throw itemsErr;
  if (payErr) throw payErr;

  const invoiceNo = input.invoiceNo?.trim() || String(existingSale.invoice_no);
  const balanceDue = round2(Math.max(0, input.netTotal - input.amountReceived));

  // Combine reversal of old sale with application of edited sale so unchanged stocks/balances need 0 queries
  const netDeltas = collectSaleReverseDeltas(
    existingSale,
    existingItems ?? [],
    linkedPayments ?? []
  );
  for (const line of input.items) {
    addLedgerDelta(netDeltas.itemDeltas, line.itemId, -line.qty);
  }
  if (input.partyId && balanceDue > 0) {
    addLedgerDelta(netDeltas.partyDeltas, input.partyId, balanceDue);
  }
  const effectiveReceived = round2(Math.min(Math.max(0, input.amountReceived), Math.max(0, input.netTotal)));
  if (input.paymentMode === 'SPLIT' && input.paymentSplit.length > 0) {
    for (const s of input.paymentSplit) {
      if (s.mode !== 'CREDIT' && s.amount > 0) {
        addLedgerDelta(netDeltas.cashTypeDeltas, mapPaymentModeToAccountType(s.mode), s.amount);
      }
    }
  } else if (input.paymentMode !== 'CREDIT' && effectiveReceived > 0) {
    addLedgerDelta(
      netDeltas.cashTypeDeltas,
      mapPaymentModeToAccountType(input.paymentMode),
      effectiveReceived
    );
  }

  // Batch 2: update sales header, delete old sale_items/linked payments, AND fetch only changed stocks/balances in parallel
  const [updRes, delItemsRes, delPaysRes, deltaRows] = await Promise.all([
    sb
      .from('sales')
      .update({
        doc_type: input.docType,
        invoice_no: invoiceNo,
        sale_date: input.saleDate,
        party_id: input.partyId ?? null,
        customer_name: input.customerName || 'Walk-in Customer',
        customer_mobile: input.customerMobile ?? '',
        pricing_mode: input.pricingMode,
        subtotal: input.subtotal,
        item_discount_total: input.itemDiscountTotal,
        bill_discount_value: input.billDiscountValue,
        bill_discount_type: input.billDiscountType,
        bill_discount_amount: input.billDiscountAmount,
        additional_charges: input.additionalCharges,
        net_total: input.netTotal,
        amount_received: input.amountReceived,
        balance_due: balanceDue,
        payment_mode: input.paymentMode,
        payment_split: input.paymentSplit ?? [],
        remarks: input.remarks ?? '',
      })
      .eq('id', saleId),
    sb.from('sale_items').delete().eq('sale_id', saleId),
    (linkedPayments ?? []).length > 0
      ? sb.from('payments').delete().eq('sale_id', saleId).eq('payment_type', 'PAYMENT_IN')
      : Promise.resolve({ error: null }),
    fetchLedgerDeltaRows(sb, netDeltas),
  ]);
  if (updRes.error) throw updRes.error;
  if (delItemsRes.error) throw delItemsRes.error;
  if (delPaysRes.error) throw delPaysRes.error;

  // Batch 3: insert new sale_items and apply all net stock/party/cash updates in parallel
  const itemRows = input.items.map((l) => ({
    sale_id: saleId,
    item_id: l.itemId ?? null,
    barcode: l.barcode,
    item_name: l.itemName,
    size_range: l.sizeRange ?? '',
    qty: l.qty,
    unit: l.unit || 'PCS',
    unit_price: l.unitPrice,
    discount_value: l.discountValue,
    discount_type: l.discountType,
    discount_amount: l.discountAmount,
    tax_rate: 0,
    line_total: l.lineTotal,
    purchase_price_snapshot: l.purchasePriceSnapshot ?? 0,
  }));

  await Promise.all([
    itemRows.length > 0
      ? sb.from('sale_items').insert(itemRows).then((res) => {
          if (res.error) throw res.error;
        })
      : Promise.resolve(),
    commitLedgerDeltaUpdates(sb, deltaRows, netDeltas),
  ]);

  return {
    ...input,
    id: saleId,
    invoiceNo,
    balanceDue,
  };
}

export async function createPurchase(
  input: Omit<Purchase, 'id' | 'purchaseNo'> & { purchaseNo?: string }
): Promise<Purchase> {
  const sb = getSupabaseClient();
  if (!sb) {
    const snap = readLocalSnapshot();
    const purchaseNo = input.purchaseNo?.trim() || `PUR-${snap.settings.nextPurchaseNo}`;
    if (!input.purchaseNo?.trim()) {
      snap.settings.nextPurchaseNo += 1;
    }

    const balanceDue = round2(Math.max(0, input.totalAmount - input.amountPaid));
    const purchase: Purchase = {
      ...input,
      id: makeUuid(),
      purchaseNo,
      balanceDue,
    };

    applyPurchaseEffectsToSnapshot(snap, purchase);
    snap.purchases.unshift(purchase);
    writeLocalSnapshot(snap);
    return purchase;
  }

  const { data, error } = await sb.rpc('create_purchase_tx', { payload: input });
  if (error) throw error;
  return {
    ...input,
    id: data.id,
    purchaseNo: data.purchaseNo,
    balanceDue: round2(Math.max(0, input.totalAmount - input.amountPaid)),
  };
}

export async function recordPayment(input: Omit<PaymentRecord, 'id'>): Promise<PaymentRecord> {
  const sb = getSupabaseClient();
  if (!sb) {
    const snap = readLocalSnapshot();
    const rec: PaymentRecord = { ...input, id: makeUuid() };
    applyPaymentEffectsToSnapshot(snap, rec);
    snap.payments.unshift(rec);
    writeLocalSnapshot(snap);
    return rec;
  }

  const deltas = createEmptyDeltaBundle();
  if (input.paymentType === 'PAYMENT_IN') {
    addLedgerDelta(deltas.partyDeltas, input.partyId, -input.amount);
    if (input.cashAccountId) {
      addLedgerDelta(deltas.cashIdDeltas, input.cashAccountId, input.amount);
    } else {
      addLedgerDelta(deltas.cashTypeDeltas, mapPaymentModeToAccountType(input.mode), input.amount);
    }
  } else if (input.paymentType === 'PAYMENT_OUT') {
    addLedgerDelta(deltas.partyDeltas, input.partyId, input.amount);
    if (input.cashAccountId) {
      addLedgerDelta(deltas.cashIdDeltas, input.cashAccountId, -input.amount);
    } else {
      addLedgerDelta(deltas.cashTypeDeltas, mapPaymentModeToAccountType(input.mode), -input.amount);
    }
  } else if (input.paymentType === 'TRANSFER') {
    addLedgerDelta(deltas.cashIdDeltas, input.cashAccountId, -input.amount);
    addLedgerDelta(deltas.cashIdDeltas, input.toCashAccountId, input.amount);
  }

  const needSaleFetch = input.paymentType === 'PAYMENT_IN' && Boolean(input.saleId);

  // Batch 1: insert payment AND fetch touched party/cash/sale rows in parallel
  const [insRes, deltaRows, saleRes] = await Promise.all([
    sb
      .from('payments')
      .insert({
        payment_type: input.paymentType,
        payment_date: input.paymentDate,
        party_id: input.partyId ?? null,
        party_name: input.partyName,
        cash_account_id: input.cashAccountId ?? null,
        to_cash_account_id: input.toCashAccountId ?? null,
        sale_id: input.saleId ?? null,
        purchase_id: input.purchaseId ?? null,
        amount: input.amount,
        mode: input.mode,
        notes: input.notes,
      })
      .select()
      .single(),
    fetchLedgerDeltaRows(sb, deltas),
    needSaleFetch && input.saleId
      ? sb.from('sales').select('amount_received, net_total').eq('id', input.saleId).single()
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (insRes.error) throw insRes.error;
  if (saleRes.error) throw saleRes.error;

  // Batch 2: apply all balance updates in parallel
  await Promise.all([
    commitLedgerDeltaUpdates(sb, deltaRows, deltas),
    saleRes.data && input.saleId
      ? (() => {
          const newRec = round2(Number(saleRes.data.amount_received) + input.amount);
          return sb
            .from('sales')
            .update({
              amount_received: newRec,
              balance_due: round2(Math.max(0, Number(saleRes.data.net_total) - newRec)),
            })
            .eq('id', input.saleId)
            .then((res) => {
              if (res.error) throw res.error;
            });
        })()
      : Promise.resolve(),
  ]);

  return { ...input, id: insRes.data.id };
}

export async function queueTags(
  entries: Array<Omit<TagQueueEntry, 'id' | 'status' | 'createdAt'>>
): Promise<TagQueueEntry[]> {
  if (entries.length === 0) return [];
  const now = new Date().toISOString();
  const sb = getSupabaseClient();
  if (!sb) {
    const snap = readLocalSnapshot();
    const touched: TagQueueEntry[] = [];
    for (const e of entries) {
      const existingPending = snap.tagQueue.find(
        (t) => t.status === 'PENDING' && t.barcode === e.barcode
      );
      if (existingPending) {
        existingPending.qtyToPrint += e.qtyToPrint;
        touched.push({ ...existingPending });
      } else {
        const created: TagQueueEntry = {
          ...e,
          id: makeUuid(),
          status: 'PENDING',
          createdAt: now,
        };
        snap.tagQueue.unshift(created);
        touched.push(created);
      }
    }
    writeLocalSnapshot(snap);
    return touched;
  }

  const payload = entries.map((e) => ({
    item_id: e.itemId ?? null,
    barcode: e.barcode,
    item_name: e.itemName,
    size_range: e.sizeRange,
    retail_price: e.retailPrice,
    mrp: e.mrp,
    qty_to_print: e.qtyToPrint,
    source: e.source,
    status: 'PENDING',
  }));
  const { data, error } = await sb.from('tag_print_queue').insert(payload).select();
  if (error) throw error;
  return (data ?? []).map((t) => ({
    id: t.id,
    itemId: t.item_id ?? undefined,
    barcode: t.barcode,
    itemName: t.item_name,
    sizeRange: t.size_range ?? '',
    retailPrice: Number(t.retail_price),
    mrp: Number(t.mrp),
    qtyToPrint: Number(t.qty_to_print),
    source: t.source,
    status: t.status,
    createdAt: t.created_at,
  }));
}

export async function updateTagQueueQty(id: string, qtyToPrint: number): Promise<void> {
  const safeQty = Math.max(1, Math.round(qtyToPrint));
  const sb = getSupabaseClient();
  if (!sb) {
    const snap = readLocalSnapshot();
    const row = snap.tagQueue.find((t) => t.id === id);
    if (row) row.qtyToPrint = safeQty;
    writeLocalSnapshot(snap);
    return;
  }
  const { error } = await sb.from('tag_print_queue').update({ qty_to_print: safeQty }).eq('id', id);
  if (error) throw error;
}

export async function removeTagQueueEntry(id: string): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) {
    const snap = readLocalSnapshot();
    snap.tagQueue = snap.tagQueue.filter((t) => t.id !== id);
    writeLocalSnapshot(snap);
    return;
  }
  const { error } = await sb.from('tag_print_queue').delete().eq('id', id);
  if (error) throw error;
}

export async function markTagsPrinted(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const sb = getSupabaseClient();
  if (!sb) {
    const snap = readLocalSnapshot();
    for (const t of snap.tagQueue) {
      if (ids.includes(t.id)) t.status = 'PRINTED';
    }
    writeLocalSnapshot(snap);
    return;
  }
  const { error } = await sb
    .from('tag_print_queue')
    .update({ status: 'PRINTED' })
    .in('id', ids);
  if (error) throw error;
}

export async function clearCompletedTagQueue(): Promise<void> {
  const sb = getSupabaseClient();
  if (!sb) {
    const snap = readLocalSnapshot();
    snap.tagQueue = snap.tagQueue.filter((t) => t.status === 'PENDING');
    writeLocalSnapshot(snap);
    return;
  }
  const { error } = await sb.from('tag_print_queue').delete().eq('status', 'PRINTED');
  if (error) throw error;
}

export function exportLocalSnapshotJson(): string {
  return JSON.stringify(readLocalSnapshot(), null, 2);
}

export function exportActiveSnapshotJson(snapshot: AppDataSnapshot): string {
  return JSON.stringify(snapshot, null, 2);
}

export function importLocalSnapshotJson(rawJson: string): AppDataSnapshot {
  const parsed = JSON.parse(rawJson) as AppDataSnapshot;
  if (!parsed || !parsed.settings || !Array.isArray(parsed.items)) {
    throw new Error('Invalid VastraDesk-POS backup JSON file');
  }
  const defaults = createDefaultSnapshot();
  const normalized: AppDataSnapshot = {
    ...defaults,
    ...parsed,
    settings: { ...defaults.settings, ...parsed.settings },
  };
  writeLocalSnapshot(normalized);
  return normalized;
}

export async function restoreBackupSnapshot(rawJson: string): Promise<AppDataSnapshot> {
  const restored = importLocalSnapshotJson(rawJson);
  if (getSupabaseClient()) {
    await pushLocalDataToSupabase(restored);
  }
  return restored;
}

export function resetLocalDemoData(): AppDataSnapshot {
  const fresh = createDefaultSnapshot();
  fresh.items = [];
  fresh.parties = [];
  fresh.sales = [];
  fresh.purchases = [];
  fresh.payments = [];
  fresh.tagQueue = [];
  writeLocalSnapshot(fresh);
  return fresh;
}

async function runChunked<T>(
  rows: T[],
  chunkSize: number,
  concurrency: number,
  worker: (chunk: T[]) => Promise<void>,
  onAfterChunk?: (completedCount: number, totalCount: number) => void
): Promise<void> {
  if (rows.length === 0) return;
  const chunks: T[][] = [];
  for (let i = 0; i < rows.length; i += chunkSize) {
    chunks.push(rows.slice(i, i + chunkSize));
  }
  let nextIdx = 0;
  let completed = 0;
  const workerCount = Math.min(concurrency, chunks.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIdx < chunks.length) {
        const idx = nextIdx;
        nextIdx += 1;
        const chunk = chunks[idx];
        await worker(chunk);
        completed += chunk.length;
        onAfterChunk?.(completed, rows.length);
      }
    })
  );
}

function dedupeByKey<T>(rows: T[], getKey: (row: T) => string): T[] {
  const seen = new Map<string, T>();
  for (let i = 0; i < rows.length; i += 1) {
    seen.set(getKey(rows[i]), rows[i]);
  }
  return Array.from(seen.values());
}

function normalizeInvoiceKey(no: string): string {
  return no
    .trim()
    .replace(/^#/, '')
    .replace(/^inv[-\s]*/i, '')
    .toUpperCase();
}

function normalizePartyPhoneKey(mobile: string): string {
  const digits = mobile.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  if (digits.length >= 10) return digits.slice(-10);
  return digits;
}

export async function importVyaparBundle(
  bundle: ParsedVyaparBundle,
  options: VyaparMigrationOptions,
  onProgress?: (label: string) => void
): Promise<VyaparMigrationResult> {
  bulkOperationActive = true;
  try {
    return await importVyaparBundleInner(bundle, options, onProgress);
  } finally {
    bulkOperationActive = false;
  }
}

async function importVyaparBundleInner(
  bundle: ParsedVyaparBundle,
  options: VyaparMigrationOptions,
  onProgress?: (label: string) => void
): Promise<VyaparMigrationResult> {
  const sb = getSupabaseClient();
  if (!sb) {
    onProgress?.('Merging records into local database...');
    const snap = readLocalSnapshot();
    const { nextSnapshot, result } = applyVyaparMigrationToSnapshot(snap, bundle, options);
    writeLocalSnapshot(nextSnapshot);
    return result;
  }

  onProgress?.('Loading existing cloud snapshot...');
  const currentSnap = await loadSnapshot();
  onProgress?.('Matching parties, items, and invoices...');
  const { nextSnapshot, result } = applyVyaparMigrationToSnapshot(currentSnap, bundle, options);
  const now = new Date().toISOString();

  // 1. Upsert Parties (chunked + mobile uniqueness guard)
  if (options.importParties && bundle.parties.length > 0) {
    const existingPartyIds = new Set(currentSnap.parties.map((p) => p.id));
    const bundleMobiles = new Set(
      bundle.parties.map((p) => normalizePartyPhoneKey(p.mobile)).filter(Boolean)
    );
    const bundleNames = new Set(
      bundle.parties.map((p) => p.name.trim().toLowerCase()).filter(Boolean)
    );
    const touchedParties = nextSnapshot.parties.filter(
      (p) =>
        !existingPartyIds.has(p.id) ||
        (p.mobile && bundleMobiles.has(normalizePartyPhoneKey(p.mobile))) ||
        bundleNames.has(p.name.trim().toLowerCase())
    );

    const mobileOwner = new Map<string, string>();
    for (const p of currentSnap.parties) {
      if (p.mobile) mobileOwner.set(p.mobile, p.id);
    }

    const partyRows = dedupeByKey(
      touchedParties.map((p) => {
        let mobileVal: string | null = p.mobile || null;
        if (mobileVal) {
          const owner = mobileOwner.get(mobileVal);
          if (owner && owner !== p.id) {
            mobileVal = null;
          } else {
            mobileOwner.set(mobileVal, p.id);
          }
        }
        return {
          id: p.id,
          name: p.name,
          mobile: mobileVal,
          party_type: p.partyType,
          address: p.address,
          opening_balance: p.openingBalance,
          current_balance: p.currentBalance,
          gstin: p.gstin,
          loyalty_points: p.loyaltyPoints,
          notes: p.notes,
          updated_at: now,
        };
      }),
      (r) => r.id
    );

    await runChunked(
      partyRows,
      400,
      3,
      async (chunk) => {
        const { error } = await sb.from('parties').upsert(chunk, { onConflict: 'id' });
        if (error) throw error;
      },
      (done, total) => onProgress?.(`Uploading Parties (${done.toLocaleString()} / ${total.toLocaleString()})...`)
    );
  }

  // 2. Upsert Items (chunked)
  if (options.importItems && bundle.items.length > 0) {
    const existingItemIds = new Set(currentSnap.items.map((i) => i.id));
    const bundleCodes = new Set(bundle.items.map((i) => i.barcode.trim().toUpperCase()));
    const bundleItemNames = new Set(bundle.items.map((i) => i.name.trim().toLowerCase()));
    const touchedItems = nextSnapshot.items.filter(
      (i) =>
        !existingItemIds.has(i.id) ||
        bundleCodes.has(i.barcode.trim().toUpperCase()) ||
        bundleItemNames.has(i.name.trim().toLowerCase())
    );

    const itemRows = dedupeByKey(
      touchedItems.map((i) => ({
        id: i.id,
        barcode: i.barcode,
        name: i.name,
        category: i.category,
        size_range: i.sizeRange,
        unit: i.unit,
        retail_price: i.retailPrice,
        default_discount_value: i.defaultDiscountValue,
        default_discount_type: i.defaultDiscountType,
        wholesale_price: i.wholesalePrice,
        purchase_price: i.purchasePrice,
        mrp: i.mrp,
        current_stock: i.currentStock,
        min_stock_alert: i.minStockAlert,
        tax_rate: i.taxRate,
        is_active: i.isActive,
        updated_at: now,
      })),
      (r) => r.barcode
    );

    await runChunked(
      itemRows,
      400,
      3,
      async (chunk) => {
        const { error } = await sb.from('items').upsert(chunk, { onConflict: 'barcode' });
        if (error) throw error;
      },
      (done, total) => onProgress?.(`Uploading Items (${done.toLocaleString()} / ${total.toLocaleString()})...`)
    );
  }

  // 3. Upsert Imported Sales & Sale Items (chunked)
  if (options.importSales && bundle.sales.length > 0) {
    const existingIds = new Set(currentSnap.sales.map((s) => s.id));
    const importedKeys = new Set(bundle.sales.map((s) => normalizeInvoiceKey(s.invoiceNo)));
    const touchedSales = dedupeByKey(
      nextSnapshot.sales.filter(
        (s) => !existingIds.has(s.id) || importedKeys.has(normalizeInvoiceKey(s.invoiceNo))
      ),
      (s) => s.invoiceNo
    );

    const saleHeaderRows = touchedSales.map((s) => ({
      id: s.id,
      doc_type: s.docType,
      invoice_no: s.invoiceNo,
      sale_date: s.saleDate,
      party_id: s.partyId ?? null,
      customer_name: s.customerName,
      customer_mobile: s.customerMobile,
      pricing_mode: s.pricingMode,
      subtotal: s.subtotal,
      item_discount_total: s.itemDiscountTotal,
      bill_discount_value: s.billDiscountValue,
      bill_discount_type: s.billDiscountType,
      bill_discount_amount: s.billDiscountAmount,
      additional_charges: s.additionalCharges,
      net_total: s.netTotal,
      amount_received: s.amountReceived,
      balance_due: s.balanceDue,
      payment_mode: s.paymentMode,
      payment_split: s.paymentSplit,
      remarks: s.remarks,
    }));

    await runChunked(
      saleHeaderRows,
      300,
      3,
      async (chunk) => {
        const { error } = await sb.from('sales').upsert(chunk, { onConflict: 'id' });
        if (error) throw error;
      },
      (done, total) => onProgress?.(`Uploading Sale Invoices (${done.toLocaleString()} / ${total.toLocaleString()})...`)
    );

    const updatedSaleIds = touchedSales.filter((s) => existingIds.has(s.id)).map((s) => s.id);
    if (updatedSaleIds.length > 0) {
      await runChunked(updatedSaleIds, 200, 3, async (idChunk) => {
        const { error } = await sb.from('sale_items').delete().in('sale_id', idChunk);
        if (error) throw error;
      });
    }

    const allSaleItemRows = touchedSales.flatMap((s) =>
      s.items.map((l) => ({
        sale_id: s.id,
        item_id: l.itemId ?? null,
        barcode: l.barcode,
        item_name: l.itemName,
        size_range: l.sizeRange,
        qty: l.qty,
        unit: l.unit,
        unit_price: l.unitPrice,
        discount_value: l.discountValue,
        discount_type: l.discountType,
        discount_amount: l.discountAmount,
        tax_rate: 0,
        line_total: l.lineTotal,
        purchase_price_snapshot: l.purchasePriceSnapshot,
      }))
    );

    await runChunked(
      allSaleItemRows,
      450,
      3,
      async (chunk) => {
        const { error } = await sb.from('sale_items').insert(chunk);
        if (error) throw error;
      },
      (done, total) => onProgress?.(`Uploading Line Items (${done.toLocaleString()} / ${total.toLocaleString()})...`)
    );
  }

  // 4. Upsert Imported Purchases & Purchase Items (chunked)
  if (options.importPurchases && bundle.purchases.length > 0) {
    const existingIds = new Set(currentSnap.purchases.map((p) => p.id));
    const importedKeys = new Set(bundle.purchases.map((p) => normalizeInvoiceKey(p.purchaseNo)));
    const touchedPurchases = dedupeByKey(
      nextSnapshot.purchases.filter(
        (p) => !existingIds.has(p.id) || importedKeys.has(normalizeInvoiceKey(p.purchaseNo))
      ),
      (p) => p.purchaseNo
    );

    const purchaseRows = touchedPurchases.map((p) => ({
      id: p.id,
      purchase_no: p.purchaseNo,
      supplier_bill_no: p.supplierBillNo,
      purchase_date: p.purchaseDate,
      party_id: p.partyId ?? null,
      supplier_name: p.supplierName,
      total_amount: p.totalAmount,
      amount_paid: p.amountPaid,
      balance_due: p.balanceDue,
      payment_mode: p.paymentMode,
      notes: p.notes,
    }));

    await runChunked(
      purchaseRows,
      300,
      3,
      async (chunk) => {
        const { error } = await sb.from('purchases').upsert(chunk, { onConflict: 'id' });
        if (error) throw error;
      },
      (done, total) => onProgress?.(`Uploading Purchases (${done.toLocaleString()} / ${total.toLocaleString()})...`)
    );

    const updatedPurchaseIds = touchedPurchases.filter((p) => existingIds.has(p.id)).map((p) => p.id);
    if (updatedPurchaseIds.length > 0) {
      await runChunked(updatedPurchaseIds, 200, 3, async (idChunk) => {
        const { error } = await sb.from('purchase_items').delete().in('purchase_id', idChunk);
        if (error) throw error;
      });
    }

    const allPurchaseItemRows = touchedPurchases.flatMap((p) =>
      p.items.map((l) => ({
        purchase_id: p.id,
        item_id: l.itemId ?? null,
        barcode: l.barcode,
        item_name: l.itemName,
        size_range: l.sizeRange,
        qty: l.qty,
        unit: l.unit,
        purchase_rate: l.purchaseRate,
        retail_price_snapshot: l.retailPriceSnapshot,
        wholesale_price_snapshot: l.wholesalePriceSnapshot,
        line_total: l.lineTotal,
      }))
    );

    await runChunked(allPurchaseItemRows, 450, 3, async (chunk) => {
      const { error } = await sb.from('purchase_items').insert(chunk);
      if (error) throw error;
    });
  }

  // 5. Insert Newly Added Payments (chunked)
  if (options.importPayments && bundle.payments.length > 0) {
    const existingIds = new Set(currentSnap.payments.map((p) => p.id));
    const addedPayments = nextSnapshot.payments.filter((p) => !existingIds.has(p.id));
    const paymentRows = addedPayments.map((p) => ({
      id: p.id,
      payment_type: p.paymentType,
      payment_date: p.paymentDate,
      party_id: p.partyId ?? null,
      party_name: p.partyName,
      amount: p.amount,
      mode: p.mode,
      notes: p.notes,
    }));
    await runChunked(paymentRows, 400, 3, async (chunk) => {
      const { error } = await sb.from('payments').insert(chunk);
      if (error) throw error;
    });
  }

  onProgress?.('Finalizing shop settings...');
  await saveSettings(nextSnapshot.settings);
  return result;
}

export interface OfflineSyncFlushResult {
  synced: number;
  remaining: number;
  lastError: string | null;
}

export async function flushOfflineQueue(): Promise<OfflineSyncFlushResult> {
  const sb = getSupabaseClient();
  const queue = readOfflineQueue();
  if (!sb || queue.length === 0) {
    return { synced: 0, remaining: queue.length, lastError: null };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { synced: 0, remaining: queue.length, lastError: 'Device is offline' };
  }

  let synced = 0;
  let lastError: string | null = null;

  for (const entry of queue) {
    try {
      switch (entry.type) {
        case 'CREATE_SALE': {
          const payload = entry.payload as Omit<Sale, 'id' | 'invoiceNo'> & { invoiceNo?: string };
          const { error } = await sb.rpc('create_sale_tx', { payload });
          if (error) throw error;
          break;
        }
        case 'UPDATE_SALE': {
          const { saleId, input } = entry.payload as {
            saleId: string;
            input: Omit<Sale, 'id' | 'invoiceNo'> & { invoiceNo?: string };
          };
          await updateSale(saleId, input);
          break;
        }
        case 'DELETE_SALE': {
          const { saleId } = entry.payload as { saleId: string };
          await deleteSale(saleId);
          break;
        }
        case 'UPSERT_ITEM': {
          const input = entry.payload as Omit<Item, 'id' | 'createdAt' | 'updatedAt'> & { id?: string };
          await upsertItem(input);
          break;
        }
        case 'DELETE_ITEM': {
          const { id } = entry.payload as { id: string };
          await deleteItem(id);
          break;
        }
        case 'UPSERT_PARTY': {
          const input = entry.payload as Omit<Party, 'id' | 'createdAt' | 'currentBalance'> & {
            id?: string;
            currentBalance?: number;
          };
          await upsertParty(input);
          break;
        }
        case 'CREATE_PURCHASE': {
          const payload = entry.payload as Omit<Purchase, 'id' | 'purchaseNo'> & { purchaseNo?: string };
          const { error } = await sb.rpc('create_purchase_tx', { payload });
          if (error) throw error;
          break;
        }
        case 'RECORD_PAYMENT': {
          const input = entry.payload as Omit<PaymentRecord, 'id'>;
          await recordPayment(input);
          break;
        }
        case 'SAVE_SETTINGS': {
          const settings = entry.payload as ShopSettings;
          await saveSettings(settings);
          break;
        }
      }
      removeOfflineMutation(entry.id);
      synced += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      markOfflineMutationError(entry.id, msg);
      lastError = msg;
      if (isLikelyNetworkError(err)) {
        break;
      }
    }
  }

  return {
    synced,
    remaining: readOfflineQueue().length,
    lastError,
  };
}

export interface LocalToCloudMigrationResult {
  items: number;
  parties: number;
  sales: number;
  purchases: number;
  payments: number;
  tags: number;
}

/**
 * Safely uploads local browser/PC snapshot data into connected Supabase PostgreSQL
 * in foreign-key order without overwriting newer cloud rows unnecessarily.
 */
export async function pushLocalDataToSupabase(
  sourceSnapshot?: AppDataSnapshot
): Promise<LocalToCloudMigrationResult> {
  const sb = getSupabaseClient();
  if (!sb) {
    throw new Error('Connect to Supabase PostgreSQL first before uploading local data.');
  }

  const local = sourceSnapshot ?? readLocalSnapshot();
  const now = new Date().toISOString();

  // 1. Settings
  await saveSettings(local.settings);

  // 2. Cash Accounts (match by account_type)
  for (const acct of local.cashAccounts) {
    const { data: existingAccts } = await sb
      .from('cash_accounts')
      .select('id')
      .eq('account_type', acct.accountType)
      .limit(1);
    if (existingAccts?.[0]) {
      await sb
        .from('cash_accounts')
        .update({ name: acct.name, balance: acct.balance })
        .eq('id', existingAccts[0].id);
    } else {
      await sb.from('cash_accounts').insert({
        name: acct.name,
        account_type: acct.accountType,
        balance: acct.balance,
      });
    }
  }

  // 3. Parties (chunked)
  if (local.parties.length > 0) {
    const partyRows = dedupeByKey(
      local.parties.map((p) => ({
        id: p.id,
        name: p.name,
        mobile: p.mobile || null,
        party_type: p.partyType,
        address: p.address,
        opening_balance: p.openingBalance,
        current_balance: p.currentBalance,
        gstin: p.gstin,
        loyalty_points: p.loyaltyPoints,
        notes: p.notes,
        updated_at: now,
      })),
      (r) => r.id
    );
    await runChunked(partyRows, 400, 3, async (chunk) => {
      const { error } = await sb.from('parties').upsert(chunk, { onConflict: 'id' });
      if (error) throw error;
    });
  }

  // 4. Items (chunked)
  if (local.items.length > 0) {
    const itemRows = dedupeByKey(
      local.items.map((i) => ({
        id: i.id,
        barcode: i.barcode.trim().toUpperCase(),
        name: i.name.trim(),
        category: i.category.trim().toUpperCase() || 'GENERAL',
        size_range: i.sizeRange.trim() || 'FREE SIZE',
        unit: i.unit.trim().toUpperCase() || 'PCS',
        retail_price: i.retailPrice,
        default_discount_value: i.defaultDiscountValue,
        default_discount_type: i.defaultDiscountType,
        wholesale_price: i.wholesalePrice,
        purchase_price: i.purchasePrice,
        mrp: i.mrp,
        current_stock: i.currentStock,
        min_stock_alert: i.minStockAlert,
        tax_rate: i.taxRate,
        is_active: i.isActive,
        updated_at: now,
      })),
      (r) => r.barcode
    );
    await runChunked(itemRows, 400, 3, async (chunk) => {
      const { error } = await sb.from('items').upsert(chunk, { onConflict: 'barcode' });
      if (error) throw error;
    });
  }

  // 5. Sales & Sale Items (chunked)
  if (local.sales.length > 0) {
    const saleHeaderRows = dedupeByKey(
      local.sales.map((s) => ({
        id: s.id,
        doc_type: s.docType,
        invoice_no: s.invoiceNo,
        sale_date: s.saleDate,
        party_id: s.partyId ?? null,
        customer_name: s.customerName,
        customer_mobile: s.customerMobile,
        pricing_mode: s.pricingMode,
        subtotal: s.subtotal,
        item_discount_total: s.itemDiscountTotal,
        bill_discount_value: s.billDiscountValue,
        bill_discount_type: s.billDiscountType,
        bill_discount_amount: s.billDiscountAmount,
        additional_charges: s.additionalCharges,
        net_total: s.netTotal,
        amount_received: s.amountReceived,
        balance_due: s.balanceDue,
        payment_mode: s.paymentMode,
        payment_split: s.paymentSplit,
        remarks: s.remarks,
      })),
      (r) => r.invoice_no
    );
    await runChunked(saleHeaderRows, 300, 3, async (chunk) => {
      const { error } = await sb.from('sales').upsert(chunk, { onConflict: 'id' });
      if (error) throw error;
    });

    await runChunked(
      local.sales.map((s) => s.id),
      200,
      3,
      async (idChunk) => {
        const { error } = await sb.from('sale_items').delete().in('sale_id', idChunk);
        if (error) throw error;
      }
    );

    const saleItemRows = local.sales.flatMap((s) =>
      s.items.map((l) => ({
        sale_id: s.id,
        item_id: l.itemId ?? null,
        barcode: l.barcode,
        item_name: l.itemName,
        size_range: l.sizeRange,
        qty: l.qty,
        unit: l.unit,
        unit_price: l.unitPrice,
        discount_value: l.discountValue,
        discount_type: l.discountType,
        discount_amount: l.discountAmount,
        tax_rate: 0,
        line_total: l.lineTotal,
        purchase_price_snapshot: l.purchasePriceSnapshot,
      }))
    );
    await runChunked(saleItemRows, 450, 3, async (chunk) => {
      const { error } = await sb.from('sale_items').insert(chunk);
      if (error) throw error;
    });
  }

  // 6. Purchases & Purchase Items (chunked)
  if (local.purchases.length > 0) {
    const purchaseRows = dedupeByKey(
      local.purchases.map((p) => ({
        id: p.id,
        purchase_no: p.purchaseNo,
        supplier_bill_no: p.supplierBillNo,
        purchase_date: p.purchaseDate,
        party_id: p.partyId ?? null,
        supplier_name: p.supplierName,
        total_amount: p.totalAmount,
        amount_paid: p.amountPaid,
        balance_due: p.balanceDue,
        payment_mode: p.paymentMode,
        notes: p.notes,
      })),
      (r) => r.purchase_no
    );
    await runChunked(purchaseRows, 300, 3, async (chunk) => {
      const { error } = await sb.from('purchases').upsert(chunk, { onConflict: 'id' });
      if (error) throw error;
    });

    await runChunked(
      local.purchases.map((p) => p.id),
      200,
      3,
      async (idChunk) => {
        const { error } = await sb.from('purchase_items').delete().in('purchase_id', idChunk);
        if (error) throw error;
      }
    );

    const purchaseItemRows = local.purchases.flatMap((p) =>
      p.items.map((l) => ({
        purchase_id: p.id,
        item_id: l.itemId ?? null,
        barcode: l.barcode,
        item_name: l.itemName,
        size_range: l.sizeRange,
        qty: l.qty,
        unit: l.unit,
        purchase_rate: l.purchaseRate,
        retail_price_snapshot: l.retailPriceSnapshot,
        wholesale_price_snapshot: l.wholesalePriceSnapshot,
        line_total: l.lineTotal,
      }))
    );
    await runChunked(purchaseItemRows, 450, 3, async (chunk) => {
      const { error } = await sb.from('purchase_items').insert(chunk);
      if (error) throw error;
    });
  }

  // 7. Payments (chunked)
  if (local.payments.length > 0) {
    await runChunked(
      local.payments.map((p) => ({
        id: p.id,
        payment_type: p.paymentType,
        payment_date: p.paymentDate,
        party_id: p.partyId ?? null,
        party_name: p.partyName,
        amount: p.amount,
        mode: p.mode,
        notes: p.notes,
      })),
      400,
      3,
      async (chunk) => {
        const { error } = await sb.from('payments').upsert(chunk, { onConflict: 'id' });
        if (error) throw error;
      }
    );
  }

  // 8. Pending Tag Queue (chunked)
  const pendingTags = local.tagQueue.filter((t) => t.status === 'PENDING');
  if (pendingTags.length > 0) {
    await runChunked(
      pendingTags.map((t) => ({
        id: t.id,
        item_id: t.itemId ?? null,
        barcode: t.barcode,
        item_name: t.itemName,
        size_range: t.sizeRange,
        retail_price: t.retailPrice,
        mrp: t.mrp,
        qty_to_print: t.qtyToPrint,
        source: t.source,
        status: t.status,
      })),
      400,
      3,
      async (chunk) => {
        const { error } = await sb.from('tag_print_queue').upsert(chunk, { onConflict: 'id' });
        if (error) throw error;
      }
    );
  }

  return {
    items: local.items.length,
    parties: local.parties.length,
    sales: local.sales.length,
    purchases: local.purchases.length,
    payments: local.payments.length,
    tags: pendingTags.length,
  };
}

