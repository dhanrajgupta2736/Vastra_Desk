import type {
  AppDataSnapshot,
  DevicePlatform,
  MobilePairingPayload,
  OfflineMutationEntry,
  OfflineMutationType,
  SyncDeviceRecord,
} from '../types';

const DEVICE_IDENTITY_KEY = 'kst_bills_device_id_v1';
const MOBILE_APP_URL_KEY = 'kst_bills_mobile_app_url_v1';
const SHOP_PIN_HASH_KEY = 'kst_bills_shop_pin_hash_v1';
const SHOP_PIN_UNLOCKED_SESSION_KEY = 'kst_bills_shop_pin_unlocked_v1';
const OFFLINE_QUEUE_KEY = 'kst_bills_offline_queue_v1';
const CLOUD_CACHE_KEY = 'kst_bills_cloud_cache_v1';
const LAST_SYNC_AT_KEY = 'kst_bills_last_sync_at_v1';

export const PAIR_HASH_PREFIX = '#kst-pair=';

export interface LocalDeviceIdentity {
  deviceId: string;
  deviceName: string;
  platform: DevicePlatform;
  appMode: 'ELECTRON' | 'PWA' | 'WEB';
}

export interface CredentialValidationResult {
  valid: boolean;
  normalizedUrl: string;
  normalizedKey: string;
  error?: string;
}

export function formatErrorMessage(err: unknown, fallback = 'Operation failed'): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (typeof err === 'string' && err.trim()) {
    return err.trim();
  }
  if (err && typeof err === 'object') {
    const obj = err as Record<string, unknown>;
    const msg = typeof obj.message === 'string' ? obj.message.trim() : '';
    const code = typeof obj.code === 'string' ? obj.code.trim() : '';
    const hint = typeof obj.hint === 'string' ? obj.hint.trim() : '';
    const details = typeof obj.details === 'string' ? obj.details.trim() : '';
    const extra = hint || details;
    const parts = [msg, code ? `[${code}]` : '', extra && extra !== msg ? extra : ''].filter(Boolean);
    if (parts.length > 0) {
      return parts.join(' · ');
    }
  }
  return fallback;
}

export function validateSupabaseCredentials(
  rawUrl: string,
  rawKey: string
): CredentialValidationResult {
  const url = rawUrl.trim().replace(/\/+$/, '');
  const key = rawKey.trim();

  if (!url || !key) {
    return {
      valid: false,
      normalizedUrl: url,
      normalizedKey: key,
      error: 'Both Supabase Project URL and Anon Public Key are required.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return {
      valid: false,
      normalizedUrl: url,
      normalizedKey: key,
      error: 'Enter a valid https:// Supabase Project URL.',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
    return {
      valid: false,
      normalizedUrl: url,
      normalizedKey: key,
      error: 'Supabase Project URL must start with https://',
    };
  }

  if (key.length < 20) {
    return {
      valid: false,
      normalizedUrl: url,
      normalizedKey: key,
      error: 'Supabase Anon Public Key looks incomplete.',
    };
  }

  return {
    valid: true,
    normalizedUrl: url,
    normalizedKey: key,
  };
}

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(encoded: string): string {
  const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Encodes Supabase sync credentials into a URL hash fragment (#kst-pair=...)
 * so mobile browsers read it client-side without sending keys to hosting logs.
 */
export function buildMobilePairingUrl(
  baseAppUrl: string,
  payload: Omit<MobilePairingPayload, 'v'>
): string {
  const cleanBase = baseAppUrl.trim().split('#')[0].replace(/\/+$/, '') || 'https://vastradesk-pos.app';
  const validation = validateSupabaseCredentials(payload.url, payload.anonKey);
  if (!validation.valid) {
    throw new Error(validation.error || 'Invalid Supabase credentials');
  }

  const normalizedPayload: MobilePairingPayload = {
    v: 1,
    url: validation.normalizedUrl,
    anonKey: validation.normalizedKey,
    shopName: payload.shopName.trim() || 'VastraDesk Apparel',
    ...(payload.pinHash ? { pinHash: payload.pinHash } : {}),
  };

  const encoded = toBase64Url(JSON.stringify(normalizedPayload));
  return `${cleanBase}/${PAIR_HASH_PREFIX}${encoded}`;
}

export function parseMobilePairingHash(hashOrFullUrl: string): MobilePairingPayload | null {
  if (!hashOrFullUrl || typeof hashOrFullUrl !== 'string') return null;
  const idx = hashOrFullUrl.indexOf(PAIR_HASH_PREFIX);
  if (idx < 0) return null;

  const encoded = hashOrFullUrl.slice(idx + PAIR_HASH_PREFIX.length).trim();
  if (!encoded) return null;

  try {
    const json = fromBase64Url(encoded);
    const parsed = JSON.parse(json) as Partial<MobilePairingPayload>;
    if (parsed.v !== 1 || typeof parsed.url !== 'string' || typeof parsed.anonKey !== 'string') {
      return null;
    }
    const check = validateSupabaseCredentials(parsed.url, parsed.anonKey);
    if (!check.valid) return null;

    return {
      v: 1,
      url: check.normalizedUrl,
      anonKey: check.normalizedKey,
      shopName: typeof parsed.shopName === 'string' && parsed.shopName.trim()
        ? parsed.shopName.trim()
        : 'VastraDesk Apparel',
      ...(typeof parsed.pinHash === 'string' && /^[a-f0-9]{16,64}$/i.test(parsed.pinHash)
        ? { pinHash: parsed.pinHash }
        : {}),
    };
  } catch {
    return null;
  }
}

export function normalizePinInput(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 6);
}

/**
 * Deterministic SHA-256 hash of a 4-6 digit shop PIN (with KST salt).
 */
export async function hashShopPin(pin: string): Promise<string> {
  const clean = normalizePinInput(pin);
  if (clean.length < 4) {
    throw new Error('Shop PIN must be 4 to 6 digits.');
  }
  const input = `vastradesk-pos-pin-v1:${clean}`;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Pure fallback for environments without WebCrypto subtle
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export async function verifyShopPin(pin: string, expectedHash: string): Promise<boolean> {
  const clean = normalizePinInput(pin);
  if (clean.length < 4 || !expectedHash) return false;
  const computed = await hashShopPin(clean);
  return computed === expectedHash;
}

export function detectDevicePlatform(
  userAgent: string,
  viewportWidth: number,
  isElectron = false,
  isStandalonePwa = false
): { platform: DevicePlatform; appMode: 'ELECTRON' | 'PWA' | 'WEB' } {
  const ua = (userAgent || '').toLowerCase();
  let platform: DevicePlatform = 'PC';
  if (/ipad|tablet/.test(ua) || (viewportWidth >= 640 && viewportWidth < 1024 && /android|mobile|touch/.test(ua))) {
    platform = 'TABLET';
  } else if (/iphone|ipod|android.*mobile|mobile/.test(ua) || viewportWidth < 640) {
    platform = 'MOBILE';
  }

  const appMode: 'ELECTRON' | 'PWA' | 'WEB' = isElectron
    ? 'ELECTRON'
    : isStandalonePwa
      ? 'PWA'
      : 'WEB';

  return { platform, appMode };
}

export function isDeviceRecentlyActive(
  lastSeenAt: string,
  nowMs = Date.now(),
  thresholdMs = 3 * 60 * 1000
): boolean {
  const parsed = Date.parse(lastSeenAt);
  if (!Number.isFinite(parsed)) return false;
  return nowMs - parsed <= thresholdMs;
}

export function formatRelativeSyncTime(iso: string | null, nowMs = Date.now()): string {
  if (!iso) return 'Not synced yet';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'Not synced yet';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

export function getOrCreateLocalDeviceIdentity(): LocalDeviceIdentity {
  const isElectron =
    typeof window !== 'undefined' && Boolean((window as unknown as { kstDesktop?: unknown }).kstDesktop);
  const isStandalone =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true);

  const detected = detectDevicePlatform(
    typeof navigator !== 'undefined' ? navigator.userAgent : '',
    typeof window !== 'undefined' ? window.innerWidth : 1280,
    isElectron,
    isStandalone
  );

  try {
    const raw = localStorage.getItem(DEVICE_IDENTITY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as LocalDeviceIdentity;
      if (parsed.deviceId && parsed.deviceName) {
        return {
          ...parsed,
          platform: detected.platform,
          appMode: detected.appMode,
        };
      }
    }
  } catch {
    // ignore storage errors
  }

  const defaultName =
    detected.platform === 'MOBILE'
      ? 'Owner Mobile'
      : detected.platform === 'TABLET'
        ? 'Shop Tablet'
        : isElectron
          ? 'Shop Counter PC (Desktop App)'
          : 'Shop Counter PC';

  const identity: LocalDeviceIdentity = {
    deviceId:
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    deviceName: defaultName,
    platform: detected.platform,
    appMode: detected.appMode,
  };

  try {
    localStorage.setItem(DEVICE_IDENTITY_KEY, JSON.stringify(identity));
  } catch {
    // ignore storage errors
  }

  return identity;
}

export function updateLocalDeviceName(newName: string): LocalDeviceIdentity {
  const current = getOrCreateLocalDeviceIdentity();
  const updated: LocalDeviceIdentity = {
    ...current,
    deviceName: newName.trim() || current.deviceName,
  };
  try {
    localStorage.setItem(DEVICE_IDENTITY_KEY, JSON.stringify(updated));
  } catch {
    // ignore
  }
  return updated;
}

export function getDefaultMobileAppUrl(): string {
  try {
    const saved = localStorage.getItem(MOBILE_APP_URL_KEY);
    if (saved && saved.trim()) return saved.trim();
  } catch {
    // ignore
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    const origin = window.location.origin;
    if (origin.startsWith('https://')) {
      return origin;
    }
  }
  return '';
}

export function setMobileAppUrlPreference(url: string): void {
  try {
    const clean = url.trim().replace(/\/+$/, '');
    if (!clean) localStorage.removeItem(MOBILE_APP_URL_KEY);
    else localStorage.setItem(MOBILE_APP_URL_KEY, clean);
  } catch {
    // ignore
  }
}

export function getSavedShopPinHash(): string | null {
  try {
    const v = localStorage.getItem(SHOP_PIN_HASH_KEY);
    return v && v.trim() ? v.trim() : null;
  } catch {
    return null;
  }
}

export function saveShopPinHash(hash: string | null): void {
  try {
    if (!hash) {
      localStorage.removeItem(SHOP_PIN_HASH_KEY);
      sessionStorage.removeItem(SHOP_PIN_UNLOCKED_SESSION_KEY);
    } else {
      localStorage.setItem(SHOP_PIN_HASH_KEY, hash);
      sessionStorage.setItem(SHOP_PIN_UNLOCKED_SESSION_KEY, hash);
    }
  } catch {
    // ignore
  }
}

export function isShopPinUnlockedForSession(): boolean {
  const expected = getSavedShopPinHash();
  if (!expected) return true;
  try {
    return sessionStorage.getItem(SHOP_PIN_UNLOCKED_SESSION_KEY) === expected;
  } catch {
    return false;
  }
}

export function markShopPinUnlockedForSession(hash: string): void {
  try {
    sessionStorage.setItem(SHOP_PIN_UNLOCKED_SESSION_KEY, hash);
  } catch {
    // ignore
  }
}

export function lockShopPinSession(): void {
  try {
    sessionStorage.removeItem(SHOP_PIN_UNLOCKED_SESSION_KEY);
  } catch {
    // ignore
  }
}

// --- Offline Mutation Queue & Cached Cloud Snapshot ---

export function readOfflineQueue(): OfflineMutationEntry[] {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineMutationEntry[]) : [];
  } catch {
    return [];
  }
}

function writeOfflineQueue(queue: OfflineMutationEntry[]): void {
  try {
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // ignore quota errors
  }
}

export function enqueueOfflineMutation(
  type: OfflineMutationType,
  label: string,
  payload: unknown
): OfflineMutationEntry {
  const entry: OfflineMutationEntry = {
    id: `mut-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    type,
    label,
    payload,
    createdAt: new Date().toISOString(),
    attempts: 0,
  };
  const queue = readOfflineQueue();
  queue.push(entry);
  writeOfflineQueue(queue);
  return entry;
}

export function removeOfflineMutation(id: string): OfflineMutationEntry[] {
  const next = readOfflineQueue().filter((item) => item.id !== id);
  writeOfflineQueue(next);
  return next;
}

export function markOfflineMutationError(id: string, errorMessage: string): OfflineMutationEntry[] {
  const next = readOfflineQueue().map((item) =>
    item.id === id
      ? { ...item, attempts: item.attempts + 1, lastError: errorMessage }
      : item
  );
  writeOfflineQueue(next);
  return next;
}

export function clearOfflineQueue(): void {
  try {
    localStorage.removeItem(OFFLINE_QUEUE_KEY);
  } catch {
    // ignore
  }
}

export function readCloudCacheSnapshot(): AppDataSnapshot | null {
  try {
    const raw = localStorage.getItem(CLOUD_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AppDataSnapshot;
    if (!parsed || !parsed.settings || !Array.isArray(parsed.items)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeCloudCacheSnapshot(snapshot: AppDataSnapshot): void {
  try {
    // Cap historical transaction slices in localStorage fallback cache so 10k+ imported bills
    // don't exceed browser ~5MB quota or freeze the UI thread with massive JSON serialization.
    const compact: AppDataSnapshot =
      snapshot.sales.length > 600 || snapshot.purchases.length > 300 || snapshot.payments.length > 400
        ? {
            ...snapshot,
            sales: snapshot.sales.slice(0, 600),
            purchases: snapshot.purchases.slice(0, 300),
            payments: snapshot.payments.slice(0, 400),
          }
        : snapshot;
    localStorage.setItem(CLOUD_CACHE_KEY, JSON.stringify(compact));
    localStorage.setItem(LAST_SYNC_AT_KEY, new Date().toISOString());
  } catch {
    try {
      localStorage.setItem(LAST_SYNC_AT_KEY, new Date().toISOString());
    } catch {
      // ignore quota errors
    }
  }
}

export function getLastSyncedAt(): string | null {
  try {
    return localStorage.getItem(LAST_SYNC_AT_KEY);
  } catch {
    return null;
  }
}

export function isLikelyNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /failed to fetch|networkerror|network request failed|load failed|err_internet_disconnected|timeout|fetch failed/i.test(
    msg
  );
}

export function sortDevicesWithCurrentFirst(
  devices: SyncDeviceRecord[],
  currentDeviceId: string
): SyncDeviceRecord[] {
  return [...devices]
    .map((d) => ({ ...d, isCurrentDevice: d.deviceId === currentDeviceId }))
    .sort((a, b) => {
      if (a.isCurrentDevice && !b.isCurrentDevice) return -1;
      if (!a.isCurrentDevice && b.isCurrentDevice) return 1;
      return Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt);
    });
}

export const MIGRATION_002_REALTIME_SQL = `-- VastraDesk-POS Migration 002: 24/7 Desktop <-> Mobile Realtime Cloud Sync
-- Run this in Supabase SQL Editor AFTER 001_init.sql

CREATE TABLE IF NOT EXISTS sync_devices (
  device_id TEXT PRIMARY KEY,
  device_name TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'PC' CHECK (platform IN ('PC', 'MOBILE', 'TABLET')),
  app_mode TEXT NOT NULL DEFAULT 'WEB',
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_sync_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sync_devices_last_seen ON sync_devices (last_seen_at DESC);

ALTER TABLE shop_settings REPLICA IDENTITY FULL;
ALTER TABLE cash_accounts REPLICA IDENTITY FULL;
ALTER TABLE items REPLICA IDENTITY FULL;
ALTER TABLE parties REPLICA IDENTITY FULL;
ALTER TABLE sales REPLICA IDENTITY FULL;
ALTER TABLE sale_items REPLICA IDENTITY FULL;
ALTER TABLE purchases REPLICA IDENTITY FULL;
ALTER TABLE purchase_items REPLICA IDENTITY FULL;
ALTER TABLE payments REPLICA IDENTITY FULL;
ALTER TABLE tag_print_queue REPLICA IDENTITY FULL;
ALTER TABLE sync_devices REPLICA IDENTITY FULL;

DO $$
DECLARE
  tbl TEXT;
  tables_to_publish TEXT[] := ARRAY[
    'shop_settings', 'cash_accounts', 'items', 'parties',
    'sales', 'sale_items', 'purchases', 'purchase_items',
    'payments', 'tag_print_queue', 'sync_devices'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables_to_publish LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION kst_sync_status()
RETURNS JSONB
LANGUAGE sql
STABLE
AS $$
  SELECT jsonb_build_object(
    'serverTime', NOW(),
    'itemsCount', (SELECT COUNT(*) FROM items),
    'partiesCount', (SELECT COUNT(*) FROM parties),
    'salesCount', (SELECT COUNT(*) FROM sales),
    'devicesCount', (SELECT COUNT(*) FROM sync_devices)
  );
$$;`;

export const MIGRATION_003_AUTH_RLS_SQL = `-- VastraDesk-POS Migration 003: Supabase Auth & Row Level Security (RLS)
-- Run this in Supabase SQL Editor AFTER 001_init.sql and 002_realtime_mobile_sync.sql.

GRANT USAGE ON SCHEMA public TO authenticated;

DO $$
DECLARE
  tbl TEXT;
  all_tables TEXT[] := ARRAY[
    'shop_settings', 'cash_accounts', 'items', 'parties',
    'sales', 'sale_items', 'purchases', 'purchase_items',
    'payments', 'tag_print_queue', 'sync_devices'
  ];
BEGIN
  FOREACH tbl IN ARRAY all_tables LOOP
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon', tbl);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated', tbl);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS kst_authenticated_all ON public.%I', tbl);
    EXECUTE format(
      'CREATE POLICY kst_authenticated_all ON public.%I FOR ALL TO authenticated USING (auth.uid() IS NOT NULL) WITH CHECK (auth.uid() IS NOT NULL)',
      tbl
    );
  END LOOP;
END $$;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

REVOKE ALL ON FUNCTION public.create_sale_tx(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_sale_tx(JSONB) TO authenticated;

REVOKE ALL ON FUNCTION public.create_purchase_tx(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_purchase_tx(JSONB) TO authenticated;

REVOKE ALL ON FUNCTION public.kst_sync_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kst_sync_status() TO authenticated;`;
