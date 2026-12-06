import { describe, expect, it } from 'vitest';
import {
  buildExchangeSaleInput,
  buildReturnableLines,
  computeExchangeSummary,
  getExchangeRefInvoiceNo,
  isSaleAnExchange,
  isWithinExchangeWindow,
} from './exchange';
import type { Sale } from '../types';

function makeOriginalSale(overrides?: Partial<Sale>): Sale {
  return {
    id: 'sale-1',
    docType: 'SALE',
    invoiceNo: '9971',
    saleDate: '2026-12-01T10:00:00.000Z',
    customerName: 'Kavita Sharma',
    customerMobile: '9822222222',
    pricingMode: 'RETAIL',
    subtotal: 350,
    itemDiscountTotal: 0,
    billDiscountValue: 0,
    billDiscountType: 'FLAT',
    billDiscountAmount: 0,
    additionalCharges: 0,
    netTotal: 350,
    amountReceived: 350,
    balanceDue: 0,
    paymentMode: 'CASH',
    paymentSplit: [],
    remarks: '',
    items: [
      {
        itemId: 'item-kurti',
        barcode: 'KUR350',
        itemName: 'COTTON KURTI',
        sizeRange: 'M-XXL',
        qty: 1,
        unit: 'PCS',
        unitPrice: 350,
        mrp: 350,
        discountValue: 0,
        discountType: 'FLAT',
        discountAmount: 0,
        lineTotal: 350,
        purchasePriceSnapshot: 200,
      },
    ],
    ...overrides,
  };
}

describe('Garment Exchange Logic', () => {
  it('computes upgrade exchange (₹350 kurti -> ₹650 kurti set = ₹300 payable & ±1 stock lines)', () => {
    const original = makeOriginalSale();
    const returnables = buildReturnableLines(original, [original]);
    expect(returnables).toHaveLength(1);
    expect(returnables[0].maxReturnableQty).toBe(1);
    expect(returnables[0].effectiveUnitRefund).toBe(350);

    returnables[0].returnQty = 1;

    const summary = computeExchangeSummary({
      returnSelections: returnables,
      newLines: [
        {
          uid: 'n1',
          itemId: 'item-set',
          barcode: 'SET650',
          itemName: 'KURTI SET',
          sizeRange: 'M-XXL',
          qty: 1,
          unit: 'PCS',
          unitPrice: 650,
          mrp: 650,
          discountValue: 0,
          discountType: 'FLAT',
          purchasePrice: 400,
        },
      ],
      paymentMode: 'CASH',
      amountReceived: 300,
    });

    expect(summary.returnedCredit).toBe(350);
    expect(summary.newItemsNet).toBe(650);
    expect(summary.netPayable).toBe(300);
    expect(summary.nonRefundableExcess).toBe(0);
    expect(summary.balanceDue).toBe(0);

    // Replacement line has +1 qty (subtracts stock), returned line has -1 qty (adds stock back)
    const newLine = summary.computedLines.find((l) => l.barcode === 'SET650');
    const retLine = summary.computedLines.find((l) => l.barcode === 'KUR350');
    expect(newLine?.qty).toBe(1);
    expect(newLine?.lineTotal).toBe(650);
    expect(retLine?.qty).toBe(-1);
    expect(retLine?.lineTotal).toBe(-350);
    expect(retLine?.isReturnLine).toBe(true);

    const saleInput = buildExchangeSaleInput({
      originalSale: original,
      pricingMode: 'RETAIL',
      summary,
      paymentMode: 'CASH',
      remarks: 'Size upgrade',
    });
    expect(saleInput.netTotal).toBe(300);
    expect(saleInput.isExchange).toBe(true);
    expect(saleInput.exchangeOfInvoiceNo).toBe('9971');
    expect(saleInput.remarks).toContain('[EXCHANGE of Bill #9971]');
  });

  it('allows lower-priced exchange under # NO REFUND # with ₹0 payable and non-refundable notice', () => {
    const original = makeOriginalSale({
      subtotal: 650,
      netTotal: 650,
      amountReceived: 650,
      items: [
        {
          itemId: 'item-set',
          barcode: 'SET650',
          itemName: 'KURTI SET',
          sizeRange: 'LXL',
          qty: 1,
          unit: 'PCS',
          unitPrice: 650,
          mrp: 650,
          discountValue: 0,
          discountType: 'FLAT',
          discountAmount: 0,
          lineTotal: 650,
          purchasePriceSnapshot: 400,
        },
      ],
    });

    const returnables = buildReturnableLines(original, [original]);
    returnables[0].returnQty = 1;

    const summary = computeExchangeSummary({
      returnSelections: returnables,
      newLines: [
        {
          uid: 'n1',
          itemId: 'item-kurti',
          barcode: 'KUR350',
          itemName: 'COTTON KURTI',
          sizeRange: 'M-XXL',
          qty: 1,
          unit: 'PCS',
          unitPrice: 350,
          mrp: 350,
          discountValue: 0,
          discountType: 'FLAT',
          purchasePrice: 200,
        },
      ],
      paymentMode: 'CASH',
      amountReceived: 0,
    });

    expect(summary.returnedCredit).toBe(650);
    expect(summary.newItemsNet).toBe(350);
    expect(summary.netPayable).toBe(0);
    expect(summary.nonRefundableExcess).toBe(300);
    expect(summary.amountReceived).toBe(0);
    expect(summary.balanceDue).toBe(0);

    const saleInput = buildExchangeSaleInput({
      originalSale: original,
      pricingMode: 'RETAIL',
      summary,
      paymentMode: 'CASH',
      remarks: '',
    });
    expect(saleInput.netTotal).toBe(0);
    expect(saleInput.remarks).toContain('No Refund Policy');
  });

  it('prevents double exchange of already-returned garment pieces', () => {
    const original = makeOriginalSale({
      items: [
        {
          itemId: 'item-kurti',
          barcode: 'KUR350',
          itemName: 'COTTON KURTI',
          sizeRange: 'M-XXL',
          qty: 2,
          unit: 'PCS',
          unitPrice: 350,
          discountValue: 0,
          discountType: 'FLAT',
          discountAmount: 0,
          lineTotal: 700,
          purchasePriceSnapshot: 200,
        },
      ],
      subtotal: 700,
      netTotal: 700,
      amountReceived: 700,
    });

    const firstExchange: Sale = {
      ...makeOriginalSale(),
      id: 'sale-2',
      invoiceNo: '9972',
      isExchange: true,
      exchangeOfSaleId: 'sale-1',
      exchangeOfInvoiceNo: '9971',
      remarks: '[EXCHANGE of Bill #9971]',
      items: [
        {
          itemId: 'item-kurti',
          barcode: 'KUR350',
          itemName: 'COTTON KURTI',
          sizeRange: 'M-XXL',
          qty: -1,
          unit: 'PCS',
          unitPrice: 350,
          discountValue: 0,
          discountType: 'FLAT',
          discountAmount: 0,
          lineTotal: -350,
          purchasePriceSnapshot: 200,
          isReturnLine: true,
        },
      ],
    };

    const afterOne = buildReturnableLines(original, [original, firstExchange]);
    expect(afterOne[0].maxReturnableQty).toBe(1);

    const secondExchange: Sale = { ...firstExchange, id: 'sale-3', invoiceNo: '9973' };
    const afterTwo = buildReturnableLines(original, [original, firstExchange, secondExchange]);
    expect(afterTwo[0].maxReturnableQty).toBe(0);
  });

  it('detects 48-hour exchange window and parses remark-based exchange links', () => {
    const now = new Date('2026-12-03T10:00:00.000Z').getTime();
    expect(isWithinExchangeWindow('2026-12-02T12:00:00.000Z', 48, now)).toBe(true);
    expect(isWithinExchangeWindow('2026-11-30T09:00:00.000Z', 48, now)).toBe(false);

    const parsedSale = makeOriginalSale({ remarks: '[EXCHANGE of Bill #9971] · Swap' });
    expect(isSaleAnExchange(parsedSale)).toBe(true);
    expect(getExchangeRefInvoiceNo(parsedSale)).toBe('9971');
  });
});
