import { describe, expect, it } from 'vitest';
import {
  buildReceiptSummaryRows,
  buildThermalReceiptHtml,
  buildTsplStickerScript,
  buildTwoUpStickerHtml,
  expandTagQueue,
  extractPurchasePriceFromBarcode,
  formatStickerMrpLine,
  formatStickerTitleLine,
  generateCostEncodedBarcode,
  getReceiptWidthMm,
  getResolvedReceiptConfig,
} from './printLayouts';
import { formatBillWhatsAppMessage } from './whatsappClient';
import type { Sale, ShopSettings, TagQueueEntry } from '../types';

const mockSettings: ShopSettings = {
  id: 1,
  shopName: 'VastraDesk Apparel',
  shopPhone: '9800000000',
  shopAddress: '12 Market Square, Textile Plaza, Demo City-01',
  receiptFooter: 'Thanks',
  nextInvoiceNo: 9971,
  nextPurchaseNo: 1001,
  printerName: 'TSC TE244',
  printMode: 'TSPL',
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
    showPlaceOfSupply: true,
    showCurrentBalance: true,
  },
  whatsappAutoSend: false,
  waProvider: 'QR_PACED',
  waCloudPhoneNumberId: '',
  waCloudAccessToken: '',
  waCloudTemplateName: 'vastradesk_bill_receipt',
  enableGst: false,
  enableLoyalty: false,
};

describe('TSC TE244 2-Up 50x38mm Garment Tag & KST Thermal Receipt Layouts', () => {
  it('expands queued tag rows by qtyToPrint', () => {
    const queue: TagQueueEntry[] = [
      {
        id: 'q1',
        barcode: 'VK3P2699',
        itemName: 'VICHITRA KALI 3 PIS',
        sizeRange: 'LXL',
        retailPrice: 2699,
        mrp: 2699,
        qtyToPrint: 3,
        source: 'ITEM',
        status: 'PENDING',
        createdAt: new Date().toISOString(),
      },
    ];
    const expanded = expandTagQueue(queue);
    expect(expanded).toHaveLength(3);
    expect(expanded.every((e) => e.barcode === 'VK3P2699')).toBe(true);
  });

  it('formats garment tag title and MRP lines accurately', () => {
    expect(
      formatStickerTitleLine({ itemName: 'Vichitra Kali 3 Pis', sizeRange: 'LXL' }, true)
    ).toBe('VICHITRA KALI 3 PIS (LXL)');
    expect(
      formatStickerTitleLine({ itemName: 'VICHITRA KALI 3 PIS (LXL)', sizeRange: 'LXL' }, true)
    ).toBe('VICHITRA KALI 3 PIS (LXL)');
    expect(formatStickerMrpLine({ mrp: 2699, retailPrice: 2499 }, true)).toBe('MRP :- ₹2699');
    expect(formatStickerMrpLine({ mrp: 0, retailPrice: 700 }, true)).toBe('MRP :- ₹700');
  });

  it('builds 2-up 50x38mm HTML garment tags with serif header, underlined MRP, barcode with code printed below, and 3 policy lines', () => {
    const tags = [
      {
        barcode: '47260819',
        itemName: 'VICHITRA KALI 3 PIS',
        sizeRange: 'LXL',
        retailPrice: 2699,
        mrp: 2699,
      },
    ];
    const html = buildTwoUpStickerHtml(tags, mockSettings);
    expect(html).toContain('VASTRADESK APPAREL');
    expect(html).toContain('VICHITRA KALI 3 PIS (LXL)');
    expect(html).toContain('MRP :- ₹2699');
    expect(html).toContain('<div class="bc-code">47260819</div>');
    expect(html).toContain('# NO REFUND #');
    expect(html).toContain('# ONLY EXCHANGE WITHIN 48 HOURS');
    expect(html).toContain('# NO BILL NO EXCHANGE');
    expect(html).toContain('data:image/svg+xml');
  });

  it('generates unique cost-encoded item barcodes with 2 random digits + purchase price + 3 random digits', () => {
    const fixed = generateCostEncodedBarcode(260, [], { prefix2: '47', suffix3: '819' });
    expect(fixed).toBe('47260819');
    expect(extractPurchasePriceFromBarcode(fixed)).toBe(260);

    const uniqueNext = generateCostEncodedBarcode(260, [fixed], { prefix2: '47', suffix3: '819' });
    expect(uniqueNext).not.toBe(fixed);
    expect(uniqueNext).toMatch(/^[1-9]\d260\d{3}$/);
    expect(extractPurchasePriceFromBarcode(uniqueNext)).toBe(260);

    const highPrice = generateCostEncodedBarcode(1450, [fixed, uniqueNext]);
    expect(highPrice).toMatch(/^[1-9]\d1450\d{3}$/);
    expect(extractPurchasePriceFromBarcode(highPrice)).toBe(1450);
  });

  it('builds valid TSPL-EZ commands with center-aligned human-readable barcode and policy lines for 2-up 50x38mm stickers', () => {
    const tags = [
      { barcode: '47260819', itemName: 'ALPHINE NIGHTY', sizeRange: 'M-XXL', retailPrice: 700, mrp: 750 },
      { barcode: '47260819', itemName: 'ALPHINE NIGHTY', sizeRange: 'M-XXL', retailPrice: 700, mrp: 750 },
      { barcode: '83480129', itemName: 'COTTON FROCK SET', sizeRange: '22-32', retailPrice: 480, mrp: 520 },
    ];
    const tspl = buildTsplStickerScript(tags, mockSettings);
    expect(tspl).toContain('SIZE 104 mm,38 mm');
    expect(tspl).toContain('SET RIBBON OFF');
    expect(tspl).toContain('BARCODE ');
    expect(tspl).toContain('"128",46,2,0,2,4,"47260819"');
    expect(tspl).toContain('"83480129"');
    expect(tspl).toContain('MRP :- Rs.750');
    expect(tspl).toContain('# NO REFUND #');
    expect(tspl).toContain('# ONLY EXCHANGE WITHIN 48 HOURS');
    expect(tspl).toContain('# NO BILL NO EXCHANGE');
    // 3 tags on 2-up roll = 2 PRINT commands (row 1 has 2 labels, row 2 has 1 label)
    expect(tspl.match(/PRINT 1,1/g)?.length).toBe(2);
  });

  it('computes thermal receipt page widths and summary rows accurately', () => {
    const cfg = getResolvedReceiptConfig(mockSettings);
    expect(getReceiptWidthMm({ ...cfg, pageSize: '2INCH' }).pageWidthMm).toBe(58);
    expect(getReceiptWidthMm({ ...cfg, pageSize: '3INCH' }).pageWidthMm).toBe(68);
    expect(getReceiptWidthMm({ ...cfg, pageSize: '4INCH' }).pageWidthMm).toBe(88);
    expect(getReceiptWidthMm({ ...cfg, pageSize: 'CUSTOM', customChars: 57 }).pageWidthMm).toBe(78);

    const sampleSale: Sale = {
      id: 's-sum',
      docType: 'SALE',
      invoiceNo: 'Inv12345',
      saleDate: '2026-12-02T00:00:00Z',
      customerName: 'Vyapar Tech Solutions',
      customerMobile: '9866666666',
      pricingMode: 'RETAIL',
      subtotal: 17500,
      itemDiscountTotal: 850,
      billDiscountValue: 0,
      billDiscountType: 'PERCENT',
      billDiscountAmount: 500,
      additionalCharges: 0,
      netTotal: 16150,
      amountReceived: 16150,
      balanceDue: 0,
      paymentMode: 'CASH',
      paymentSplit: [],
      remarks: '',
      items: [],
    };
    const rows = buildReceiptSummaryRows(sampleSale, cfg, { partyCurrentBalance: 800 });
    expect(rows.find((r) => r.label === 'Sub Total')?.value).toBe('17500');
    expect(rows.filter((r) => r.label.includes('Disc')).length).toBe(1);
    expect(rows.find((r) => r.label === 'Disc.')?.value).toBe('-1350');
    expect(rows.find((r) => r.label === 'Total')?.bold).toBe(true);
    expect(rows.find((r) => r.label === 'Current Bal.')?.value).toBe('800');
  });

  it('renders Vyapar Theme-2 KST thermal receipt HTML without UPI QR and formats WhatsApp bill text', () => {
    const sale: Sale = {
      id: 's1',
      docType: 'SALE',
      invoiceNo: '9971',
      saleDate: '2026-12-01T19:45:00Z',
      customerName: 'Shree Sai Garments',
      customerMobile: '9833333333',
      pricingMode: 'WHOLESALE',
      subtotal: 2800,
      itemDiscountTotal: 0,
      billDiscountValue: 0,
      billDiscountType: 'FLAT',
      billDiscountAmount: 0,
      additionalCharges: 0,
      netTotal: 2800,
      amountReceived: 1000,
      balanceDue: 1800,
      paymentMode: 'CASH',
      paymentSplit: [],
      remarks: '',
      items: [
        {
          barcode: 'ALP260',
          itemName: 'ALPHINE NIGHTY',
          sizeRange: 'M-XXL',
          qty: 10,
          unit: 'PCS',
          unitPrice: 280,
          mrp: 700,
          discountValue: 0,
          discountType: 'FLAT',
          discountAmount: 0,
          lineTotal: 2800,
          purchasePriceSnapshot: 210,
        },
      ],
    };

    const html = buildThermalReceiptHtml(sale, mockSettings, {
      customerAddress: '14 Plaza Road, Demo City',
      placeOfSupply: 'Maharashtra',
      partyCurrentBalance: 1800,
    });
    expect(html).toContain('Tax Invoice');
    expect(html).toContain('State: 27-Demo State');
    expect(html).toContain('Ph.No.: 9800000000');
    expect(html).toContain('Email: billing@vastradesk.example');
    expect(html).toContain('Bill To:');
    expect(html).not.toContain('Place of Supply:');
    expect(html).toContain('ALPHINE NIGHTY');
    expect(html).not.toContain('ALP260');
    expect(html).not.toContain('Size M-XXL');
    expect(html).not.toContain('MRP: 700');
    expect(html).toContain('width: 22mm;');
    expect(html).toContain('-webkit-optimize-contrast');
    expect(html).toContain('Sub Total');
    expect(html).toContain('Current Bal.');
    expect(html).toContain('Payment Mode: CASH');
    expect(html).toContain('WHOLESALE BILL');
    expect(html).not.toContain('Scan to Pay');
    expect(html).not.toContain('UPI QR');

    const waText = formatBillWhatsAppMessage(sale, mockSettings);
    expect(waText).toContain('Greetings from VastraDesk Apparel');
    expect(waText).toContain('Invoice No: #9971');
    expect(waText).toContain('Invoice Amount: 2800');
    expect(waText).toContain('https://chat.whatsapp.com/demo-shop-group');
    expect(waText).not.toContain('upi://pay');
  });
});
