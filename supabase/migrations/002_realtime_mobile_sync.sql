-- VastraDesk-POS Migration 002: 24/7 Desktop <-> Mobile Realtime Cloud Sync
-- Run this in Supabase SQL Editor AFTER 001_init.sql
-- Enables live WebSocket sync across PC & Mobile even while shop PC is shut down.

-- 1. Connected Devices Registry (tracks shop PC + owner/staff mobile apps)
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

-- 2. Ensure REPLICA IDENTITY FULL for accurate realtime DELETE/UPDATE payloads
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

-- 3. Idempotently add all VastraDesk POS tables to supabase_realtime publication
DO $$
DECLARE
  tbl TEXT;
  tables_to_publish TEXT[] := ARRAY[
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
    'sync_devices'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables_to_publish LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    END IF;
  END LOOP;
END $$;

-- 4. Lightweight health & sync timestamp RPC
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
$$;
