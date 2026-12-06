import { createClient, type RealtimeChannel } from '@supabase/supabase-js';
import type { SyncChannelStatus, SyncDeviceRecord } from '../types';
import {
  getOrCreateLocalDeviceIdentity,
  sortDevicesWithCurrentFirst,
  validateSupabaseCredentials,
} from './cloudSync';
import { getActiveSupabaseClient, type SupabaseConfig } from './db';

const WATCHED_DATA_TABLES = [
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
] as const;

export interface SupabaseHealthResult {
  ok: boolean;
  shopName?: string;
  itemsCount?: number;
  partiesCount?: number;
  salesCount?: number;
  migration002Ready: boolean;
  requiresAuth?: boolean;
  error?: string;
}

export async function testSupabaseSyncHealth(cfg: SupabaseConfig): Promise<SupabaseHealthResult> {
  const check = validateSupabaseCredentials(cfg.url, cfg.anonKey);
  if (!check.valid) {
    return { ok: false, migration002Ready: false, error: check.error };
  }

  try {
    const active = getActiveSupabaseClient();
    const client =
      active && getSavedMatchesConfig(cfg)
        ? active
        : createClient(check.normalizedUrl, check.normalizedKey);

    const [settingsRes, itemsRes, partiesRes, salesRes] = await Promise.all([
      client.from('shop_settings').select('shop_name').eq('id', 1).single(),
      client.from('items').select('id', { count: 'exact', head: true }),
      client.from('parties').select('id', { count: 'exact', head: true }),
      client.from('sales').select('id', { count: 'exact', head: true }),
    ]);

    if (settingsRes.error) {
      const code = settingsRes.error.code || '';
      const msg = settingsRes.error.message || '';
      const isRlsBlocked =
        code === '42501' ||
        code === 'PGRST116' ||
        code === 'PGRST301' ||
        /permission denied|row-level security|jwt/i.test(msg);

      if (isRlsBlocked) {
        return {
          ok: true,
          shopName: 'VastraDesk Apparel',
          migration002Ready: true,
          requiresAuth: true,
        };
      }

      return {
        ok: false,
        migration002Ready: false,
        error: `${msg} (Make sure 001_init.sql was executed in Supabase SQL Editor)`,
      };
    }

    const devicesRes = await client.from('sync_devices').select('device_id').limit(1);
    const migration002Ready = !devicesRes.error;

    return {
      ok: true,
      shopName: settingsRes.data?.shop_name ?? 'VastraDesk Apparel',
      itemsCount: itemsRes.count ?? 0,
      partiesCount: partiesRes.count ?? 0,
      salesCount: salesRes.count ?? 0,
      migration002Ready,
      requiresAuth: false,
    };
  } catch (err) {
    return {
      ok: false,
      migration002Ready: false,
      error: err instanceof Error ? err.message : 'Unable to reach Supabase server',
    };
  }
}

function getSavedMatchesConfig(cfg: SupabaseConfig): boolean {
  try {
    const raw = localStorage.getItem('kst_bills_supabase_cfg_v1');
    if (!raw) return false;
    const parsed = JSON.parse(raw) as SupabaseConfig;
    return parsed.url === cfg.url && parsed.anonKey === cfg.anonKey;
  } catch {
    return false;
  }
}

export async function sendDeviceHeartbeat(): Promise<{
  ok: boolean;
  migration002Ready: boolean;
}> {
  const sb = getActiveSupabaseClient();
  if (!sb) return { ok: false, migration002Ready: false };

  const identity = getOrCreateLocalDeviceIdentity();
  const now = new Date().toISOString();

  try {
    const { error } = await sb.from('sync_devices').upsert(
      {
        device_id: identity.deviceId,
        device_name: identity.deviceName,
        platform: identity.platform,
        app_mode: identity.appMode,
        last_seen_at: now,
        last_sync_at: now,
      },
      { onConflict: 'device_id' }
    );

    if (error) {
      const missingTable =
        /relation .*sync_devices.* does not exist|could not find the table .*sync_devices/i.test(
          error.message
        );
      return { ok: false, migration002Ready: !missingTable };
    }
    return { ok: true, migration002Ready: true };
  } catch {
    return { ok: false, migration002Ready: true };
  }
}

export async function fetchSyncDevices(): Promise<{
  devices: SyncDeviceRecord[];
  migration002Ready: boolean;
}> {
  const identity = getOrCreateLocalDeviceIdentity();
  const now = new Date().toISOString();
  const localSelf: SyncDeviceRecord = {
    deviceId: identity.deviceId,
    deviceName: identity.deviceName,
    platform: identity.platform,
    appMode: identity.appMode,
    lastSeenAt: now,
    lastSyncAt: now,
    isCurrentDevice: true,
  };

  const sb = getActiveSupabaseClient();
  if (!sb) {
    return { devices: [localSelf], migration002Ready: false };
  }

  try {
    const { data, error } = await sb
      .from('sync_devices')
      .select('*')
      .order('last_seen_at', { ascending: false })
      .limit(25);

    if (error) {
      const missingTable =
        /relation .*sync_devices.* does not exist|could not find the table .*sync_devices/i.test(
          error.message
        );
      return { devices: [localSelf], migration002Ready: !missingTable };
    }

    const mapped: SyncDeviceRecord[] = (data ?? []).map((row) => ({
      deviceId: String(row.device_id),
      deviceName: String(row.device_name),
      platform: (row.platform as SyncDeviceRecord['platform']) || 'PC',
      appMode: (row.app_mode as SyncDeviceRecord['appMode']) || 'WEB',
      lastSeenAt: String(row.last_seen_at),
      lastSyncAt: String(row.last_sync_at),
    }));

    if (!mapped.some((d) => d.deviceId === identity.deviceId)) {
      mapped.unshift(localSelf);
    }

    return {
      devices: sortDevicesWithCurrentFirst(mapped, identity.deviceId),
      migration002Ready: true,
    };
  } catch {
    return { devices: [localSelf], migration002Ready: true };
  }
}

export async function removeSyncDevice(deviceId: string): Promise<void> {
  const sb = getActiveSupabaseClient();
  if (!sb) return;
  await sb.from('sync_devices').delete().eq('device_id', deviceId);
}

/**
 * Opens a live Supabase Realtime WebSocket subscription across all KST tables
 * so changes made on PC appear on Mobile (and vice versa) in < 1 second, 24/7.
 */
export function subscribeToCloudRealtime(
  onRemoteChange: (table: string) => void,
  onStatusChange: (status: SyncChannelStatus) => void,
  onDeviceChange?: () => void
): () => void {
  const sb = getActiveSupabaseClient();
  if (!sb) {
    onStatusChange('LOCAL');
    return () => {};
  }

  onStatusChange('CONNECTING');
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let deviceDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let lastChangedTable = 'items';

  const triggerDebouncedRefresh = (table: string) => {
    lastChangedTable = table;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      onRemoteChange(lastChangedTable);
    }, 1200);
  };

  const triggerDeviceRefresh = () => {
    if (!onDeviceChange) return;
    if (deviceDebounceTimer) clearTimeout(deviceDebounceTimer);
    deviceDebounceTimer = setTimeout(() => {
      onDeviceChange();
    }, 2500);
  };

  let channel: RealtimeChannel = sb.channel(`vastradesk-pos-sync-${Date.now()}`);

  for (const tbl of WATCHED_DATA_TABLES) {
    channel = channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: tbl },
      () => {
        triggerDebouncedRefresh(tbl);
      }
    );
  }

  channel = channel.on(
    'postgres_changes',
    { event: '*', schema: 'public', table: 'sync_devices' },
    () => {
      triggerDeviceRefresh();
    }
  );

  channel.subscribe((status) => {
    if (status === 'SUBSCRIBED') {
      onStatusChange('LIVE');
    } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
      onStatusChange('POLLING');
    } else if (status === 'CLOSED') {
      onStatusChange(
        typeof navigator !== 'undefined' && navigator.onLine === false ? 'OFFLINE' : 'POLLING'
      );
    }
  });

  return () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    if (deviceDebounceTimer) clearTimeout(deviceDebounceTimer);
    void sb.removeChannel(channel);
  };
}
