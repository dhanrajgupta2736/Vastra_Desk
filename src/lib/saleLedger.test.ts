import { test } from 'vitest';
import assert from 'node:assert/strict';
import type { AppDataSnapshot, Sale } from '../types';
import {
  applySaleEffectsToSnapshot,
  deleteSaleInSnapshot,
  updateSaleInSnapshot,
  withCreatedSale,
  withDeletedSale,
  withRecordedPayment,
  withUpdatedSale,
} from './saleLedger';

function makeBaseSnapshot(): AppDataSnapshot {
  const now = '2026-12-02T10:00:00.000Z';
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
      { id: 'acct-cash', name: 'Cash Drawer', accountType: 'CASH', balance: 1000 },
      { id: 'acct-upi', name: 'PhonePe / UPI', accountType: 'UPI', balance: 500 },
      { id: 'acct-bank', name: 'Bank Account', accountType: 'BANK', balance: 2000 },
    ],
    items: [
      {
        id: 'item-1',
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
        currentStock: 20,
        minStockAlert: 5,
        taxRate: 0,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'item-2',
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
        currentStock: 10,
        minStockAlert: 3,
        taxRate: 0,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
    ],
    parties: [
      {
        id: 'party-1',
        name: 'Kavita Sharma',
        mobile: '9822222222',
        partyType: 'RETAIL',
        address: '',
        openingBalance: 0,
        currentBalance: 100,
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

test('deleteSaleInSnapshot restores stock, cash account, party balance, and reverses linked payments', () => {
  const snap = makeBaseSnapshot();
  const sale: Sale = {
    id: 'sale-1',
    docType: 'SALE',
    invoiceNo: '9971',
    saleDate: '2026-12-02T12:00:00.000Z',
    partyId: 'party-1',
    customerName: 'Kavita Sharma',
    customerMobile: '9822222222',
    pricingMode: 'RETAIL',
    subtotal: 1400,
    itemDiscountTotal: 400,
    billDiscountValue: 0,
    billDiscountType: 'FLAT',
    billDiscountAmount: 0,
    additionalCharges: 0,
    netTotal: 1000,
    amountReceived: 400,
    balanceDue: 600,
    paymentMode: 'CASH',
    paymentSplit: [],
    remarks: '',
    items: [
      {
        itemId: 'item-1',
        barcode: 'ALP260',
        itemName: 'ALPHINE NIGHTY',
        sizeRange: 'M-XXL',
        qty: 2,
        unit: 'PCS',
        unitPrice: 700,
        discountValue: 400,
        discountType: 'FLAT',
        discountAmount: 400,
        lineTotal: 1000,
        purchasePriceSnapshot: 210,
      },
    ],
  };

  applySaleEffectsToSnapshot(snap, sale);
  snap.sales.push(sale);

  assert.equal(snap.items[0].currentStock, 18);
  assert.equal(snap.cashAccounts[0].balance, 1400);
  assert.equal(snap.parties[0].currentBalance, 700);

  // Simulate collecting 250 via PHONEPE later against this sale
  snap.payments.push({
    id: 'pay-1',
    paymentType: 'PAYMENT_IN',
    paymentDate: '2026-12-02T14:00:00.000Z',
    partyId: 'party-1',
    partyName: 'Kavita Sharma',
    cashAccountId: 'acct-upi',
    saleId: 'sale-1',
    amount: 250,
    mode: 'PHONEPE',
    notes: 'Against Bill #9971',
  });
  sale.amountReceived = 650;
  sale.balanceDue = 350;
  snap.parties[0].currentBalance = 450;
  snap.cashAccounts[1].balance = 750;

  // Now delete the sale
  deleteSaleInSnapshot(snap, 'sale-1');

  assert.equal(snap.sales.length, 0);
  assert.equal(snap.payments.length, 0);
  assert.equal(snap.items[0].currentStock, 20);
  assert.equal(snap.cashAccounts[0].balance, 1000);
  assert.equal(snap.cashAccounts[1].balance, 500);
  assert.equal(snap.parties[0].currentBalance, 100);
});

test('updateSaleInSnapshot preserves invoiceNo and accurately updates stock, payment mode, and balances', () => {
  const snap = makeBaseSnapshot();
  const original: Sale = {
    id: 'sale-2',
    docType: 'SALE',
    invoiceNo: '9972',
    saleDate: '2026-12-02T12:00:00.000Z',
    partyId: undefined,
    customerName: '9811111111',
    customerMobile: '9811111111',
    pricingMode: 'RETAIL',
    subtotal: 700,
    itemDiscountTotal: 350,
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
        itemId: 'item-1',
        barcode: 'ALP260',
        itemName: 'ALPHINE NIGHTY',
        sizeRange: 'M-XXL',
        qty: 1,
        unit: 'PCS',
        unitPrice: 700,
        discountValue: 50,
        discountType: 'PERCENT',
        discountAmount: 350,
        lineTotal: 350,
        purchasePriceSnapshot: 210,
      },
    ],
  };

  applySaleEffectsToSnapshot(snap, original);
  snap.sales.push(original);
  assert.equal(snap.items[0].currentStock, 19);
  assert.equal(snap.cashAccounts[0].balance, 1350);

  // Edit bill: change qty of item-1 to 2, add item-2 (qty 1), switch payment mode CASH -> CARD (Bank account)
  const updated = updateSaleInSnapshot(snap, 'sale-2', {
    ...original,
    subtotal: 2050,
    itemDiscountTotal: 700,
    netTotal: 1350,
    amountReceived: 1350,
    balanceDue: 0,
    paymentMode: 'CARD',
    items: [
      {
        ...original.items[0],
        qty: 2,
        discountAmount: 700,
        lineTotal: 700,
      },
      {
        itemId: 'item-2',
        barcode: 'KUR3438',
        itemName: 'RAYON PRINT KURTI',
        sizeRange: '34-38',
        qty: 1,
        unit: 'PCS',
        unitPrice: 650,
        discountValue: 0,
        discountType: 'FLAT',
        discountAmount: 0,
        lineTotal: 650,
        purchasePriceSnapshot: 350,
      },
    ],
  });

  assert.equal(updated.id, 'sale-2');
  assert.equal(updated.invoiceNo, '9972');
  assert.equal(snap.sales.length, 1);
  // Item 1 stock: 20 - 2 = 18 (not double-deducted!)
  assert.equal(snap.items[0].currentStock, 18);
  // Item 2 stock: 10 - 1 = 9
  assert.equal(snap.items[1].currentStock, 9);
  // Cash reverted back to 1000, Bank credited +1350 -> 3350
  assert.equal(snap.cashAccounts[0].balance, 1000);
  assert.equal(snap.cashAccounts[2].balance, 3350);
});

test('immutable snapshot helpers (withCreatedSale, withUpdatedSale, withDeletedSale, withRecordedPayment) do not mutate previous snapshot', () => {
  const prev = makeBaseSnapshot();
  const createdSale: Sale = {
    id: 'sale-3',
    docType: 'SALE',
    invoiceNo: '9971',
    saleDate: '2026-12-06T12:00:00.000Z',
    partyId: 'party-1',
    customerName: 'Swati Gulve',
    customerMobile: '9307786907',
    pricingMode: 'RETAIL',
    subtotal: 1400,
    itemDiscountTotal: 0,
    billDiscountValue: 0,
    billDiscountType: 'FLAT',
    billDiscountAmount: 0,
    additionalCharges: 0,
    netTotal: 1400,
    amountReceived: 400,
    balanceDue: 1000,
    paymentMode: 'CASH',
    paymentSplit: [],
    remarks: '',
    items: [
      {
        itemId: 'item-1',
        barcode: 'ALP260',
        itemName: 'ALPHINE NIGHTY',
        sizeRange: 'M-XXL',
        qty: 2,
        unit: 'PCS',
        unitPrice: 700,
        discountValue: 0,
        discountType: 'FLAT',
        discountAmount: 0,
        lineTotal: 1400,
        purchasePriceSnapshot: 210,
      },
    ],
  };

  const afterCreate = withCreatedSale(prev, createdSale, true);
  assert.equal(prev.sales.length, 0);
  assert.equal(prev.items[0].currentStock, 20);
  assert.equal(prev.parties[0].currentBalance, 100);
  assert.equal(prev.settings.nextInvoiceNo, 9971);

  assert.equal(afterCreate.sales.length, 1);
  assert.equal(afterCreate.items[0].currentStock, 18);
  assert.equal(afterCreate.parties[0].currentBalance, 1100);
  assert.equal(afterCreate.cashAccounts[0].balance, 1400);
  assert.equal(afterCreate.settings.nextInvoiceNo, 9972);

  const afterPay = withRecordedPayment(afterCreate, {
    id: 'pay-imm-1',
    paymentType: 'PAYMENT_IN',
    paymentDate: '2026-12-06T12:30:00.000Z',
    partyId: 'party-1',
    partyName: 'Swati Gulve',
    cashAccountId: 'acct-upi',
    saleId: 'sale-3',
    amount: 500,
    mode: 'PHONEPE',
    notes: 'Part payment',
  });
  assert.equal(afterCreate.parties[0].currentBalance, 1100);
  assert.equal(afterPay.parties[0].currentBalance, 600);
  assert.equal(afterPay.sales[0].balanceDue, 500);
  assert.equal(afterPay.cashAccounts[1].balance, 1000);

  const editedSale: Sale = {
    ...createdSale,
    netTotal: 700,
    amountReceived: 700,
    balanceDue: 0,
    paymentMode: 'CARD',
    items: [{ ...createdSale.items[0], qty: 1, lineTotal: 700 }],
  };
  const afterUpdate = withUpdatedSale(afterPay, 'sale-3', editedSale);
  assert.equal(afterPay.items[0].currentStock, 18);
  assert.equal(afterUpdate.items[0].currentStock, 19);
  assert.equal(afterUpdate.payments.length, 0);
  assert.equal(afterUpdate.parties[0].currentBalance, 100);
  assert.equal(afterUpdate.cashAccounts[0].balance, 1000);
  assert.equal(afterUpdate.cashAccounts[1].balance, 500);
  assert.equal(afterUpdate.cashAccounts[2].balance, 2700);

  const afterDelete = withDeletedSale(afterUpdate, 'sale-3');
  assert.equal(afterUpdate.sales.length, 1);
  assert.equal(afterDelete.sales.length, 0);
  assert.equal(afterDelete.items[0].currentStock, 20);
  assert.equal(afterDelete.parties[0].currentBalance, 100);
  assert.equal(afterDelete.cashAccounts[2].balance, 2000);
});
