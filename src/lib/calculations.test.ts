import { describe, expect, it } from 'vitest';
import {
  applyPricingModeToLines,
  buildDashboardSalesSeries,
  computeBillSummary,
  computeLineTotals,
  computeStockAdjustment,
  computeStockValuation,
  getDashboardPeriodOptions,
  resolvePriceForMode,
  roundToNearest10,
  shouldTriggerWholesaleForParty,
} from './calculations';
import type { PosBillTab, PosCartLine } from '../types';

describe('POS Pricing & Garment Wholesale Calculations', () => {
  it('resolves retail price with default percentage discount vs wholesale net price', () => {
    const nighty = {
      retailPrice: 700,
      defaultDiscountValue: 50,
      defaultDiscountType: 'PERCENT' as const,
      wholesalePrice: 280,
    };

    const retail = resolvePriceForMode(nighty, 'RETAIL');
    expect(retail.unitPrice).toBe(700);
    expect(retail.discountValue).toBe(50);
    expect(retail.discountType).toBe('PERCENT');

    const retailTotals = computeLineTotals({ qty: 2, ...retail });
    expect(retailTotals.gross).toBe(1400);
    expect(retailTotals.discountAmount).toBe(700);
    expect(retailTotals.lineTotal).toBe(700);

    const wholesale = resolvePriceForMode(nighty, 'WHOLESALE');
    expect(wholesale.unitPrice).toBe(280);
    expect(wholesale.discountValue).toBe(0);

    const wholesaleTotals = computeLineTotals({ qty: 10, ...wholesale });
    expect(wholesaleTotals.lineTotal).toBe(2800);
  });

  it('switches cart line pricing automatically when wholesale party mobile is matched', () => {
    const mode = shouldTriggerWholesaleForParty({ partyType: 'WHOLESALE' });
    expect(mode).toBe('WHOLESALE');

    const lines: PosCartLine[] = [
      {
        uid: '1',
        barcode: 'ALP260',
        itemName: 'ALPHINE NIGHTY',
        sizeRange: 'M-XXL',
        qty: 6,
        unit: 'PCS',
        retailPrice: 700,
        retailDefaultDiscValue: 50,
        retailDefaultDiscType: 'PERCENT',
        wholesalePrice: 280,
        purchasePrice: 210,
        customRateOverride: false,
        customDiscountOverride: false,
        unitPrice: 700,
        discountValue: 50,
        discountType: 'PERCENT',
      },
    ];

    const updated = applyPricingModeToLines(lines, mode);
    expect(updated[0].unitPrice).toBe(280);
    expect(updated[0].discountValue).toBe(0);
  });

  it('computes bill totals, additional charges, bill discount, and change to return', () => {
    const bill: PosBillTab = {
      tabId: 'tab-1',
      label: '#9971',
      saleDate: '2026-12-01T19:45',
      customerQuery: '',
      customerName: 'Walk-in Customer',
      customerMobile: '',
      pricingMode: 'RETAIL',
      lines: [
        {
          uid: '1',
          barcode: 'ALP260',
          itemName: 'ALPHINE NIGHTY',
          sizeRange: 'M-XXL',
          qty: 2,
          unit: 'PCS',
          retailPrice: 700,
          retailDefaultDiscValue: 50,
          retailDefaultDiscType: 'PERCENT',
          wholesalePrice: 280,
          purchasePrice: 210,
          customRateOverride: false,
          customDiscountOverride: false,
          unitPrice: 700,
          discountValue: 50,
          discountType: 'PERCENT',
        },
      ],
      selectedLineUid: null,
      billDiscountValue: 50,
      billDiscountType: 'FLAT',
      additionalCharges: 20,
      paymentMode: 'CASH',
      amountReceived: 1000,
      paymentSplit: [],
      remarks: '',
    };

    const summary = computeBillSummary(bill);
    expect(summary.subtotal).toBe(1400);
    expect(summary.itemDiscountTotal).toBe(700);
    expect(summary.billDiscountAmount).toBe(50);
    expect(summary.additionalCharges).toBe(20);
    expect(summary.netTotal).toBe(670);
    expect(summary.roundOff).toBe(0);
    expect(summary.changeToReturn).toBe(330);
    expect(summary.balanceDue).toBe(0);
  });

  it('rounds POS bill totals to the nearest 10s cleanly', () => {
    expect(roundToNearest10(674)).toBe(670);
    expect(roundToNearest10(675)).toBe(680);
    expect(roundToNearest10(676)).toBe(680);
    expect(roundToNearest10(0)).toBe(0);

    const makeTab = (unitPrice: number, received: number): PosBillTab => ({
      tabId: 'tab-r10',
      label: '#9972',
      saleDate: '2026-12-09T13:45',
      customerQuery: '',
      customerName: 'Walk-in Customer',
      customerMobile: '',
      pricingMode: 'RETAIL',
      lines: [
        {
          uid: '1',
          barcode: 'KUR674',
          itemName: 'COTTON KURTI',
          sizeRange: 'M-XXL',
          qty: 1,
          unit: 'PCS',
          retailPrice: unitPrice,
          retailDefaultDiscValue: 0,
          retailDefaultDiscType: 'FLAT',
          wholesalePrice: 0,
          purchasePrice: 200,
          customRateOverride: false,
          customDiscountOverride: false,
          unitPrice,
          discountValue: 0,
          discountType: 'FLAT',
        },
      ],
      selectedLineUid: null,
      billDiscountValue: 0,
      billDiscountType: 'FLAT',
      additionalCharges: 0,
      paymentMode: 'CASH',
      amountReceived: received,
      paymentSplit: [],
      remarks: '',
    });

    const down = computeBillSummary(makeTab(674, 700));
    expect(down.netTotal).toBe(670);
    expect(down.roundOff).toBe(-4);
    expect(down.changeToReturn).toBe(30);

    const up = computeBillSummary(makeTab(675, 680));
    expect(up.netTotal).toBe(680);
    expect(up.roundOff).toBe(5);
    expect(up.balanceDue).toBe(0);
  });

  it('computes active stock valuation at purchase price', () => {
    const val = computeStockValuation([
      { currentStock: 10, purchasePrice: 200, isActive: true },
      { currentStock: 5, purchasePrice: 100, isActive: false },
    ]);
    expect(val).toBe(2000);
  });

  it('groups Dashboard sales by This Month, Last Month, and Diwali-to-Diwali financial years', () => {
    const dec2026Now = new Date(2026, 11, 6, 12, 0, 0);
    const options = getDashboardPeriodOptions(dec2026Now);
    expect(options.map((o) => o.label)).toEqual([
      'This Month',
      'Last Month',
      '2026 DIWALI',
      '2025 DIWALI',
      '2024 DIWALI',
    ]);

    const sampleSales = [
      { docType: 'SALE' as const, saleDate: new Date(2025, 9, 19, 14, 0, 0).toISOString(), netTotal: 1000 },
      { docType: 'SALE' as const, saleDate: new Date(2025, 9, 20, 14, 0, 0).toISOString(), netTotal: 2500 },
      { docType: 'SALE' as const, saleDate: new Date(2026, 10, 7, 18, 0, 0).toISOString(), netTotal: 4000 },
      { docType: 'SALE' as const, saleDate: new Date(2026, 10, 8, 18, 0, 0).toISOString(), netTotal: 7000 },
      { docType: 'SALE' as const, saleDate: new Date(2026, 11, 5, 11, 0, 0).toISOString(), netTotal: 3200 },
    ];

    expect(buildDashboardSalesSeries(sampleSales, 'DIWALI_2024', dec2026Now).periodTotal).toBe(1000);
    expect(buildDashboardSalesSeries(sampleSales, 'DIWALI_2025', dec2026Now).periodTotal).toBe(6500);
    expect(buildDashboardSalesSeries(sampleSales, 'DIWALI_2026', dec2026Now).periodTotal).toBe(10200);
    expect(buildDashboardSalesSeries(sampleSales, 'LAST_MONTH', dec2026Now).periodTotal).toBe(11000);
    expect(buildDashboardSalesSeries(sampleSales, 'THIS_MONTH', dec2026Now).periodTotal).toBe(3200);
  });

  it('adds and reduces item stock directly without creating bills', () => {
    expect(computeStockAdjustment(24, 'ADD', 6)).toBe(30);
    expect(computeStockAdjustment(10, 'REDUCE', 12)).toBe(-2);
    expect(computeStockAdjustment(5.25, 'ADD', 1.5)).toBe(6.75);
  });
});
