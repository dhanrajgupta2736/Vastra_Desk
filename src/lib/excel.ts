import * as XLSX from 'xlsx';
import type { Item, Purchase, Sale } from '../types';
import { extractSheetTable, parseVyaparItemRows } from './vyaparImport';

/**
 * Parses an exported Vyapar Item Excel (.xlsx / .csv) into VastraDesk-POS items,
 * automatically skipping Vyapar report banner rows above the column header.
 */
export async function parseVyaparItemExcel(
  file: File
): Promise<Array<Omit<Item, 'id' | 'createdAt' | 'updatedAt'>>> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array' });
  const sheetName = wb.SheetNames[0];
  const sheet = wb.Sheets[sheetName];
  const { rows } = extractSheetTable(sheet);
  return parseVyaparItemRows(rows, file.name);
}

export function exportItemsToExcel(items: Item[], filename = 'KST_Items.xlsx'): void {
  const rows = items.map((i) => ({
    'Item Code / Barcode': i.barcode,
    'Item Name': i.name,
    Category: i.category,
    'Size Range': i.sizeRange,
    Unit: i.unit,
    'Retail Price': i.retailPrice,
    'Default Disc': i.defaultDiscountValue,
    'Disc Type': i.defaultDiscountType,
    'Wholesale Price': i.wholesalePrice,
    'Purchase Price': i.purchasePrice,
    MRP: i.mrp,
    'Current Stock': i.currentStock,
    'Stock Value': Math.round(i.currentStock * i.purchasePrice * 100) / 100,
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Items');
  XLSX.writeFile(wb, filename);
}

export function exportSalesToExcel(sales: Sale[], filename = 'KST_Sales_Report.xlsx'): void {
  const rows = sales.map((s) => ({
    Date: new Date(s.saleDate).toLocaleString('en-IN'),
    'Invoice No': s.invoiceNo,
    'Party Name': s.customerName,
    Mobile: s.customerMobile,
    'Pricing Mode': s.pricingMode,
    'Payment Mode': s.paymentMode,
    Subtotal: s.subtotal,
    'Item Discount': s.itemDiscountTotal,
    'Bill Discount': s.billDiscountAmount,
    'Extra Charges': s.additionalCharges,
    'Net Total': s.netTotal,
    Received: s.amountReceived,
    'Balance Due': s.balanceDue,
    Status: s.balanceDue <= 0 ? 'Paid' : s.amountReceived > 0 ? 'Partial' : 'Unpaid',
    Remarks: s.remarks,
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sales');
  XLSX.writeFile(wb, filename);
}

export function exportPurchasesToExcel(purchases: Purchase[], filename = 'KST_Purchases.xlsx'): void {
  const rows = purchases.map((p) => ({
    Date: new Date(p.purchaseDate).toLocaleDateString('en-IN'),
    'Purchase No': p.purchaseNo,
    'Supplier Bill No': p.supplierBillNo,
    Supplier: p.supplierName,
    'Payment Mode': p.paymentMode,
    'Total Amount': p.totalAmount,
    'Amount Paid': p.amountPaid,
    'Balance Due': p.balanceDue,
    Notes: p.notes,
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Purchases');
  XLSX.writeFile(wb, filename);
}
