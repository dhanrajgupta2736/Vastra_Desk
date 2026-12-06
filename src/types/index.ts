export type DiscountType = 'PERCENT' | 'FLAT';
export type PartyType = 'RETAIL' | 'WHOLESALE' | 'SUPPLIER' | 'BOTH';
export type PricingMode = 'RETAIL' | 'WHOLESALE';
export type PaymentMode = 'CASH' | 'PHONEPE' | 'UPI' | 'CARD' | 'BANK' | 'CREDIT' | 'SPLIT';
export type PrintMode = 'DRIVER' | 'TSPL';

export type SizeRangePreset = '22-32' | '34-38' | 'M-XXL' | 'FREE SIZE' | string;

export interface LabelCalibration {
  labelWidthMm: number;   // 50mm (2 inch)
  labelHeightMm: number;  // 38mm (1.5 inch)
  columns: number;        // 2-up across 4" roll
  colGapMm: number;       // center gap ~2mm
  rowGapMm: number;       // vertical gap ~3mm
  marginLeftMm: number;
  offsetXmm: number;
  offsetYmm: number;
  showMrp: boolean;
  showSize: boolean;
  showShopName: boolean;
  showPolicyLines?: boolean;
  policyLine1?: string;
  policyLine2?: string;
  policyLine3?: string;
  darkness: number;       // TSPL density 1-15
}

export type ReceiptPageSize = '2INCH' | '3INCH' | '4INCH' | 'CUSTOM';
export type ReceiptTextSize = 'SMALL' | 'MEDIUM' | 'LARGE';

export interface ReceiptConfig {
  pageSize: ReceiptPageSize;
  customChars: number;
  textSize: ReceiptTextSize;
  receiptTitle: string;
  shopState: string;
  shopEmail: string;
  showLogo: boolean;
  showMrp: boolean;
  showPlaceOfSupply: boolean;
  showCurrentBalance: boolean;
  waGroupInviteUrl?: string;
}

export type WhatsAppProvider = 'QR_PACED' | 'CLOUD_API';

export interface ShopSettings {
  id: number;
  shopName: string;
  shopPhone: string;
  shopAddress: string;
  receiptFooter: string;
  nextInvoiceNo: number;
  nextPurchaseNo: number;
  printerName: string;
  printMode: PrintMode;
  labelCalibration: LabelCalibration;
  receiptConfig?: ReceiptConfig;
  whatsappAutoSend: boolean;
  waProvider: WhatsAppProvider;
  waCloudPhoneNumberId: string;
  waCloudAccessToken: string;
  waCloudTemplateName: string;
  enableGst: boolean;
  enableLoyalty: boolean;
}

export interface CashAccount {
  id: string;
  name: string;
  accountType: 'CASH' | 'UPI' | 'BANK';
  balance: number;
}

export interface Item {
  id: string;
  barcode: string;
  name: string;
  category: string;
  sizeRange: SizeRangePreset;
  unit: string;
  retailPrice: number;
  defaultDiscountValue: number;
  defaultDiscountType: DiscountType;
  wholesalePrice: number;
  purchasePrice: number;
  mrp: number;
  currentStock: number;
  minStockAlert: number;
  taxRate: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Party {
  id: string;
  name: string;
  mobile: string;
  partyType: PartyType;
  address: string;
  openingBalance: number;
  /** Positive = Receivable (customer owes us), Negative = Payable (we owe supplier) */
  currentBalance: number;
  gstin: string;
  loyaltyPoints: number;
  notes: string;
  createdAt: string;
}

export interface PaymentSplitEntry {
  mode: Exclude<PaymentMode, 'SPLIT'>;
  amount: number;
}

export interface SaleLineInput {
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
  discountAmount: number;
  lineTotal: number;
  purchasePriceSnapshot: number;
  /** True when this line represents a garment returned during an exchange (negative qty & lineTotal) */
  isReturnLine?: boolean;
}

export interface Sale {
  id: string;
  docType: 'SALE' | 'RETURN' | 'ESTIMATE';
  invoiceNo: string;
  saleDate: string;
  partyId?: string;
  customerName: string;
  customerMobile: string;
  pricingMode: PricingMode;
  subtotal: number;
  itemDiscountTotal: number;
  billDiscountValue: number;
  billDiscountType: DiscountType;
  billDiscountAmount: number;
  additionalCharges: number;
  netTotal: number;
  amountReceived: number;
  balanceDue: number;
  paymentMode: PaymentMode;
  paymentSplit: PaymentSplitEntry[];
  remarks: string;
  items: SaleLineInput[];
  /** Exchange tracking metadata */
  isExchange?: boolean;
  exchangeOfSaleId?: string;
  exchangeOfInvoiceNo?: string;
  returnedTotal?: number;
  newItemsTotal?: number;
}

export interface PurchaseLineInput {
  itemId?: string;
  barcode: string;
  itemName: string;
  sizeRange: string;
  qty: number;
  unit: string;
  purchaseRate: number;
  retailPriceSnapshot: number;
  wholesalePriceSnapshot: number;
  lineTotal: number;
}

export interface Purchase {
  id: string;
  purchaseNo: string;
  supplierBillNo: string;
  purchaseDate: string;
  partyId?: string;
  supplierName: string;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  paymentMode: Exclude<PaymentMode, 'SPLIT'>;
  notes: string;
  items: PurchaseLineInput[];
}

export interface PaymentRecord {
  id: string;
  paymentType: 'PAYMENT_IN' | 'PAYMENT_OUT' | 'TRANSFER';
  paymentDate: string;
  partyId?: string;
  partyName: string;
  cashAccountId?: string;
  toCashAccountId?: string;
  saleId?: string;
  purchaseId?: string;
  amount: number;
  mode: string;
  notes: string;
}

export interface TagQueueEntry {
  id: string;
  itemId?: string;
  barcode: string;
  itemName: string;
  sizeRange: string;
  retailPrice: number;
  mrp: number;
  qtyToPrint: number;
  source: 'ITEM' | 'PURCHASE' | 'MANUAL';
  status: 'PENDING' | 'PRINTED';
  createdAt: string;
}

export interface PosCartLine {
  uid: string;
  itemId?: string;
  barcode: string;
  itemName: string;
  sizeRange: string;
  qty: number;
  unit: string;
  retailPrice: number;
  retailDefaultDiscValue: number;
  retailDefaultDiscType: DiscountType;
  wholesalePrice: number;
  purchasePrice: number;
  mrp?: number;
  /** True if user manually edited rate or discount on this row */
  customRateOverride: boolean;
  customDiscountOverride: boolean;
  unitPrice: number;
  discountValue: number;
  discountType: DiscountType;
  isReturnLine?: boolean;
}

export interface PosBillTab {
  tabId: string;
  label: string;
  editingSaleId?: string;
  editingInvoiceNo?: string;
  isExchange?: boolean;
  exchangeOfSaleId?: string;
  exchangeOfInvoiceNo?: string;
  saleDate: string;
  partyId?: string;
  customerQuery: string;
  customerName: string;
  customerMobile: string;
  pricingMode: PricingMode;
  lines: PosCartLine[];
  selectedLineUid: string | null;
  billDiscountValue: number;
  billDiscountType: DiscountType;
  additionalCharges: number;
  paymentMode: PaymentMode;
  amountReceived: number;
  paymentSplit: PaymentSplitEntry[];
  remarks: string;
}

export interface AppDataSnapshot {
  settings: ShopSettings;
  cashAccounts: CashAccount[];
  items: Item[];
  parties: Party[];
  sales: Sale[];
  purchases: Purchase[];
  payments: PaymentRecord[];
  tagQueue: TagQueueEntry[];
}

export type DevicePlatform = 'PC' | 'MOBILE' | 'TABLET';

export type SyncChannelStatus =
  | 'LOCAL'
  | 'CONNECTING'
  | 'LIVE'
  | 'POLLING'
  | 'OFFLINE'
  | 'ERROR';

export interface SyncDeviceRecord {
  deviceId: string;
  deviceName: string;
  platform: DevicePlatform;
  appMode: 'ELECTRON' | 'PWA' | 'WEB';
  lastSeenAt: string;
  lastSyncAt: string;
  isCurrentDevice?: boolean;
}

export type OfflineMutationType =
  | 'CREATE_SALE'
  | 'UPDATE_SALE'
  | 'DELETE_SALE'
  | 'UPSERT_ITEM'
  | 'DELETE_ITEM'
  | 'UPSERT_PARTY'
  | 'CREATE_PURCHASE'
  | 'RECORD_PAYMENT'
  | 'SAVE_SETTINGS';

export interface OfflineMutationEntry {
  id: string;
  type: OfflineMutationType;
  label: string;
  payload: unknown;
  createdAt: string;
  attempts: number;
  lastError?: string;
}

export interface MobilePairingPayload {
  v: 1;
  url: string;
  anonKey: string;
  shopName: string;
  pinHash?: string;
}

export interface CloudSyncState {
  mode: 'SUPABASE' | 'LOCAL';
  channelStatus: SyncChannelStatus;
  isOnline: boolean;
  lastSyncedAt: string | null;
  pendingQueueCount: number;
  isSyncing: boolean;
  lastError: string | null;
  migration002Ready: boolean;
  devices: SyncDeviceRecord[];
}

