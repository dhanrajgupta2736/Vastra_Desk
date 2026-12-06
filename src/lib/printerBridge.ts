import type { LabelCalibration, Sale, ShopSettings } from '../types';
import {
  buildThermalReceiptHtml,
  buildTsplStickerScript,
  buildTwoUpStickerHtml,
  getReceiptWidthMm,
  getResolvedReceiptConfig,
  type ExpandableTag,
  type ReceiptRenderContext,
} from './printLayouts';

const PRINT_BRIDGE_URL = 'http://127.0.0.1:17440';

export interface PrinterDevice {
  name: string;
  displayName: string;
  isDefault: boolean;
  status?: number;
}

interface DesktopBridge {
  isDesktop: boolean;
  listPrinters: () => Promise<PrinterDevice[]>;
  printHtml: (payload: {
    html: string;
    printerName?: string;
    silent?: boolean;
    pageWidthMm?: number;
    pageHeightMm?: number;
  }) => Promise<{ success: boolean; failureReason?: string }>;
  printTsplRaw: (payload: {
    tspl: string;
    printerName: string;
  }) => Promise<{ success: boolean; failureReason?: string }>;
}

function getBridge(): DesktopBridge | undefined {
  return (window as unknown as { kstDesktop?: DesktopBridge }).kstDesktop;
}

export function isDesktopApp(): boolean {
  return Boolean(getBridge()?.isDesktop);
}

async function isHttpPrintBridgeAvailable(): Promise<boolean> {
  try {
    const res = await fetch(`${PRINT_BRIDGE_URL}/health`, { signal: AbortSignal.timeout(800) });
    return res.ok;
  } catch {
    return false;
  }
}

export async function listAvailablePrinters(): Promise<PrinterDevice[]> {
  const bridge = getBridge();
  if (bridge) return bridge.listPrinters();
  try {
    const res = await fetch(`${PRINT_BRIDGE_URL}/printers`, { signal: AbortSignal.timeout(1200) });
    if (res.ok) {
      const json = (await res.json()) as { printers?: PrinterDevice[] };
      return json.printers ?? [];
    }
  } catch {
    // ignore if local HTTP print bridge is not running
  }
  return [];
}

function browserPrintHtml(html: string): { success: boolean; failureReason?: string } {
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc) {
    document.body.removeChild(iframe);
    return { success: false, failureReason: 'Could not open browser print frame' };
  }
  doc.open();
  doc.write(html);
  doc.close();

  setTimeout(() => {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
    setTimeout(() => {
      if (iframe.parentNode) document.body.removeChild(iframe);
    }, 1500);
  }, 250);

  return { success: true };
}

export async function printReceipt(
  sale: Sale,
  settings: ShopSettings,
  silent = true,
  context?: ReceiptRenderContext
): Promise<{ success: boolean; failureReason?: string }> {
  const html = buildThermalReceiptHtml(sale, settings, context);
  const cfg = getResolvedReceiptConfig(settings);
  const { pageWidthMm } = getReceiptWidthMm(cfg);
  const bridge = getBridge();
  if (bridge) {
    return bridge.printHtml({
      html,
      printerName: settings.printerName || undefined,
      silent,
      pageWidthMm,
    });
  }
  return browserPrintHtml(html);
}

export async function printBarcodeTags(
  tags: ExpandableTag[],
  settings: ShopSettings,
  calibration?: LabelCalibration
): Promise<{ success: boolean; failureReason?: string }> {
  if (tags.length === 0) {
    return { success: false, failureReason: 'No tags in print batch' };
  }
  const cal = calibration ?? settings.labelCalibration;
  const bridge = getBridge();

  if (settings.printMode === 'TSPL') {
    const tspl = buildTsplStickerScript(tags, settings, cal);
    if (bridge) {
      return bridge.printTsplRaw({
        tspl,
        printerName: settings.printerName || 'TSC TE244',
      });
    }
    if (await isHttpPrintBridgeAvailable()) {
      const res = await fetch(`${PRINT_BRIDGE_URL}/print-tspl`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tspl,
          printerName: settings.printerName || 'TSC TE244',
        }),
      });
      return (await res.json()) as { success: boolean; failureReason?: string };
    }
  }

  const html = buildTwoUpStickerHtml(tags, settings, cal);
  if (bridge) {
    const cols = Math.max(1, cal.columns || 2);
    const pageWidthMm =
      cal.marginLeftMm * 2 + cal.labelWidthMm * cols + cal.colGapMm * Math.max(0, cols - 1);
    return bridge.printHtml({
      html,
      printerName: settings.printerName || undefined,
      silent: true,
      pageWidthMm,
      pageHeightMm: cal.labelHeightMm,
    });
  }

  return browserPrintHtml(html);
}
