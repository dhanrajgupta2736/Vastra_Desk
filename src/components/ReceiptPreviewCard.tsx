import React from 'react';
import type { Sale, ShopSettings } from '../types';
import { KST_LOGO_DATA_URI } from '../lib/kstLogo';
import {
  buildReceiptSummaryRows,
  formatPaymentModeLabel,
  formatReceiptDateParts,
  formatReceiptNumber,
  getReceiptCustomerDisplay,
  getReceiptFontSizePx,
  getReceiptWidthMm,
  getResolvedReceiptConfig,
  type ReceiptRenderContext,
} from '../lib/printLayouts';

interface ReceiptPreviewCardProps {
  sale: Sale;
  settings: ShopSettings;
  context?: ReceiptRenderContext;
}

export const ReceiptPreviewCard: React.FC<ReceiptPreviewCardProps> = ({
  sale,
  settings,
  context,
}) => {
  const cfg = getResolvedReceiptConfig(settings);
  const { pageWidthMm } = getReceiptWidthMm(cfg);
  const baseFontPx = getReceiptFontSizePx(cfg);
  const { dateText, timeText } = formatReceiptDateParts(sale.saleDate);
  const isExchangeBill = Boolean(
    sale.isExchange ||
      sale.exchangeOfInvoiceNo ||
      sale.items.some((l) => l.isReturnLine || l.qty < 0)
  );
  const totalQty = sale.items.reduce((acc, l) => acc + l.qty, 0);
  const newQty = sale.items
    .filter((l) => !(l.isReturnLine || l.qty < 0))
    .reduce((acc, l) => acc + l.qty, 0);
  const returnedQty = sale.items
    .filter((l) => l.isReturnLine || l.qty < 0)
    .reduce((acc, l) => acc + Math.abs(l.qty), 0);
  const totalQtyLabel = isExchangeBill
    ? `+${formatReceiptNumber(newQty)}/-${formatReceiptNumber(returnedQty)}`
    : formatReceiptNumber(totalQty);
  const itemsGrossTotal = sale.items.reduce((acc, l) => acc + l.lineTotal, 0);
  const displayItemsTotal = isExchangeBill ? Math.max(0, itemsGrossTotal) : itemsGrossTotal;
  const displayRemarks = (sale.remarks || '')
    .replace(/\[EXCHANGE of Bill #[^\]]+\]\s*·?\s*/i, '')
    .trim();
  const summaryRows = buildReceiptSummaryRows(sale, cfg, context);
  const customerDisplay = getReceiptCustomerDisplay(sale);
  const paymentModeText = formatPaymentModeLabel(sale);

  // Scale paper card width proportionally to thermal page width (58mm -> ~265px, 78mm -> ~345px, 88mm -> ~380px)
  const previewMaxWidthPx = Math.max(255, Math.min(390, Math.round(pageWidthMm * 4.45)));

  return (
    <div
      data-testid="thermal-receipt-preview"
      className="bg-white border border-slate-200 shadow-md mx-auto text-[#111111] tabular-nums"
      style={{
        width: '100%',
        maxWidth: `${previewMaxWidthPx}px`,
        padding: '22px 18px 24px',
        fontFamily: "'Segoe UI', Arial, Helvetica, sans-serif",
        fontSize: `${baseFontPx}px`,
        lineHeight: 1.4,
      }}
    >
      {/* Centered Brand Logo & Shop Contact Info */}
      <div className="text-center">
        {cfg.showLogo ? (
          <img
            src={KST_LOGO_DATA_URI}
            alt={settings.shopName}
            className="mx-auto mb-1"
            style={{ width: '70px', maxWidth: '40%', height: 'auto', filter: 'contrast(1.12)' }}
          />
        ) : (
          <div
            className="font-extrabold tracking-tight text-slate-950 mb-1"
            style={{ fontSize: `${baseFontPx + 5}px` }}
          >
            {settings.shopName}
          </div>
        )}
        <div
          className="text-neutral-900 space-y-0.5"
          style={{ fontSize: `${Math.max(8.5, baseFontPx - 0.6)}px` }}
        >
          {settings.shopAddress && <div>{settings.shopAddress}</div>}
          {cfg.shopState && <div>State: {cfg.shopState}</div>}
          {settings.shopPhone && <div>Ph.No.: {settings.shopPhone}</div>}
          {cfg.shopEmail && <div>Email: {cfg.shopEmail}</div>}
        </div>
      </div>

      {/* Dashed Divider */}
      <div className="border-t border-dashed border-neutral-800 my-2.5" />

      {/* Document Title */}
      <div
        className="text-center font-bold text-neutral-950 mb-1.5"
        style={{ fontSize: `${baseFontPx + 1.2}px` }}
      >
        {cfg.receiptTitle || 'Tax Invoice'}
      </div>
      {sale.pricingMode === 'WHOLESALE' && (
        <div className="text-center mb-1.5">
          <span className="inline-block border border-neutral-900 px-1.5 py-0.5 text-[9px] font-bold tracking-wide">
            WHOLESALE BILL
          </span>
        </div>
      )}
      {(sale.isExchange || sale.exchangeOfInvoiceNo) && (
        <div className="text-center mb-1.5">
          <span className="inline-block border border-neutral-900 px-1.5 py-0.5 text-[9px] font-bold tracking-wide">
            EXCHANGE BILL{sale.exchangeOfInvoiceNo ? ` · REF #${sale.exchangeOfInvoiceNo}` : ''}
          </span>
        </div>
      )}

      {/* Two-Column Party & Invoice Meta */}
      <div
        className="flex justify-between items-start gap-2 mb-2"
        style={{ fontSize: `${Math.max(8.5, baseFontPx - 0.5)}px` }}
      >
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="font-bold text-neutral-950 break-words">{customerDisplay.primaryLabel}</div>
          {customerDisplay.phoneLine && <div>Ph. No.: {customerDisplay.phoneLine}</div>}
          {context?.customerAddress && (
            <>
              <div className="font-bold text-neutral-950 pt-0.5">Bill To:</div>
              <div className="break-words">{context.customerAddress}</div>
            </>
          )}
        </div>
        <div className="text-right shrink-0 space-y-0.5 whitespace-nowrap">
          <div>Date: {dateText}</div>
          <div>Time: {timeText}</div>
          <div>Invoice No.: {sale.invoiceNo}</div>
        </div>
      </div>

      {/* 5-Column Items Table */}
      <table className="w-full border-collapse">
        <thead>
          <tr
            className="border-t border-b border-dashed border-neutral-800 font-bold text-neutral-950"
            style={{ fontSize: `${Math.max(8.5, baseFontPx - 0.2)}px` }}
          >
            <th className="py-1.5 pr-1 text-left w-[8%]">#</th>
            <th className="py-1.5 px-1 text-left w-[44%]">Name</th>
            <th className="py-1.5 px-1 text-center w-[14%]">Qty</th>
            <th className="py-1.5 px-1 text-right w-[15%]">Price</th>
            <th className="py-1.5 pl-1 text-right w-[19%]">Amount</th>
          </tr>
        </thead>
        <tbody style={{ fontSize: `${Math.max(8.3, baseFontPx - 0.5)}px` }}>
          {sale.items.map((line, idx) => {
            const isRet = Boolean(line.isReturnLine || line.qty < 0);

            return (
              <tr key={`${line.barcode}-${idx}`} className="align-top">
                <td className="pt-1.5 pb-1 pr-1">{idx + 1}</td>
                <td className="pt-1.5 pb-1 px-1">
                  <div className="font-medium text-neutral-950">
                    {line.itemName}
                    {isRet ? ' (Return)' : ''}
                  </div>
                </td>
                <td className="pt-1.5 pb-1 px-1 text-center whitespace-nowrap">
                  {formatReceiptNumber(line.qty)}
                </td>
                <td className="pt-1.5 pb-1 px-1 text-right whitespace-nowrap">
                  {formatReceiptNumber(line.unitPrice)}
                </td>
                <td className="pt-1.5 pb-1 pl-1 text-right whitespace-nowrap">
                  {formatReceiptNumber(line.lineTotal)}
                </td>
              </tr>
            );
          })}

          {/* Total Quantity & Items Sum Row */}
          <tr
            className="border-t border-dashed border-neutral-800 font-bold text-neutral-950"
            style={{ fontSize: `${Math.max(8.6, baseFontPx - 0.2)}px` }}
          >
            <td colSpan={2} className="pt-1.5 pb-1">
              Total
            </td>
            <td className="pt-1.5 pb-1 px-1 text-center whitespace-nowrap">
              {totalQtyLabel}
            </td>
            <td className="pt-1.5 pb-1" />
            <td className="pt-1.5 pb-1 pl-1 text-right whitespace-nowrap">
              {formatReceiptNumber(displayItemsTotal)}
            </td>
          </tr>
        </tbody>
      </table>

      {/* Right-Indented Colon-Aligned Totals Breakdown */}
      <table
        className="w-full border-collapse mt-0.5"
        style={{ fontSize: `${Math.max(8.3, baseFontPx - 0.5)}px` }}
      >
        <tbody>
          {summaryRows.map((row) => (
            <tr
              key={row.label}
              className={row.bold ? 'font-bold text-neutral-950' : 'text-neutral-900'}
            >
              <td className="w-[14%]" />
              <td className="w-[44%] py-[1px] text-left">{row.label}</td>
              <td className="w-[6%] py-[1px] text-center">:</td>
              <td className="w-[36%] py-[1px] text-right whitespace-nowrap">{row.value}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div
        className="border-t border-dashed border-neutral-800 mt-2 pt-1.5 text-center font-bold text-neutral-950"
        style={{ fontSize: `${Math.max(8.4, baseFontPx - 0.3)}px` }}
      >
        Payment Mode: {paymentModeText}
      </div>

      {displayRemarks && (
        <div
          className="border-t border-dashed border-neutral-400 mt-2 pt-1.5 text-neutral-800"
          style={{ fontSize: `${Math.max(8, baseFontPx - 1)}px` }}
        >
          <span className="font-bold">Note:</span> {displayRemarks}
        </div>
      )}

      {settings.receiptFooter && (
        <div
          className="text-center text-neutral-800 mt-2.5"
          style={{ fontSize: `${Math.max(8, baseFontPx - 1)}px` }}
        >
          {settings.receiptFooter}
        </div>
      )}
    </div>
  );
};
