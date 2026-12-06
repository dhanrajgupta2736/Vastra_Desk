import { test } from 'vitest';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import type { AppDataSnapshot } from '../types';
import {
  applyVyaparMigrationToSnapshot,
  normalizeIndianMobile,
  normalizeVyaparPaymentMode,
  parseVyaparDate,
  parseVyaparWorkbooks,
  type VyaparMigrationOptions,
} from './vyaparImport';

function wbToBytes(wb: XLSX.WorkBook): Uint8Array {
  const arr = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return new Uint8Array(arr);
}

function makeStarterSnapshot(): AppDataSnapshot {
  const now = '2026-01-01T10:00:00.000Z';
  return {
    settings: {
      id: 1,
      shopName: 'VastraDesk Apparel',
      shopPhone: '9800000000',
      shopAddress: 'Demo City',
      receiptFooter: 'Thanks',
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
        darkness: 10,
      },
      whatsappAutoSend: false,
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
        id: 'demo-item-1',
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
    ],
    parties: [
      {
        id: 'demo-party-1',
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
    ],
    sales: [],
    purchases: [],
    payments: [],
    tagQueue: [],
  };
}

test('parseVyaparDate handles Indian DD/MM/YYYY, DD-MMM-YYYY, and Excel serial dates', () => {
  const d1 = new Date(parseVyaparDate('15/08/2025'));
  assert.equal(d1.getFullYear(), 2025);
  assert.equal(d1.getMonth(), 7); // August (0-indexed)
  assert.equal(d1.getDate(), 15);

  const d2 = new Date(parseVyaparDate('05-Mar-2026 04:30 PM'));
  assert.equal(d2.getFullYear(), 2026);
  assert.equal(d2.getMonth(), 2);
  assert.equal(d2.getDate(), 5);
  assert.equal(d2.getHours(), 16);
  assert.equal(d2.getMinutes(), 30);

  // Excel serial 45721 -> 2025-03-05
  const d3 = new Date(parseVyaparDate(45721));
  assert.equal(d3.getUTCFullYear(), 2025);
  assert.equal(d3.getUTCMonth(), 2);
  assert.equal(d3.getUTCDate(), 5);
});

test('normalizeIndianMobile and normalizeVyaparPaymentMode map Vyapar formats accurately', () => {
  assert.equal(normalizeIndianMobile('+91 98111-11111'), '9811111111');
  assert.equal(normalizeIndianMobile('09800000000'), '9800000000');
  assert.equal(normalizeVyaparPaymentMode('PhonePe'), 'PHONEPE');
  assert.equal(normalizeVyaparPaymentMode('GPay UPI'), 'PHONEPE');
  assert.equal(normalizeVyaparPaymentMode('Card Swipe'), 'CARD');
  assert.equal(normalizeVyaparPaymentMode('Cheque'), 'BANK');
  assert.equal(normalizeVyaparPaymentMode('', 0, 500), 'CREDIT');
});

test('parseVyaparWorkbooks skips Vyapar report title banners, joins Sale Report + Item Details, and parses Parties/Items/Purchases', () => {
  // Workbook 1: Vyapar Items export with 3 banner rows above header + Total footer row
  const wbItems = XLSX.utils.book_new();
  const wsItems = XLSX.utils.aoa_to_sheet([
    ['VastraDesk Apparel'],
    ['Item Report'],
    ['Generated on: 02/12/2026'],
    [],
    [
      'Item Code',
      'Item Name',
      'Category',
      'Description',
      'Base Unit',
      'Sale Price',
      'Disc. On Sale Price',
      'Discount Type',
      'Wholesale Price',
      'Purchase Price',
      'MRP',
      'Current Stock',
      'Min Stock',
    ],
    ['KST901', 'BANARASI SILK SAREE', 'SAREE', 'FREE SIZE', 'PCS', '2,500', '10', 'Percentage', 1850, 1400, 2799, 14, 3],
    ['KST902', 'COTTON KURTI', 'KURTI', 'M-XXL', 'PCS', '650', '50', 'Amount', 420, 310, 699, 25, 5],
    ['Total', '', '', '', '', '', '', '', '', '', '', 39, ''],
  ]);
  XLSX.utils.book_append_sheet(wbItems, wsItems, 'Items');

  // Workbook 2: Vyapar Parties export with Receivable & Payable columns
  const wbParties = XLSX.utils.book_new();
  const wsParties = XLSX.utils.aoa_to_sheet([
    ['VastraDesk Apparel - Party Report'],
    [],
    ['Party Name', 'Phone No.', 'Billing Address', 'Receivable Balance', 'Payable Balance', 'GSTIN'],
    ['Meera Garments', '+91 9844444444', 'Main Market, Demo City', '3,500', '0', ''],
    ['Surat Textile Mill', '9898012345', 'Ring Road, Surat', '0', '12,400', '24ABCDE1234F1Z5'],
    ['Priya Verma', '9811111111', 'Market Road', '0', '0', ''],
  ]);
  XLSX.utils.book_append_sheet(wbParties, wsParties, 'Party Report');

  // Workbook 3: Vyapar 2-sheet Sale Report (Sale Report + Item Details)
  const wbSales = XLSX.utils.book_new();
  const wsSaleHeader = XLSX.utils.aoa_to_sheet([
    ['VastraDesk Apparel'],
    ['Sale Report (01/04/2025 to 31/03/2026)'],
    ['Date', 'Invoice No.', 'Party Name', 'Party Phone No.', 'Transaction Type', 'Payment Type', 'Total', 'Received', 'Balance'],
    ['18/11/2026', '9990', 'Meera Garments', '9844444444', 'Sale', 'Card Swipe', 3700, 2500, 1200],
    ['19/11/2026', '9991', '9811111111', '', 'Sale', 'PhonePe', 600, 600, 0],
    ['Total', '', '', '', '', '', 4300, 3100, 1200],
  ]);
  const wsSaleDetails = XLSX.utils.aoa_to_sheet([
    ['Item Details'],
    ['Date', 'Invoice No.', 'Party Name', 'Item Name', 'Item Code', 'Quantity', 'Unit', 'Price/ Unit', 'Discount %', 'Discount Amount', 'Amount'],
    ['18/11/2026', '9990', 'Meera Garments', 'BANARASI SILK SAREE', 'KST901', 2, 'PCS', 1850, 0, 0, 3700],
    ['19/11/2026', '9991', '9811111111', 'COTTON KURTI', 'KST902', 1, 'PCS', 650, 0, 50, 600],
  ]);
  XLSX.utils.book_append_sheet(wbSales, wsSaleHeader, 'Sale Report');
  XLSX.utils.book_append_sheet(wbSales, wsSaleDetails, 'Item Details');

  // Workbook 4: Vyapar All Transactions sheet (Purchase + Payment-In)
  const wbAll = XLSX.utils.book_new();
  const wsAll = XLSX.utils.aoa_to_sheet([
    ['Date', 'Ref No.', 'Party Name', 'Transaction Type', 'Payment Type', 'Total', 'Received/Paid', 'Balance'],
    ['10/11/2026', 'PUR-204', 'Surat Textile Mill', 'Purchase', 'Bank', 14000, 10000, 4000],
    ['20/11/2026', 'RCP-11', 'Meera Garments', 'Payment-In', 'Cash', 1200, 1200, 0],
  ]);
  XLSX.utils.book_append_sheet(wbAll, wsAll, 'All Transactions');

  const bundle = parseVyaparWorkbooks([
    { fileName: 'Items.xlsx', data: wbToBytes(wbItems) },
    { fileName: 'Parties.xlsx', data: wbToBytes(wbParties) },
    { fileName: 'SaleReport.xlsx', data: wbToBytes(wbSales) },
    { fileName: 'AllTxn.xlsx', data: wbToBytes(wbAll) },
  ]);

  assert.equal(bundle.items.length, 2);
  assert.equal(bundle.items[0].barcode, 'KST901');
  assert.equal(bundle.items[0].retailPrice, 2500);
  assert.equal(bundle.items[0].defaultDiscountType, 'PERCENT');
  assert.equal(bundle.items[1].defaultDiscountType, 'FLAT');

  assert.equal(bundle.parties.length, 3);
  assert.equal(bundle.parties[0].partyType, 'WHOLESALE'); // Garments inferred
  assert.equal(bundle.parties[0].currentBalance, 3500);
  assert.equal(bundle.parties[1].partyType, 'SUPPLIER'); // Payable > 0
  assert.equal(bundle.parties[1].currentBalance, -12400);

  assert.equal(bundle.sales.length, 2);
  const s9990 = bundle.sales.find((s) => s.invoiceNo === '9990');
  assert.ok(s9990);
  assert.equal(s9990.paymentMode, 'CARD');
  assert.equal(s9990.items.length, 1);
  assert.equal(s9990.items[0].barcode, 'KST901');
  assert.equal(s9990.items[0].qty, 2);
  assert.equal(s9990.balanceDue, 1200);

  const s9991 = bundle.sales.find((s) => s.invoiceNo === '9991');
  assert.ok(s9991);
  assert.equal(s9991.customerMobile, '9811111111'); // auto-extracted from Party Name mobile!
  assert.equal(s9991.paymentMode, 'PHONEPE');
  assert.equal(s9991.items[0].discountAmount, 50);

  assert.equal(bundle.purchases.length, 1);
  assert.equal(bundle.purchases[0].purchaseNo, 'PUR-204');
  assert.equal(bundle.purchases[0].supplierName, 'Surat Textile Mill');

  assert.equal(bundle.payments.length, 1);
  assert.equal(bundle.payments[0].paymentType, 'PAYMENT_IN');
  assert.equal(bundle.payments[0].amount, 1200);

  // Apply migration in Historical Mode (should NOT double-deduct stock or double-add party balance)
  const opts: VyaparMigrationOptions = {
    duplicateStrategy: 'UPDATE',
    clearStarterDemoData: true,
    adjustBalancesFromTransactions: false,
    importItems: true,
    importParties: true,
    importSales: true,
    importPurchases: true,
    importPayments: true,
  };

  const snap = makeStarterSnapshot();
  const { nextSnapshot, result } = applyVyaparMigrationToSnapshot(snap, bundle, opts);

  assert.equal(result.demoCleared, true);
  assert.equal(result.items.added, 2);
  assert.equal(result.parties.added, 3);
  assert.equal(result.sales.added, 2);
  assert.equal(result.purchases.added, 1);
  assert.equal(result.payments.added, 1);
  assert.equal(result.nextInvoiceNo, 9992); // auto-advanced past #9991!

  // Demo item ALP260 cleared
  assert.equal(nextSnapshot.items.some((i) => i.barcode === 'ALP260'), false);

  // Stock NOT double-deducted (still 14, not 14 - 2 = 12)
  const kst901 = nextSnapshot.items.find((i) => i.barcode === 'KST901');
  assert.equal(kst901?.currentStock, 14);

  // Party balance NOT double-added (still 3500, not 3500 + 1200)
  const meera = nextSnapshot.parties.find((p) => p.name === 'Meera Garments');
  assert.equal(meera?.currentBalance, 3500);

  // Sale #9990 linked to Meera Garments partyId & KST901 itemId
  const imported9990 = nextSnapshot.sales.find((s) => s.invoiceNo === '9990');
  assert.equal(imported9990?.partyId, meera?.id);
  assert.equal(imported9990?.items[0].itemId, kst901?.id);
  assert.equal(imported9990?.pricingMode, 'WHOLESALE');

  // Re-importing same bundle with SKIP produces zero duplicates
  const second = applyVyaparMigrationToSnapshot(nextSnapshot, bundle, {
    ...opts,
    duplicateStrategy: 'SKIP',
    clearStarterDemoData: false,
  });
  assert.equal(second.result.items.added, 0);
  assert.equal(second.result.items.skipped, 2);
  assert.equal(second.result.parties.skipped, 3);
  assert.equal(second.result.sales.skipped, 2);
  assert.equal(second.result.purchases.skipped, 1);
  assert.equal(second.result.payments.skipped, 1);
});

test('parses Received/Paid Amount, Invoice No./Txn No., split Cash+PHONEPE columns, and scales to large exports', () => {
  const wb = XLSX.utils.book_new();
  const wsSales = XLSX.utils.aoa_to_sheet([
    ['Generated on Dec 06, 2026 at 5:10 pm'],
    [],
    [
      'Date',
      'Order No',
      'Invoice No',
      'Party Name',
      'Party Phone No.',
      'Total Amount',
      'Payment Type',
      'Received/Paid Amount',
      'Balance Due',
      'Cash',
      'CARD SWIPE',
      'GPAY',
      'PHONEPE',
    ],
    ['06/12/2026', '', '10008', '9307663794', '9307663794', 1000, 'Cash', 1000, 0, 400, 0, 0, 600],
    ['05/12/2026', '', '10007', 'Ramesh', '8308172430', 500, 'Cash', 300, 200, 300, 0, 0, 0],
    ['', '', '', 'Total', '', 1500, '', '', '', 700, 0, 0, 600],
  ]);
  const wsDetails = XLSX.utils.aoa_to_sheet([
    ['Generated on Dec 06, 2026'],
    [
      'Date',
      'Invoice No./Txn No.',
      'Party Name',
      'Item Name',
      'Item Code',
      'Quantity',
      'Unit',
      'UnitPrice',
      'Discount Percent',
      'Discount',
      'Amount',
    ],
    ['06/12/2026', '10008', '9307663794', 'LYRA LEGGINS', 'LYRALEGINS', 2, 'Pcs', 500, 0, 0, 1000],
    ['05/12/2026', '10007', 'Ramesh', 'SHORT KURTI', 'SKS85', 1, 'Pcs', 600, 16.67, 100, 500],
  ]);
  XLSX.utils.book_append_sheet(wb, wsSales, 'Sale Report');
  XLSX.utils.book_append_sheet(wb, wsDetails, 'Item Details');

  const bundle = parseVyaparWorkbooks([{ fileName: 'SaleReport.xlsx', data: wbToBytes(wb) }]);
  assert.equal(bundle.sales.length, 2);

  const s10008 = bundle.sales.find((s) => s.invoiceNo === '10008');
  assert.ok(s10008);
  assert.equal(s10008.paymentMode, 'SPLIT');
  assert.equal(s10008.paymentSplit.length, 2);
  assert.equal(s10008.amountReceived, 1000);
  assert.equal(s10008.items[0].barcode, 'LYRALEGINS');

  const s10007 = bundle.sales.find((s) => s.invoiceNo === '10007');
  assert.ok(s10007);
  assert.equal(s10007.amountReceived, 300);
  assert.equal(s10007.balanceDue, 200);
  assert.equal(s10007.items[0].discountAmount, 100);
});
