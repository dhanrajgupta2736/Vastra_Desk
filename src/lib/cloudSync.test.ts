import { describe, expect, it } from 'vitest';
import {
  buildMobilePairingUrl,
  detectDevicePlatform,
  formatErrorMessage,
  formatRelativeSyncTime,
  hashShopPin,
  isDeviceRecentlyActive,
  MIGRATION_003_AUTH_RLS_SQL,
  parseMobilePairingHash,
  sortDevicesWithCurrentFirst,
  validateSupabaseCredentials,
  verifyShopPin,
} from './cloudSync';

describe('24/7 Cloud Sync & Desktop-to-Mobile Pairing', () => {
  it('validates and normalizes Supabase URL & anon key', () => {
    const ok = validateSupabaseCredentials(
      'https://kstshop123.supabase.co/// ',
      '  eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiJ9.sig  '
    );
    expect(ok.valid).toBe(true);
    expect(ok.normalizedUrl).toBe('https://kstshop123.supabase.co');

    const badUrl = validateSupabaseCredentials('http://example.com', 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9');
    expect(badUrl.valid).toBe(false);

    const shortKey = validateSupabaseCredentials('https://kstshop123.supabase.co', 'short');
    expect(shortKey.valid).toBe(false);
  });

  it('round-trips QR pairing URL using hash fragment without leaking keys in path/query', async () => {
    const pinHash = await hashShopPin('2468');
    const url = buildMobilePairingUrl('https://vastradesk-pos.pages.dev/', {
      url: 'https://kstshop123.supabase.co/',
      anonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.valid_anon_key_payload',
      shopName: 'VastraDesk Apparel',
      pinHash,
    });

    expect(url.startsWith('https://vastradesk-pos.pages.dev/#kst-pair=')).toBe(true);
    expect(url.includes('?')).toBe(false);

    const decoded = parseMobilePairingHash(url);
    expect(decoded).not.toBeNull();
    expect(decoded?.url).toBe('https://kstshop123.supabase.co');
    expect(decoded?.shopName).toBe('VastraDesk Apparel');
    expect(decoded?.pinHash).toBe(pinHash);
    expect(await verifyShopPin('2468', decoded!.pinHash!)).toBe(true);
    expect(await verifyShopPin('9999', decoded!.pinHash!)).toBe(false);
  });

  it('rejects malformed or tampered pairing hashes', () => {
    expect(parseMobilePairingHash('#kst-pair=not-valid-base64!!!')).toBeNull();
    expect(parseMobilePairingHash('#other-hash=123')).toBeNull();
    expect(parseMobilePairingHash('')).toBeNull();
  });

  it('detects PC, Mobile, Tablet, Electron, and PWA modes accurately', () => {
    expect(detectDevicePlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 1440, true, false)).toEqual({
      platform: 'PC',
      appMode: 'ELECTRON',
    });
    expect(
      detectDevicePlatform(
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36',
        390,
        false,
        true
      )
    ).toEqual({
      platform: 'MOBILE',
      appMode: 'PWA',
    });
  });

  it('computes device active presence and sorts current device first', () => {
    const now = Date.parse('2026-12-03T10:00:00.000Z');
    expect(isDeviceRecentlyActive('2026-12-03T09:59:00.000Z', now)).toBe(true);
    expect(isDeviceRecentlyActive('2026-12-03T09:40:00.000Z', now)).toBe(false);
    expect(formatRelativeSyncTime('2026-12-03T09:58:00.000Z', now)).toBe('2m ago');

    const sorted = sortDevicesWithCurrentFirst(
      [
        {
          deviceId: 'pc-1',
          deviceName: 'Shop Counter PC',
          platform: 'PC',
          appMode: 'ELECTRON',
          lastSeenAt: '2026-12-03T09:59:50.000Z',
          lastSyncAt: '2026-12-03T09:59:50.000Z',
        },
        {
          deviceId: 'mob-1',
          deviceName: 'Owner Mobile',
          platform: 'MOBILE',
          appMode: 'PWA',
          lastSeenAt: '2026-12-03T09:55:00.000Z',
          lastSyncAt: '2026-12-03T09:55:00.000Z',
        },
      ],
      'mob-1'
    );

    expect(sorted[0].deviceId).toBe('mob-1');
    expect(sorted[0].isCurrentDevice).toBe(true);
    expect(sorted[1].deviceId).toBe('pc-1');
  });

  it('includes RLS policies for all tables and restricts RPCs to authenticated role', () => {
    for (const tbl of [
      'shop_settings',
      'cash_accounts',
      'items',
      'parties',
      'sales',
      'sale_items',
      'purchases',
      'purchase_items',
      'payments',
      'tag_print_queue',
      'sync_devices',
    ]) {
      expect(MIGRATION_003_AUTH_RLS_SQL).toContain(`'${tbl}'`);
    }
    expect(MIGRATION_003_AUTH_RLS_SQL).toContain('GRANT USAGE ON SCHEMA public TO authenticated');
    expect(MIGRATION_003_AUTH_RLS_SQL).toContain('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO authenticated');
    expect(MIGRATION_003_AUTH_RLS_SQL).toContain('ENABLE ROW LEVEL SECURITY');
    expect(MIGRATION_003_AUTH_RLS_SQL).toContain('TO authenticated');
    expect(MIGRATION_003_AUTH_RLS_SQL).toContain('create_sale_tx(JSONB) TO authenticated');
  });

  it('extracts readable error messages from Supabase PostgREST objects and Error instances', () => {
    expect(formatErrorMessage(new Error('Network down'))).toBe('Network down');
    expect(
      formatErrorMessage({
        message: 'permission denied for table shop_settings',
        code: '42501',
        hint: 'Run migration 003',
      })
    ).toBe('permission denied for table shop_settings · [42501] · Run migration 003');
    expect(formatErrorMessage(null, 'Failed to load data')).toBe('Failed to load data');
  });
});
