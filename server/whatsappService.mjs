import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import pino from 'pino';
import QRCode from 'qrcode';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';

const AUTH_DIR = path.resolve(process.cwd(), '.kst-wa-auth');
const DAILY_SAFE_LIMIT = 150;
const DEDUPE_WINDOW_MS = 5 * 60 * 1000;
const logger = pino({ level: 'silent' });

let sock = null;
let sendChain = Promise.resolve();
let queuedCount = 0;

let dailyTracker = {
  date: new Date().toISOString().slice(0, 10),
  count: 0,
};

const recentSentHashes = new Map();

let state = {
  status: 'DISCONNECTED', // DISCONNECTED | CONNECTING | QR_READY | CONNECTED
  qrDataUrl: null,
  phoneNumber: null,
  name: null,
  lastError: null,
};

function hasSavedCredentials() {
  return fs.existsSync(path.join(AUTH_DIR, 'creds.json'));
}

function resetDailyIfNeeded() {
  const today = new Date().toISOString().slice(0, 10);
  if (dailyTracker.date !== today) {
    dailyTracker = { date: today, count: 0 };
  }
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizePhoneDigits(mobile) {
  const digits = String(mobile || '').replace(/\D/g, '');
  if (digits.length < 10) {
    throw new Error('Valid 10-digit customer mobile number is required');
  }
  return digits.length === 10 ? `91${digits}` : digits;
}

export function getWhatsAppStatus() {
  resetDailyIfNeeded();
  return {
    ...state,
    sentToday: dailyTracker.count,
    dailyLimit: DAILY_SAFE_LIMIT,
    queuedCount,
  };
}

export async function connectWhatsApp() {
  if (state.status === 'CONNECTED' && sock) {
    return getWhatsAppStatus();
  }
  if (state.status === 'CONNECTING' || state.status === 'QR_READY') {
    return getWhatsAppStatus();
  }

  state = {
    status: 'CONNECTING',
    qrDataUrl: null,
    phoneNumber: null,
    name: null,
    lastError: null,
  };

  try {
    fs.mkdirSync(AUTH_DIR, { recursive: true });
    const { state: authState, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

    let version;
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;
    } catch {
      version = undefined;
    }

    sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: authState,
      logger,
      printQRInTerminal: false,
      browser: Browsers.windows('VastraDesk POS'),
      syncFullHistory: false,
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        try {
          const qrDataUrl = await QRCode.toDataURL(qr, { width: 280, margin: 2 });
          state = {
            ...state,
            status: 'QR_READY',
            qrDataUrl,
            lastError: null,
          };
        } catch (err) {
          state = { ...state, lastError: err.message };
        }
      }

      if (connection === 'open') {
        const rawId = sock?.user?.id || '';
        const phone = rawId.split(':')[0].split('@')[0] || '';
        state = {
          status: 'CONNECTED',
          qrDataUrl: null,
          phoneNumber: phone,
          name: sock?.user?.name || 'WhatsApp Linked',
          lastError: null,
        };
      } else if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const loggedOut = statusCode === DisconnectReason.loggedOut;

        sock = null;
        if (loggedOut) {
          try {
            fs.rmSync(AUTH_DIR, { recursive: true, force: true });
          } catch {}
          state = {
            status: 'DISCONNECTED',
            qrDataUrl: null,
            phoneNumber: null,
            name: null,
            lastError: 'WhatsApp logged out. Scan QR again to connect.',
          };
        } else if (hasSavedCredentials()) {
          state = { ...state, status: 'DISCONNECTED', qrDataUrl: null };
          setTimeout(() => {
            void connectWhatsApp();
          }, 2500);
        } else {
          state = {
            status: 'DISCONNECTED',
            qrDataUrl: null,
            phoneNumber: null,
            name: null,
            lastError: lastDisconnect?.error?.message || 'Connection closed',
          };
        }
      }
    });
  } catch (err) {
    sock = null;
    state = {
      status: 'DISCONNECTED',
      qrDataUrl: null,
      phoneNumber: null,
      name: null,
      lastError: err.message,
    };
  }

  return getWhatsAppStatus();
}

export async function disconnectWhatsApp() {
  try {
    if (sock) {
      await sock.logout();
    }
  } catch {
    // ignore logout error if already closed
  }
  sock = null;
  try {
    fs.rmSync(AUTH_DIR, { recursive: true, force: true });
  } catch {}
  state = {
    status: 'DISCONNECTED',
    qrDataUrl: null,
    phoneNumber: null,
    name: null,
    lastError: null,
  };
  return getWhatsAppStatus();
}

async function performPacedSend({ mobile, text, imageBase64 }) {
  if (!sock || state.status !== 'CONNECTED') {
    throw new Error('WhatsApp is not connected. Scan the QR code first.');
  }

  resetDailyIfNeeded();
  if (dailyTracker.count >= DAILY_SAFE_LIMIT) {
    throw new Error(
      `Daily safety cap (${DAILY_SAFE_LIMIT} msgs/day) reached to protect your WhatsApp number.`
    );
  }

  const digits = normalizePhoneDigits(mobile);
  const msgText = String(text || '').trim();
  if (!msgText && !imageBase64) {
    throw new Error('Message text is empty');
  }

  // 1. Duplicate invoice / spam protection within 5 minutes
  const hash = crypto.createHash('sha256').update(`${digits}:${msgText}`).digest('hex');
  const now = Date.now();
  for (const [k, ts] of recentSentHashes.entries()) {
    if (now - ts > DEDUPE_WINDOW_MS) recentSentHashes.delete(k);
  }
  if (recentSentHashes.has(hash)) {
    throw new Error('Duplicate message skipped (already sent within last 5 minutes).');
  }

  // 2. Verify number exists on WhatsApp before messaging (avoids spam flags on bad numbers)
  const check = await sock.onWhatsApp(digits);
  const found = Array.isArray(check) ? check.find((c) => c.exists) : null;
  if (!found || !found.jid) {
    return {
      ok: true,
      skipped: true,
      notOnWhatsApp: true,
      sentToday: dailyTracker.count,
      reason: `+${digits} is not registered on WhatsApp.`,
    };
  }

  // 3. Human-like composing simulation + randomized delay (3.5s - 6.5s pacing)
  try {
    await sock.presenceSubscribe(found.jid);
    await sock.sendPresenceUpdate('composing', found.jid);
  } catch {
    // non-fatal if presence fails
  }
  await delay(1200 + Math.floor(Math.random() * 1000));
  try {
    await sock.sendPresenceUpdate('paused', found.jid);
  } catch {
    // ignore
  }

  if (imageBase64 && typeof imageBase64 === 'string') {
    const imgBuf = Buffer.from(imageBase64, 'base64');
    await sock.sendMessage(found.jid, {
      image: imgBuf,
      caption: msgText,
      mimetype: 'image/png',
    });
  } else {
    await sock.sendMessage(found.jid, { text: msgText });
  }
  recentSentHashes.set(hash, Date.now());
  dailyTracker.count += 1;
  return { ok: true, jid: found.jid, sentToday: dailyTracker.count };
}

export function sendWhatsAppMessage(payload) {
  queuedCount += 1;
  const run = sendChain.then(
    () => performPacedSend(payload),
    () => performPacedSend(payload)
  );
  // Keep anti-flagging cooldown between consecutive customers without blocking the current bill UI
  sendChain = run.then(
    (res) => (res?.notOnWhatsApp ? undefined : delay(2500 + Math.floor(Math.random() * 2500))),
    () => undefined
  );
  return run.finally(() => {
    queuedCount = Math.max(0, queuedCount - 1);
  });
}

export function autoRestoreWhatsApp() {
  if (hasSavedCredentials()) {
    void connectWhatsApp();
  }
}
