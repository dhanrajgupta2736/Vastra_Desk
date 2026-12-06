import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMobilePairingUrl,
  detectDevicePlatform,
  formatRelativeSyncTime,
  hashShopPin,
  isDeviceRecentlyActive,
  parseMobilePairingHash,
  validateSupabaseCredentials,
  verifyShopPin,
} from './cloudSync';

test('validateSupabaseCredentials normalizes valid https URLs and rejects invalid ones', () => {
  const valid = validateSupabaseCredentials(
    'https://vastradesk-demo.supabase.co/',
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.valid_key'
  );
  assert.equal(valid.valid, true);
  assert.equal(valid.normalizedUrl, 'https://vastradesk-demo.supabase.co');

  const invalid = validateSupabaseCredentials('http://insecure.example.com', '12345');
  assert.equal(invalid.valid, false);
});

test('buildMobilePairingUrl and parseMobilePairingHash round-trip with PIN hash', async () => {
  const pinHash = await hashShopPin('4589');
  const link = buildMobilePairingUrl('https://vastradesk-pos.example.com', {
    url: 'https://vastradesk-demo.supabase.co',
    anonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.valid_key',
    shopName: 'VastraDesk Apparel',
    pinHash,
  });

  assert.ok(link.includes('#kst-pair='));
  const parsed = parseMobilePairingHash(link);
  assert.ok(parsed);
  assert.equal(parsed.url, 'https://vastradesk-demo.supabase.co');
  assert.equal(parsed.shopName, 'VastraDesk Apparel');
  assert.equal(await verifyShopPin('4589', parsed.pinHash!), true);
  assert.equal(await verifyShopPin('0000', parsed.pinHash!), false);
});

test('device platform detection and relative sync timestamps work deterministically', () => {
  const mobile = detectDevicePlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile', 390, false, true);
  assert.equal(mobile.platform, 'MOBILE');
  assert.equal(mobile.appMode, 'PWA');

  const now = Date.parse('2026-12-03T12:00:00.000Z');
  assert.equal(isDeviceRecentlyActive('2026-12-03T11:58:30.000Z', now), true);
  assert.equal(isDeviceRecentlyActive('2026-12-03T11:00:00.000Z', now), false);
  assert.equal(formatRelativeSyncTime('2026-12-03T11:59:55.000Z', now), 'Just now');
});
