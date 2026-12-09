import type { Sale, ShopSettings } from '../types';
import { KST_LOGO_DATA_URI, KST_LOGO_EMBLEM_CROP } from './kstLogo';
import {
  formatPaymentModeLabel,
  formatReceiptDateParts,
  formatReceiptNumber,
  getReceiptCustomerDisplay,
  getResolvedReceiptConfig,
  type ReceiptRenderContext,
} from './printLayouts';

let cachedLogoImage: HTMLImageElement | null = null;
let logoLoadPromise: Promise<HTMLImageElement | null> | null = null;
let assetsWarmupPromise: Promise<void> | null = null;

function loadLogoImageAsync(): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') return Promise.resolve(null);
  if (cachedLogoImage && cachedLogoImage.complete && cachedLogoImage.naturalWidth > 0) {
    return Promise.resolve(cachedLogoImage);
  }
  if (!logoLoadPromise) {
    logoLoadPromise = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        cachedLogoImage = img;
        resolve(img);
      };
      img.onerror = () => resolve(null);
      img.src = KST_LOGO_DATA_URI;
      if (img.complete && img.naturalWidth > 0) {
        cachedLogoImage = img;
        resolve(img);
      }
    });
  }
  return logoLoadPromise;
}

if (typeof window !== 'undefined') {
  void loadLogoImageAsync();
}

export const INVOICE_DISPLAY_FONT_STACK =
  '"Tillana", "Eczar", "Nirmala UI", "Kohinoor Devanagari", sans-serif';

export function ensureInvoiceAssetsReady(): Promise<void> {
  if (typeof document === 'undefined') return Promise.resolve();
  if (!assetsWarmupPromise) {
    assetsWarmupPromise = (async () => {
      const tasks: Promise<unknown>[] = [loadLogoImageAsync()];
      if ('fonts' in document && document.fonts?.load) {
        tasks.push(
          Promise.race([
            (async () => {
              await document.fonts.ready;
              await Promise.all([
                document.fonts.load('800 44px "Tillana"', 'अआइईउऊकखगलसभ'),
                document.fonts.load('800 44px "Tillana"'),
              ]);
            })(),
            new Promise((resolve) => setTimeout(resolve, 1800)),
          ]).catch(() => undefined)
        );
      }
      await Promise.all(tasks);
    })();
  }
  return assetsWarmupPromise;
}

function getReadyLogoImage(): HTMLImageElement | null {
  if (cachedLogoImage && cachedLogoImage.complete && cachedLogoImage.naturalWidth > 0) {
    return cachedLogoImage;
  }
  return null;
}

export function formatInvoiceShopName(rawName: string): string {
  const clean = (rawName || '').trim() || 'VastraDesk Apparel';
  if (clean === clean.toUpperCase() && /[A-Z]/.test(clean)) {
    return clean
      .toLowerCase()
      .replace(/\b\w/g, (ch) => ch.toUpperCase());
  }
  return clean;
}

export const formatCursiveShopName = formatInvoiceShopName;

export function formatInvoiceShopHeaderLines(settings: ShopSettings): {
  title: string;
  contactLines: string[];
} {
  const cfg = getResolvedReceiptConfig(settings);
  const title = formatInvoiceShopName(settings.shopName);
  const addressLine = (settings.shopAddress || '').trim();
  const phoneEmailLine = [
    settings.shopPhone ? `Ph: ${settings.shopPhone}` : '',
    cfg.shopEmail ? `Email: ${cfg.shopEmail}` : '',
  ]
    .filter(Boolean)
    .join('   |   ');
  const contactLines = [addressLine, phoneEmailLine].filter(Boolean);
  return { title, contactLines };
}

export interface InvoiceHeaderLayout {
  logoDrawW: number;
  logoDrawH: number;
  logoY: number;
  textCenterX: number;
  maxCenteredTitleW: number;
  maxTextW: number;
  textStartY: number;
  textBlockH: number;
  topRowH: number;
  textAlign: 'center';
}

export function computeInvoiceHeaderLayout(params: {
  canvasWidth: number;
  pad: number;
  logoDrawW: number;
  logoDrawH: number;
  logoGapRight: number;
  hasAddress: boolean;
  hasContact: boolean;
}): InvoiceHeaderLayout {
  const { canvasWidth, pad, logoDrawW, logoDrawH, logoGapRight, hasAddress, hasContact } = params;
  const contentW = canvasWidth - pad * 2;
  const titleBlockH = 50;
  const addressBlockH = hasAddress ? 21 : 0;
  const contactBlockH = hasContact ? 19 : 0;
  const textBlockH = titleBlockH + addressBlockH + contactBlockH;
  const topRowH = Math.max(logoDrawH, textBlockH);
  const topY = pad;
  const logoY = topY + Math.round((topRowH - logoDrawH) / 2);
  const textStartY = topY + Math.round((topRowH - textBlockH) / 2);
  const fullCenterX = Math.round(canvasWidth / 2);

  if (logoDrawW <= 0) {
    return {
      logoDrawW: 0,
      logoDrawH: 0,
      logoY,
      textCenterX: fullCenterX,
      maxCenteredTitleW: contentW,
      maxTextW: contentW,
      textStartY,
      textBlockH,
      topRowH,
      textAlign: 'center',
    };
  }

  const minTextLeft = pad + logoDrawW + logoGapRight;
  const symmetricHalfW = Math.max(120, fullCenterX - minTextLeft);
  const maxCenteredTitleW = Math.min(contentW, symmetricHalfW * 2);
  const maxTextW = Math.max(120, canvasWidth - pad - minTextLeft);

  return {
    logoDrawW,
    logoDrawH,
    logoY,
    textCenterX: fullCenterX,
    maxCenteredTitleW,
    maxTextW,
    textStartY,
    textBlockH,
    topRowH,
    textAlign: 'center',
  };
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];

const TENS = [
  '',
  '',
  'Twenty',
  'Thirty',
  'Forty',
  'Fifty',
  'Sixty',
  'Seventy',
  'Eighty',
  'Ninety',
];

function twoDigitsToWords(n: number): string {
  if (n < 20) return ONES[n];
  const t = Math.floor(n / 10);
  const o = n % 10;
  return o > 0 ? `${TENS[t]} ${ONES[o]}` : TENS[t];
}

function threeDigitsToWords(n: number): string {
  const h = Math.floor(n / 100);
  const rem = n % 100;
  const parts: string[] = [];
  if (h > 0) parts.push(`${ONES[h]} Hundred`);
  if (rem > 0) parts.push(twoDigitsToWords(rem));
  return parts.join(' ');
}

/**
 * Converts a numeric INR amount into Indian numbering words (e.g. 2050 -> "Two Thousand Fifty Rupees only").
 */
export function amountToIndianWords(amount: number): string {
  const safe = Math.max(0, Math.round(Number(amount) || 0));
  if (safe === 0) return 'Zero Rupees only';

  const parts: string[] = [];
  let rem = safe;

  const crore = Math.floor(rem / 10_000_000);
  rem %= 10_000_000;
  if (crore > 0) parts.push(`${threeDigitsToWords(crore)} Crore`);

  const lakh = Math.floor(rem / 100_000);
  rem %= 100_000;
  if (lakh > 0) parts.push(`${twoDigitsToWords(lakh)} Lakh`);

  const thousand = Math.floor(rem / 1_000);
  rem %= 1_000;
  if (thousand > 0) parts.push(`${twoDigitsToWords(thousand)} Thousand`);

  if (rem > 0) parts.push(threeDigitsToWords(rem));

  return `${parts.join(' ')} Rupees only`;
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}...`).width > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return `${cut}...`;
}

/**
 * Renders a crisp Vyapar-style invoice PNG image suitable for WhatsApp attachment & download.
 * Returns a data URI ("data:image/png;base64,...") in browser environments, or null in SSR/Node.
 */
export function renderInvoicePngDataUrl(
  sale: Sale,
  settings: ShopSettings,
  context?: ReceiptRenderContext
): string | null {
  if (typeof document === 'undefined') return null;

  const cfg = getResolvedReceiptConfig(settings);
  const customer = getReceiptCustomerDisplay(sale);
  const { dateText, timeText } = formatReceiptDateParts(sale.saleDate);
  const paymentModeText = formatPaymentModeLabel(sale);
  const totalDisc = Math.round((sale.itemDiscountTotal + sale.billDiscountAmount) * 100) / 100;
  const totalQty = sale.items.reduce((sum, l) => sum + l.qty, 0);

  const W = 900;
  const pad = 28;
  const contentW = W - pad * 2;
  const rowH = 34;

  const logoImg = getReadyLogoImage();
  const logoDrawH = logoImg ? 78 : 0;
  const srcX = logoImg ? Math.round(logoImg.naturalWidth * KST_LOGO_EMBLEM_CROP.x) : 0;
  const srcY = logoImg ? Math.round(logoImg.naturalHeight * KST_LOGO_EMBLEM_CROP.y) : 0;
  const srcW = logoImg ? Math.max(1, Math.round(logoImg.naturalWidth * KST_LOGO_EMBLEM_CROP.w)) : 0;
  const srcH = logoImg ? Math.max(1, Math.round(logoImg.naturalHeight * KST_LOGO_EMBLEM_CROP.h)) : 0;
  const logoDrawW = logoImg && srcH > 0 ? Math.round((srcW / srcH) * logoDrawH) : 0;
  const logoGapRight = logoImg ? 20 : 0;
  const shopHeader = formatInvoiceShopHeaderLines(settings);
  const addressLine = (settings.shopAddress || '').trim();
  const contactLine = [
    settings.shopPhone ? `Ph: ${settings.shopPhone}` : '',
    cfg.shopEmail ? `Email: ${cfg.shopEmail}` : '',
  ]
    .filter(Boolean)
    .join('   |   ');
  const headerLayout = computeInvoiceHeaderLayout({
    canvasWidth: W,
    pad,
    logoDrawW,
    logoDrawH,
    logoGapRight,
    hasAddress: Boolean(addressLine),
    hasContact: Boolean(contactLine),
  });
  const topRowH = headerLayout.topRowH;

  const headerTopH = topRowH + 14;
  const headerMetaH = 74;
  const headerBlockH = headerTopH + headerMetaH;
  const tableHeaderH = 32;
  const tableRowsH = Math.max(1, sale.items.length) * rowH + 34; // items + total row
  const bottomBlockH = 228;
  const H = pad + headerBlockH + 14 + tableHeaderH + tableRowsH + 22 + bottomBlockH + pad;

  const canvas = document.createElement('canvas');
  const scale = 2;
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.scale(scale, scale);

  // White background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  // Outer light border
  ctx.strokeStyle = '#d7deea';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(10, 10, W - 20, H - 20);

  const brandBlue = '#5568d3';
  const darkText = '#111827';
  const mutedText = '#4b5563';

  const topY = pad;

  // Business Logo Emblem anchored at the leftmost side
  if (logoImg && logoDrawW > 0) {
    ctx.drawImage(logoImg, srcX, srcY, srcW, srcH, pad, headerLayout.logoY, logoDrawW, logoDrawH);
  }

  // Signboard-Style Business Name + Address, Phone & Email center-aligned in the same header band
  const displayShopName = shopHeader.title;
  ctx.fillStyle = '#141c2f';
  ctx.textAlign = headerLayout.textAlign;
  let titleFontPx = 44;
  const buildTitleFont = (px: number) => `800 ${px}px ${INVOICE_DISPLAY_FONT_STACK}`;
  ctx.font = buildTitleFont(titleFontPx);
  while (titleFontPx > 28 && ctx.measureText(displayShopName).width > headerLayout.maxCenteredTitleW - 8) {
    titleFontPx -= 2;
    ctx.font = buildTitleFont(titleFontPx);
  }
  const measuredTitleW = ctx.measureText(displayShopName).width;
  const minTextLeft = pad + headerLayout.logoDrawW + logoGapRight;
  const fallbackCenterX = Math.round(minTextLeft + headerLayout.maxTextW / 2);
  const centerBlockX =
    headerLayout.logoDrawW > 0 && measuredTitleW > headerLayout.maxCenteredTitleW - 4
      ? fallbackCenterX
      : headerLayout.textCenterX;
  const maxHeaderTextW =
    centerBlockX === headerLayout.textCenterX ? headerLayout.maxCenteredTitleW : headerLayout.maxTextW;

  let ty = headerLayout.textStartY;
  ctx.fillText(truncateText(ctx, displayShopName, maxHeaderTextW), centerBlockX, ty + 39);
  ty += 50;

  ctx.fillStyle = '#374151';
  ctx.font = '12.5px "Segoe UI", Arial, sans-serif';
  if (addressLine) {
    ctx.fillText(truncateText(ctx, addressLine, maxHeaderTextW), centerBlockX, ty + 14);
    ty += 21;
  }
  if (contactLine) {
    ctx.fillStyle = mutedText;
    ctx.font = '12px "Segoe UI", Arial, sans-serif';
    ctx.fillText(truncateText(ctx, contactLine, maxHeaderTextW), centerBlockX, ty + 13);
    ty += 19;
  }

  // Divider line
  let y = topY + topRowH + 14;
  ctx.strokeStyle = '#e5e7eb';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pad, y);
  ctx.lineTo(W - pad, y);
  ctx.stroke();

  // Customer (Left) & Invoice Meta (Right)
  y += 22;
  ctx.textAlign = 'left';
  ctx.fillStyle = darkText;
  ctx.font = 'bold 15px "Segoe UI", Arial, sans-serif';
  ctx.fillText(truncateText(ctx, customer.primaryLabel, contentW * 0.56), pad, y);

  ctx.fillStyle = mutedText;
  ctx.font = '12.5px "Segoe UI", Arial, sans-serif';
  const contactNo = sale.customerMobile?.trim();
  if (contactNo) {
    ctx.fillText(`Contact No.: ${contactNo}`, pad, y + 20);
  }
  ctx.fillStyle = darkText;
  ctx.font = 'bold 12.5px "Segoe UI", Arial, sans-serif';
  ctx.fillText(`Payment Mode: ${paymentModeText}`, pad, y + (contactNo ? 40 : 22));

  // Right invoice info
  ctx.textAlign = 'right';
  ctx.fillStyle = darkText;
  ctx.font = 'bold 14px "Segoe UI", Arial, sans-serif';
  ctx.fillText(`Invoice No.: ${sale.invoiceNo}`, W - pad, y);
  ctx.fillStyle = mutedText;
  ctx.font = '12.5px "Segoe UI", Arial, sans-serif';
  ctx.fillText(`Date: ${dateText.replace(/\//g, '-')}`, W - pad, y + 20);
  ctx.fillText(`Time: ${timeText}`, W - pad, y + 38);

  // Items Table
  y += 62;
  const colWidths = [42, 332, 92, 124, 130, 124]; // sum = 844 = contentW
  const colX: number[] = [];
  let cx = pad;
  for (const w of colWidths) {
    colX.push(cx);
    cx += w;
  }

  // Blue Header Bar
  ctx.fillStyle = brandBlue;
  ctx.fillRect(pad, y, contentW, tableHeaderH);

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 13px "Segoe UI", Arial, sans-serif';
  const headers = ['#', 'Item name', 'Quantity', 'Price/Unit', 'Discount', 'Amount'];
  headers.forEach((h, i) => {
    ctx.textAlign = i >= 2 ? 'right' : 'left';
    const tx = i >= 2 ? colX[i] + colWidths[i] - 8 : colX[i] + 8;
    ctx.fillText(h, tx, y + 21);
  });

  y += tableHeaderH;

  // Item Rows
  sale.items.forEach((line, idx) => {
    if (idx % 2 === 1) {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(pad, y, contentW, rowH);
    }

    ctx.fillStyle = darkText;
    ctx.font = '12.5px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(String(idx + 1), colX[0] + 8, y + 21);

    const isRet = Boolean(line.isReturnLine || line.qty < 0);
    const itemLabel = isRet ? `${line.itemName} (Return)` : line.itemName;
    ctx.font = '600 12.5px "Segoe UI", Arial, sans-serif';
    ctx.fillText(truncateText(ctx, itemLabel, colWidths[1] - 14), colX[1] + 8, y + 21);

    ctx.font = '12.5px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(formatReceiptNumber(line.qty), colX[2] + colWidths[2] - 8, y + 21);
    ctx.fillText(`₹ ${formatReceiptNumber(line.unitPrice)}`, colX[3] + colWidths[3] - 8, y + 21);

    const discText =
      line.discountAmount > 0
        ? line.discountType === 'PERCENT'
          ? `₹ ${formatReceiptNumber(line.discountAmount)} (${formatReceiptNumber(line.discountValue)}%)`
          : `₹ ${formatReceiptNumber(line.discountAmount)}`
        : '₹ 0';
    ctx.fillText(discText, colX[4] + colWidths[4] - 8, y + 21);

    ctx.font = '600 12.5px "Segoe UI", Arial, sans-serif';
    ctx.fillText(`₹ ${formatReceiptNumber(line.lineTotal)}`, colX[5] + colWidths[5] - 8, y + 21);

    ctx.strokeStyle = '#edf1f7';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad, y + rowH);
    ctx.lineTo(W - pad, y + rowH);
    ctx.stroke();

    y += rowH;
  });

  // Table Total Row
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(pad, y, contentW, 34);
  ctx.strokeStyle = '#cbd5e1';
  ctx.beginPath();
  ctx.moveTo(pad, y);
  ctx.lineTo(W - pad, y);
  ctx.moveTo(pad, y + 34);
  ctx.lineTo(W - pad, y + 34);
  ctx.stroke();

  ctx.fillStyle = darkText;
  ctx.font = 'bold 13px "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('Total', colX[1] + 8, y + 22);
  ctx.textAlign = 'right';
  ctx.fillText(formatReceiptNumber(totalQty), colX[2] + colWidths[2] - 8, y + 22);
  ctx.fillText(
    totalDisc > 0 ? `₹ ${formatReceiptNumber(totalDisc)}` : '₹ 0',
    colX[4] + colWidths[4] - 8,
    y + 22
  );
  ctx.fillText(`₹ ${formatReceiptNumber(sale.netTotal)}`, colX[5] + colWidths[5] - 8, y + 22);

  y += 50;

  // Bottom Split: Left (Amount In Words + Terms) | Right (Amounts Breakdown)
  const leftW = 415;
  const gapW = 24;
  const rightX = pad + leftW + gapW;
  const rightW = contentW - leftW - gapW;

  // Left Header 1: Invoice Amount In Words
  ctx.fillStyle = brandBlue;
  ctx.fillRect(pad, y, leftW, 26);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 12.5px "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('Invoice Amount In Words', pad + 10, y + 17);

  ctx.fillStyle = darkText;
  ctx.font = '12.5px "Segoe UI", Arial, sans-serif';
  ctx.fillText(truncateText(ctx, amountToIndianWords(sale.netTotal), leftW - 14), pad + 8, y + 46);

  // Left Header 2: Terms and Conditions
  const termsY = y + 66;
  ctx.fillStyle = brandBlue;
  ctx.fillRect(pad, termsY, leftW, 26);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 12.5px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Terms and Conditions', pad + 10, termsY + 17);

  ctx.fillStyle = mutedText;
  ctx.font = '12px "Segoe UI", Arial, sans-serif';
  const termLines = [
    'NO RETURN',
    'ONLY EXCHANGE WITHIN 48 HOURS (NO BILL NO EXCHANGE)',
    settings.receiptFooter || '',
  ].filter(Boolean);
  termLines.slice(0, 3).forEach((t, i) => {
    ctx.fillText(truncateText(ctx, t, leftW - 14), pad + 8, termsY + 46 + i * 19);
  });

  // Right Header: Amounts
  ctx.fillStyle = brandBlue;
  ctx.fillRect(rightX, y, rightW, 26);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 12.5px "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('Amounts', rightX + 10, y + 17);

  const amountRows: Array<{ label: string; value: string; bold?: boolean }> = [
    { label: 'Sub Total', value: `₹ ${formatReceiptNumber(sale.subtotal)}` },
  ];
  if (totalDisc > 0) {
    amountRows.push({ label: 'Disc.', value: `-₹ ${formatReceiptNumber(totalDisc)}` });
  }
  if (sale.additionalCharges > 0) {
    amountRows.push({ label: 'Addl. Charges', value: `₹ ${formatReceiptNumber(sale.additionalCharges)}` });
  }
  const isExchSale = Boolean(
    sale.isExchange || sale.exchangeOfInvoiceNo || sale.items.some((l) => l.qty < 0 || l.isReturnLine)
  );
  const rawNetBeforeRound = isExchSale
    ? Math.max(
        0,
        Math.round(
          (sale.items.reduce((sum, l) => sum + l.lineTotal, 0) + sale.additionalCharges) * 100
        ) / 100
      )
    : Math.max(0, Math.round((sale.subtotal - totalDisc + sale.additionalCharges) * 100) / 100);
  const roundOff = Math.round((sale.netTotal - rawNetBeforeRound) * 100) / 100;
  if (Math.abs(roundOff) >= 0.005) {
    amountRows.push({
      label: 'Round Off',
      value: `${roundOff > 0 ? '+' : '-'}₹ ${formatReceiptNumber(Math.abs(roundOff))}`,
    });
  }
  amountRows.push(
    { label: 'Total', value: `₹ ${formatReceiptNumber(sale.netTotal)}`, bold: true },
    { label: 'Received', value: `₹ ${formatReceiptNumber(sale.amountReceived)}` },
    { label: 'Balance', value: `₹ ${formatReceiptNumber(sale.balanceDue)}` }
  );
  if (cfg.showCurrentBalance) {
    const curBal =
      context?.partyCurrentBalance !== undefined ? context.partyCurrentBalance : sale.balanceDue;
    amountRows.push({
      label: 'Current Balance',
      value: `₹ ${formatReceiptNumber(curBal)}`,
      bold: true,
    });
  }

  let ay = y + 46;
  for (const row of amountRows) {
    ctx.fillStyle = row.bold ? darkText : mutedText;
    ctx.font = `${row.bold ? 'bold ' : ''}12.5px "Segoe UI", Arial, sans-serif`;
    ctx.textAlign = 'left';
    ctx.fillText(row.label, rightX + 8, ay);
    ctx.textAlign = 'right';
    ctx.fillText(row.value, rightX + rightW - 8, ay);
    ay += 22;
  }

  return canvas.toDataURL('image/png');
}

export async function renderInvoicePngDataUrlAsync(
  sale: Sale,
  settings: ShopSettings,
  context?: ReceiptRenderContext
): Promise<string | null> {
  if (typeof document === 'undefined') return null;
  await ensureInvoiceAssetsReady();
  return renderInvoicePngDataUrl(sale, settings, context);
}
