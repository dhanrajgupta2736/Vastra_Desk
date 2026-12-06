-- VastraDesk-POS Migration 003: Supabase Auth & Row Level Security (RLS)
-- Run this in Supabase SQL Editor AFTER 001_init.sql and 002_realtime_mobile_sync.sql.
-- Locks all tables & RPC functions so ONLY authenticated shop users can read or write data.

GRANT USAGE ON SCHEMA public TO authenticated;

DO $$
DECLARE
  tbl TEXT;
  all_tables TEXT[] := ARRAY[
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

-- Lock down transactional RPC functions from anonymous callers
REVOKE ALL ON FUNCTION public.create_sale_tx(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_sale_tx(JSONB) TO authenticated;

REVOKE ALL ON FUNCTION public.create_purchase_tx(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_purchase_tx(JSONB) TO authenticated;

REVOKE ALL ON FUNCTION public.kst_sync_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kst_sync_status() TO authenticated;
