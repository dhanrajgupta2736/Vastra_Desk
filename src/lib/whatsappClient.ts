import type { Party, Sale, ShopSettings } from '../types';
import { formatInr } from './format';
import {
  formatPaymentModeLabel,
  formatReceiptNumber,
  getResolvedReceiptConfig,
  type ReceiptRenderContext,
} from './printLayouts';
import { renderInvoicePngDataUrlAsync } from './invoiceImage';

const BRIDGE_URL = 'http://127.0.0.1:17440';

function canReachLocalBridge(): boolean {
  if (typeof window === 'undefined') return true;
  if ((window as unknown as { kstDesktop?: { isDesktop?: boolean } }).kstDesktop?.isDesktop) {
    return true;
  }
  const host = window.location?.hostname || '';
  // Allow localhost, 127.0.0.1, or empty host (file:// in Electron); skip remote domains (e.g. mobile PWA)
  return !host || host === 'localhost' || host === '127.0.0.1';
}

export type WhatsAppConnectionStatus =
  | 'DISCONNECTED'
  | 'CONNECTING'
  | 'QR_READY'
  | 'CONNECTED'
  | 'BRIDGE_OFFLINE';

export interface WhatsAppState {
  status: WhatsAppConnectionStatus;
  qrDataUrl: string | null;
  phoneNumber: string | null;
  name: string | null;
  lastError: string | null;
  sentToday?: number;
  dailyLimit?: number;
  queuedCount?: number;
}

export function formatBillWhatsAppMessage(sale: Sale, settings: ShopSettings): string {
  const cfg = getResolvedReceiptConfig(settings);
  const groupUrl = (cfg.waGroupInviteUrl || '').trim();
  const paymentModeText = formatPaymentModeLabel(sale);

  const blocks: string[] = [
    [
      `Greetings from ${settings.shopName}`,
      'We are pleased to have you as a valuable customer. Please find the details of your transaction.',
    ].join('\n'),
    [
      `Invoice No: #${sale.invoiceNo}`,
      `Invoice Amount: ${formatReceiptNumber(sale.netTotal)}`,
      `Payment Mode: ${paymentModeText}`,
      sale.balanceDue > 0 ? `Balance Due: ${formatReceiptNumber(sale.balanceDue)}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
  ];

  if (groupUrl) {
    blocks.push(
      ['To Join Our Whatsapp Group For Special Offers and New Stock:-', groupUrl].join('\n')
    );
  }

  blocks.push(
    [
      'Thanks for doing business with us.',
      'Regards,',
      settings.shopName,
      settings.shopPhone ? settings.shopPhone : '',
    ]
      .filter(Boolean)
      .join('\n')
  );

  return blocks.join('\n\n');
}

export function formatPartyReminderMessage(party: Party, settings: ShopSettings): string {
  const due = Math.max(0, party.currentBalance);
  return [
    `Namaste *${party.name}*,`,
    `Your current balance with *${settings.shopName}* is *${formatInr(due)}*.`,
    `Thank you!`,
  ].join('\n');
}

export async function getWhatsAppStatus(): Promise<WhatsAppState> {
  if (!canReachLocalBridge()) {
    return {
      status: 'BRIDGE_OFFLINE',
      qrDataUrl: null,
      phoneNumber: null,
      name: null,
      lastError: 'Local PC bridge is only reachable on the shop PC.',
    };
  }
  try {
    const res = await fetch(`${BRIDGE_URL}/wa/status`, {
      signal: AbortSignal.timeout(1200),
    });
    if (!res.ok) throw new Error('Bridge error');
    return (await res.json()) as WhatsAppState;
  } catch {
    return {
      status: 'BRIDGE_OFFLINE',
      qrDataUrl: null,
      phoneNumber: null,
      name: null,
      lastError: 'Local Print & WhatsApp Bridge is not running on this PC.',
    };
  }
}

export async function startWhatsAppConnect(): Promise<WhatsAppState> {
  try {
    const res = await fetch(`${BRIDGE_URL}/wa/connect`, {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
    });
    return (await res.json()) as WhatsAppState;
  } catch {
    return {
      status: 'BRIDGE_OFFLINE',
      qrDataUrl: null,
      phoneNumber: null,
      name: null,
      lastError: 'Start launch-vastradesk-pos.bat (or npm run print-bridge) to link WhatsApp.',
    };
  }
}

export async function disconnectWhatsApp(): Promise<WhatsAppState> {
  try {
    const res = await fetch(`${BRIDGE_URL}/wa/disconnect`, {
      method: 'POST',
      signal: AbortSignal.timeout(5000),
    });
    return (await res.json()) as WhatsAppState;
  } catch {
    return {
      status: 'BRIDGE_OFFLINE',
      qrDataUrl: null,
      phoneNumber: null,
      name: null,
      lastError: 'Bridge offline',
    };
  }
}

async function sendViaMetaCloudApi(
  mobileDigits: string,
  settings: ShopSettings,
  sale?: Sale,
  fallbackText?: string
): Promise<{ ok: boolean; notOnWhatsApp?: boolean; error?: string }> {
  const phoneId = settings.waCloudPhoneNumberId.trim();
  const token = settings.waCloudAccessToken.trim();
  const templateName = settings.waCloudTemplateName.trim() || 'vastradesk_bill_receipt';

  if (!phoneId || !token) {
    return { ok: false, error: 'Meta Cloud API Phone ID or Access Token missing' };
  }

  const normalized = mobileDigits.length === 10 ? `91${mobileDigits}` : mobileDigits;

  // Send approved Utility template for bills (0% flagging risk); or text inside 24h window if no sale
  const payload = sale
    ? {
        messaging_product: 'whatsapp',
        to: normalized,
        type: 'template',
        template: {
          name: templateName,
          language: { code: 'en' },
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: sale.customerName || 'Customer' },
                { type: 'text', text: `#${sale.invoiceNo}` },
                { type: 'text', text: formatInr(sale.netTotal) },
                { type: 'text', text: settings.shopName },
              ],
            },
          ],
        },
      }
    : {
        messaging_product: 'whatsapp',
        to: normalized,
        type: 'text',
        text: { body: fallbackText || '' },
      };

  const res = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const data = (await res.json()) as { error?: { message?: string; code?: number } };
  if (!res.ok) {
    const errMsg = data.error?.message || `Meta API HTTP ${res.status}`;
    const errCode = data.error?.code;
    const isNotWa =
      errCode === 131026 ||
      errCode === 131030 ||
      /not.*whatsapp|unregistered|not registered|valid whatsapp/i.test(errMsg);
    return { ok: false, notOnWhatsApp: isNotWa, error: errMsg };
  }
  return { ok: true };
}

export interface SendWhatsAppOptions {
  allowWaMeFallback?: boolean;
}

export async function sendWhatsAppSmart(
  mobile: string,
  text: string,
  settings?: ShopSettings,
  sale?: Sale,
  context?: ReceiptRenderContext,
  options?: SendWhatsAppOptions
): Promise<{
  method: 'CLOUD_API' | 'DIRECT' | 'WA_ME' | 'SKIPPED';
  ok: boolean;
  notOnWhatsApp?: boolean;
  error?: string;
}> {
  const digits = mobile.replace(/\D/g, '');
  if (!digits || digits.length < 10) {
    return { method: 'WA_ME', ok: false, error: 'Valid customer mobile number is required' };
  }

  // 1. Official Meta WhatsApp Business Cloud API (Zero ban risk, works Desktop + Mobile)
  if (
    settings?.waProvider === 'CLOUD_API' &&
    settings.waCloudPhoneNumberId &&
    settings.waCloudAccessToken
  ) {
    const cloudRes = await sendViaMetaCloudApi(digits, settings, sale, text);
    if (cloudRes.notOnWhatsApp) {
      return { method: 'SKIPPED', ok: true, notOnWhatsApp: true };
    }
    return { method: 'CLOUD_API', ...cloudRes };
  }

  // 2. Local PC Paced QR Bridge (sends Vyapar-style Invoice PNG + caption with anti-flagging pacing)
  if (canReachLocalBridge()) {
    try {
      const status = await getWhatsAppStatus();
      if (status.status === 'CONNECTED') {
        let imageBase64: string | undefined;
        if (sale && settings) {
          const dataUrl = await renderInvoicePngDataUrlAsync(sale, settings, context);
          if (dataUrl && dataUrl.startsWith('data:image/png;base64,')) {
            imageBase64 = dataUrl.slice('data:image/png;base64,'.length);
          }
        }
        const res = await fetch(`${BRIDGE_URL}/wa/send`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mobile: digits, text, imageBase64 }),
          signal: AbortSignal.timeout(25000),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          notOnWhatsApp?: boolean;
          error?: string;
        };
        if (res.ok && json.ok) {
          if (json.notOnWhatsApp) {
            return { method: 'SKIPPED', ok: true, notOnWhatsApp: true };
          }
          return { method: 'DIRECT', ok: true };
        }
        return { method: 'DIRECT', ok: false, error: json.error || 'WhatsApp send failed' };
      }
    } catch {
      // fallback cleanly to wa.me below
    }
  }

  if (options?.allowWaMeFallback === false) {
    return { method: 'SKIPPED', ok: true };
  }

  // 3. Zero-ban manual wa.me fallback
  const normalized = digits.length === 10 ? `91${digits}` : digits;
  const waUrl = `https://wa.me/${normalized}?text=${encodeURIComponent(text)}`;
  if (typeof document !== 'undefined') {
    const link = document.createElement('a');
    link.href = waUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.click();
  }
  return { method: 'WA_ME', ok: true };
}
