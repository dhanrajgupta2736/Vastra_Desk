import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  buildReceiptSummaryRows,
  buildThermalReceiptHtml,
  formatPaymentModeLabel,
  getReceiptCustomerDisplay,
  getResolvedReceiptConfig,
} from './printLayouts';
import { formatBillWhatsAppMessage, sendWhatsAppSmart } from './whatsappClient';
import {
  amountToIndianWords,
  computeInvoiceHeaderLayout,
  formatInvoiceShopHeaderLines,
  formatInvoiceShopName,
} from './invoiceImage';
import type { Sale, ShopSettings } from '../types';

const settings: ShopSettings = {
  id: 1,
  shopName: 'VastraDesk Apparel',
  shopPhone: '9800000000',
  shopAddress: '12 Market Square, Textile Plaza, Demo City-01',
  receiptFooter: 'Thank you for shopping with VastraDesk Apparel!',
  nextInvoiceNo: 9972,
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
  receiptConfig: {
    pageSize: 'CUSTOM',
    customChars: 57,
    textSize: 'SMALL',
    receiptTitle: 'Tax Invoice',
    shopState: '27-Demo State',
    shopEmail: 'billing@vastradesk.example',
    showLogo: true,
    showMrp: true,
    showPlaceOfSupply: true, // even if an older saved config had true, Place of Supply must NOT render
    showCurrentBalance: true,
    waGroupInviteUrl: 'https://chat.whatsapp.com/demo-shop-group',
  },
  whatsappAutoSend: false,
  waProvider: 'QR_PACED',
  waCloudPhoneNumberId: '',
  waCloudAccessToken: '',
  waCloudTemplateName: 'vastradesk_bill_receipt',
  enableGst: false,
  enableLoyalty: false,
};

test('getReceiptCustomerDisplay prints mobile number instead of Walk-in Customer when mobile is given', () => {
  assert.deepEqual(
    getReceiptCustomerDisplay({ customerName: 'Walk-in Customer', customerMobile: '9811111111' }),
    { primaryLabel: '9811111111', phoneLine: null }
  );
  assert.deepEqual(
    getReceiptCustomerDisplay({ customerName: '9811111111', customerMobile: '9811111111' }),
    { primaryLabel: '9811111111', phoneLine: null }
  );
  assert.deepEqual(
    getReceiptCustomerDisplay({ customerName: 'Kavita Sharma', customerMobile: '9822222222' }),
    { primaryLabel: 'Kavita Sharma', phoneLine: '9822222222' }
  );
  assert.deepEqual(
    getReceiptCustomerDisplay({ customerName: 'Walk-in Customer', customerMobile: '' }),
    { primaryLabel: 'Walk-in Customer', phoneLine: null }
  );
});

test('formatPaymentModeLabel formats CASH, PHONEPE, CARD SWIPE, and SPLIT cleanly', () => {
  assert.equal(formatPaymentModeLabel({ paymentMode: 'CASH', paymentSplit: [] }), 'CASH');
  assert.equal(formatPaymentModeLabel({ paymentMode: 'PHONEPE', paymentSplit: [] }), 'PHONEPE');
  assert.equal(formatPaymentModeLabel({ paymentMode: 'UPI', paymentSplit: [] }), 'PHONEPE');
  assert.equal(formatPaymentModeLabel({ paymentMode: 'CARD', paymentSplit: [] }), 'CARD SWIPE');
  assert.equal(
    formatPaymentModeLabel({
      paymentMode: 'SPLIT',
      paymentSplit: [
        { mode: 'CASH', amount: 500 },
        { mode: 'CARD', amount: 1550 },
      ],
    }),
    'CASH 500 + CARD SWIPE 1550'
  );
});

test('thermal receipt omits Place of Supply, uses single Disc. row, prints mobile instead of Walk-in Customer, and includes Payment Mode', () => {
  const sale: Sale = {
    id: 's-9972',
    docType: 'SALE',
    invoiceNo: '9972',
    saleDate: '2026-12-02T13:13:00.000Z',
    customerName: 'Walk-in Customer',
    customerMobile: '9811111111',
    pricingMode: 'RETAIL',
    subtotal: 3699,
    itemDiscountTotal: 1549,
    billDiscountValue: 100,
    billDiscountType: 'FLAT',
    billDiscountAmount: 100,
    additionalCharges: 0,
    netTotal: 2050,
    amountReceived: 2050,
    balanceDue: 0,
    paymentMode: 'CARD',
    paymentSplit: [],
    remarks: '',
    items: [
      {
        barcode: 'KUR1',
        itemName: 'COTTON KURTI',
        sizeRange: 'L',
        qty: 1,
        unit: 'PCS',
        unitPrice: 500,
        discountValue: 50,
        discountType: 'PERCENT',
        discountAmount: 250,
        lineTotal: 250,
        purchasePriceSnapshot: 150,
      },
    ],
  };

  const cfg = getResolvedReceiptConfig(settings);
  const rows = buildReceiptSummaryRows(sale, cfg);
  const discRows = rows.filter((r) => r.label.toLowerCase().includes('disc'));
  assert.equal(discRows.length, 1);
  assert.equal(discRows[0].label, 'Disc.');
  assert.equal(discRows[0].value, '-1649');

  const html = buildThermalReceiptHtml(sale, settings, { placeOfSupply: 'Demo State' });
  assert.ok(html.includes('COTTON KURTI'));
  assert.ok(!html.includes('KUR1'));
  assert.ok(!html.includes('Size L'));
  assert.ok(!html.includes('MRP:'));
  assert.ok(html.includes('9811111111'));
  assert.ok(!html.includes('Walk-in Customer'));
  assert.ok(!html.includes('Place of Supply'));
  assert.ok(!html.includes('Total Disc.'));
  assert.ok(html.includes('Payment Mode: CARD SWIPE'));
});

test('formatBillWhatsAppMessage matches VyaparApp greeting, amount, WhatsApp group link, and regards', () => {
  const sale: Sale = {
    id: 's-wa',
    docType: 'SALE',
    invoiceNo: '9972',
    saleDate: '2026-12-02T13:13:00.000Z',
    customerName: '9811111111',
    customerMobile: '9811111111',
    pricingMode: 'RETAIL',
    subtotal: 2050,
    itemDiscountTotal: 0,
    billDiscountValue: 0,
    billDiscountType: 'FLAT',
    billDiscountAmount: 0,
    additionalCharges: 0,
    netTotal: 2050,
    amountReceived: 2050,
    balanceDue: 0,
    paymentMode: 'PHONEPE',
    paymentSplit: [],
    remarks: '',
    items: [],
  };

  const msg = formatBillWhatsAppMessage(sale, settings);
  assert.ok(msg.includes('Greetings from VastraDesk Apparel'));
  assert.ok(msg.includes('We are pleased to have you as a valuable customer.'));
  assert.ok(msg.includes('Invoice Amount: 2050'));
  assert.ok(msg.includes('Payment Mode: PHONEPE'));
  assert.ok(msg.includes('To Join Our Whatsapp Group For Special Offers and New Stock:-'));
  assert.ok(msg.includes('https://chat.whatsapp.com/demo-shop-group'));
  assert.ok(msg.includes('Thanks for doing business with us.'));
  assert.ok(msg.includes('Regards,\nVastraDesk Apparel'));
});

test('amountToIndianWords formats Indian rupees accurately', () => {
  assert.equal(amountToIndianWords(2050), 'Two Thousand Fifty Rupees only');
  assert.equal(amountToIndianWords(0), 'Zero Rupees only');
  assert.equal(amountToIndianWords(125340), 'One Lakh Twenty Five Thousand Three Hundred Forty Rupees only');
});

test('formatInvoiceShopHeaderLines formats shop title, centered header layout with leftmost logo, address, phone, and email cleanly', () => {
  const header = formatInvoiceShopHeaderLines(settings);
  assert.equal(header.title, settings.shopName);
  assert.equal(header.contactLines[0], settings.shopAddress);
  assert.ok(header.contactLines[1].includes(settings.shopPhone));
  assert.ok(header.contactLines[1].includes(settings.receiptConfig?.shopEmail || ''));
  assert.equal(formatInvoiceShopName('VASTRADESK APPAREL'), 'Vastradesk Apparel');
  assert.equal(formatInvoiceShopName('वस्त्रडेस्क अपैरल'), 'वस्त्रडेस्क अपैरल');

  const layout = computeInvoiceHeaderLayout({
    canvasWidth: 900,
    pad: 28,
    logoDrawW: 141,
    logoDrawH: 78,
    logoGapRight: 20,
    hasAddress: true,
    hasContact: true,
  });
  assert.equal(layout.textAlign, 'center');
  assert.equal(layout.textCenterX, 450);
  assert.ok(layout.maxCenteredTitleW >= 500);
  assert.ok(layout.topRowH >= 78);
});

test('sendWhatsAppSmart returns SKIPPED notOnWhatsApp when local bridge says number is unregistered, and DIRECT ok when registered', async () => {
  const originalFetch = globalThis.fetch;
  try {
    // 1. Registered check -> unregistered number
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/wa/status')) {
        return new Response(JSON.stringify({ status: 'CONNECTED', qrDataUrl: null, phoneNumber: '919800000000', name: 'Shop', lastError: null }), { status: 200 });
      }
      if (url.endsWith('/wa/send')) {
        return new Response(JSON.stringify({ ok: true, skipped: true, notOnWhatsApp: true }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const nonWaRes = await sendWhatsAppSmart('9999999999', 'Bill #1', settings);
    assert.deepEqual(nonWaRes, { method: 'SKIPPED', ok: true, notOnWhatsApp: true });

    // 2. Registered WhatsApp number -> DIRECT ok
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/wa/status')) {
        return new Response(JSON.stringify({ status: 'CONNECTED', qrDataUrl: null, phoneNumber: '919800000000', name: 'Shop', lastError: null }), { status: 200 });
      }
      if (url.endsWith('/wa/send')) {
        return new Response(JSON.stringify({ ok: true, jid: '919811111111@s.whatsapp.net' }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const waRes = await sendWhatsAppSmart('9811111111', 'Bill #2', settings);
    assert.deepEqual(waRes, { method: 'DIRECT', ok: true });

    // 3. When local bridge is disconnected and allowWaMeFallback=false, skip cleanly without opening wa.me
    globalThis.fetch = (async () => {
      throw new Error('Bridge offline');
    }) as typeof fetch;
    const autoSaveRes = await sendWhatsAppSmart('9811111111', 'Bill #3', settings, undefined, undefined, {
      allowWaMeFallback: false,
    });
    assert.deepEqual(autoSaveRes, { method: 'SKIPPED', ok: true });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
