-- VastraDesk-POS PostgreSQL Schema (VastraDesk Apparel)
-- Compatible with Supabase PostgreSQL 15+

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Shop Settings (Singleton id = 1)
CREATE TABLE IF NOT EXISTS shop_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  shop_name TEXT NOT NULL DEFAULT 'VastraDesk Apparel',
  shop_phone TEXT NOT NULL DEFAULT '',
  shop_address TEXT NOT NULL DEFAULT '',
  receipt_footer TEXT NOT NULL DEFAULT 'Thank you for shopping with us! Visit again.',
  next_invoice_no INTEGER NOT NULL DEFAULT 9971,
  next_purchase_no INTEGER NOT NULL DEFAULT 1001,
  printer_name TEXT NOT NULL DEFAULT 'TSC TE244',
  print_mode TEXT NOT NULL DEFAULT 'DRIVER' CHECK (print_mode IN ('DRIVER', 'TSPL')),
  whatsapp_auto_send BOOLEAN NOT NULL DEFAULT FALSE,
  wa_provider TEXT NOT NULL DEFAULT 'QR_PACED' CHECK (wa_provider IN ('QR_PACED', 'CLOUD_API')),
  wa_cloud_phone_number_id TEXT NOT NULL DEFAULT '',
  wa_cloud_access_token TEXT NOT NULL DEFAULT '',
  wa_cloud_template_name TEXT NOT NULL DEFAULT 'vastradesk_bill_receipt',
  label_calibration JSONB NOT NULL DEFAULT '{
    "labelWidthMm": 50,
    "labelHeightMm": 38,
    "columns": 2,
    "colGapMm": 2,
    "rowGapMm": 3,
    "marginLeftMm": 1,
    "offsetXmm": 0,
    "offsetYmm": 0,
    "showMrp": true,
    "showSize": true,
    "showShopName": true,
    "darkness": 10
  }'::jsonb,
  -- Future v2 hooks (inactive in Phase 1 Non-GST mode)
  enable_gst BOOLEAN NOT NULL DEFAULT FALSE,
  enable_loyalty BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO shop_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- 2. Cash & Bank Accounts
CREATE TABLE IF NOT EXISTS cash_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  account_type TEXT NOT NULL CHECK (account_type IN ('CASH', 'UPI', 'BANK')),
  balance NUMERIC(12,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO cash_accounts (name, account_type, balance) VALUES
  ('Cash Drawer', 'CASH', 0),
  ('PhonePe / UPI', 'UPI', 0),
  ('Bank Account', 'BANK', 0)
ON CONFLICT (name) DO NOTHING;

-- 3. Garment Items (Option 1: Size Range per Barcode, No Colour Variants)
CREATE TABLE IF NOT EXISTS items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  barcode TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'GENERAL',
  size_range TEXT NOT NULL DEFAULT 'FREE SIZE',
  unit TEXT NOT NULL DEFAULT 'PCS',
  retail_price NUMERIC(12,2) NOT NULL DEFAULT 0,
  default_discount_value NUMERIC(12,2) NOT NULL DEFAULT 0,
  default_discount_type TEXT NOT NULL DEFAULT 'PERCENT' CHECK (default_discount_type IN ('PERCENT', 'FLAT')),
  wholesale_price NUMERIC(12,2) NOT NULL DEFAULT 0,
  purchase_price NUMERIC(12,2) NOT NULL DEFAULT 0,
  mrp NUMERIC(12,2) NOT NULL DEFAULT 0,
  current_stock NUMERIC(12,2) NOT NULL DEFAULT 0,
  min_stock_alert NUMERIC(12,2) NOT NULL DEFAULT 5,
  -- Dormant GST field for future v2
  tax_rate NUMERIC(5,2) NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_items_barcode ON items (barcode);
CREATE INDEX IF NOT EXISTS idx_items_name ON items (name);
CREATE INDEX IF NOT EXISTS idx_items_category ON items (category);

-- 4. Parties (Customers & Suppliers)
CREATE TABLE IF NOT EXISTS parties (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  mobile TEXT UNIQUE,
  party_type TEXT NOT NULL DEFAULT 'RETAIL' CHECK (party_type IN ('RETAIL', 'WHOLESALE', 'SUPPLIER', 'BOTH')),
  address TEXT NOT NULL DEFAULT '',
  opening_balance NUMERIC(12,2) NOT NULL DEFAULT 0,
  -- Positive = Receivable from customer, Negative = Payable to supplier
  current_balance NUMERIC(12,2) NOT NULL DEFAULT 0,
  -- Dormant future fields
  gstin TEXT NOT NULL DEFAULT '',
  loyalty_points NUMERIC(12,2) NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_parties_mobile ON parties (mobile);

-- 5. Sales (Extensible doc_type for future Phase 1.5 Returns / Phase 2 Estimates)
CREATE TABLE IF NOT EXISTS sales (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_type TEXT NOT NULL DEFAULT 'SALE' CHECK (doc_type IN ('SALE', 'RETURN', 'ESTIMATE')),
  invoice_no TEXT NOT NULL UNIQUE,
  sale_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  party_id UUID REFERENCES parties(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL DEFAULT 'Walk-in Customer',
  customer_mobile TEXT NOT NULL DEFAULT '',
  pricing_mode TEXT NOT NULL DEFAULT 'RETAIL' CHECK (pricing_mode IN ('RETAIL', 'WHOLESALE')),
  subtotal NUMERIC(12,2) NOT NULL DEFAULT 0,
  item_discount_total NUMERIC(12,2) NOT NULL DEFAULT 0,
  bill_discount_value NUMERIC(12,2) NOT NULL DEFAULT 0,
  bill_discount_type TEXT NOT NULL DEFAULT 'FLAT' CHECK (bill_discount_type IN ('PERCENT', 'FLAT')),
  bill_discount_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  additional_charges NUMERIC(12,2) NOT NULL DEFAULT 0,
  net_total NUMERIC(12,2) NOT NULL DEFAULT 0,
  amount_received NUMERIC(12,2) NOT NULL DEFAULT 0,
  balance_due NUMERIC(12,2) NOT NULL DEFAULT 0,
  payment_mode TEXT NOT NULL DEFAULT 'CASH',
  payment_split JSONB NOT NULL DEFAULT '[]'::jsonb,
  remarks TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sales_date ON sales (sale_date DESC);
CREATE INDEX IF NOT EXISTS idx_sales_party ON sales (party_id);

-- 6. Sale Line Items
CREATE TABLE IF NOT EXISTS sale_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id UUID NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  item_id UUID REFERENCES items(id) ON DELETE SET NULL,
  barcode TEXT NOT NULL,
  item_name TEXT NOT NULL,
  size_range TEXT NOT NULL DEFAULT '',
  qty NUMERIC(12,2) NOT NULL,
  unit TEXT NOT NULL DEFAULT 'PCS',
  unit_price NUMERIC(12,2) NOT NULL,
  discount_value NUMERIC(12,2) NOT NULL DEFAULT 0,
  discount_type TEXT NOT NULL DEFAULT 'FLAT' CHECK (discount_type IN ('PERCENT', 'FLAT')),
  discount_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  tax_rate NUMERIC(5,2) NOT NULL DEFAULT 0,
  line_total NUMERIC(12,2) NOT NULL,
  purchase_price_snapshot NUMERIC(12,2) NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items (sale_id);

-- 7. Purchase Bills
CREATE TABLE IF NOT EXISTS purchases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_no TEXT NOT NULL UNIQUE,
  supplier_bill_no TEXT NOT NULL DEFAULT '',
  purchase_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  party_id UUID REFERENCES parties(id) ON DELETE SET NULL,
  supplier_name TEXT NOT NULL,
  total_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  amount_paid NUMERIC(12,2) NOT NULL DEFAULT 0,
  balance_due NUMERIC(12,2) NOT NULL DEFAULT 0,
  payment_mode TEXT NOT NULL DEFAULT 'CASH',
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_purchases_date ON purchases (purchase_date DESC);

-- 8. Purchase Line Items
CREATE TABLE IF NOT EXISTS purchase_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id UUID NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  item_id UUID REFERENCES items(id) ON DELETE SET NULL,
  barcode TEXT NOT NULL,
  item_name TEXT NOT NULL,
  size_range TEXT NOT NULL DEFAULT '',
  qty NUMERIC(12,2) NOT NULL,
  unit TEXT NOT NULL DEFAULT 'PCS',
  purchase_rate NUMERIC(12,2) NOT NULL,
  retail_price_snapshot NUMERIC(12,2) NOT NULL DEFAULT 0,
  wholesale_price_snapshot NUMERIC(12,2) NOT NULL DEFAULT 0,
  line_total NUMERIC(12,2) NOT NULL
);

-- 9. Payments (Payment-In, Payment-Out, Cash <-> Bank Transfer)
CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_type TEXT NOT NULL CHECK (payment_type IN ('PAYMENT_IN', 'PAYMENT_OUT', 'TRANSFER')),
  payment_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  party_id UUID REFERENCES parties(id) ON DELETE SET NULL,
  party_name TEXT NOT NULL DEFAULT '',
  cash_account_id UUID REFERENCES cash_accounts(id) ON DELETE SET NULL,
  to_cash_account_id UUID REFERENCES cash_accounts(id) ON DELETE SET NULL,
  sale_id UUID REFERENCES sales(id) ON DELETE SET NULL,
  purchase_id UUID REFERENCES purchases(id) ON DELETE SET NULL,
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  mode TEXT NOT NULL DEFAULT 'CASH',
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. Tag Print Queue (4-inch 2-up 50x38mm batch printing)
CREATE TABLE IF NOT EXISTS tag_print_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id UUID REFERENCES items(id) ON DELETE CASCADE,
  barcode TEXT NOT NULL,
  item_name TEXT NOT NULL,
  size_range TEXT NOT NULL DEFAULT '',
  retail_price NUMERIC(12,2) NOT NULL DEFAULT 0,
  mrp NUMERIC(12,2) NOT NULL DEFAULT 0,
  qty_to_print INTEGER NOT NULL CHECK (qty_to_print > 0),
  source TEXT NOT NULL DEFAULT 'MANUAL' CHECK (source IN ('ITEM', 'PURCHASE', 'MANUAL')),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PRINTED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Transactional RPC: Create Sale atomically
CREATE OR REPLACE FUNCTION create_sale_tx(payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_sale_id UUID;
  v_invoice_no TEXT;
  v_next_no INTEGER;
  v_line JSONB;
  v_party_id UUID;
  v_net_total NUMERIC(12,2);
  v_received NUMERIC(12,2);
  v_balance_due NUMERIC(12,2);
  v_split JSONB;
  v_split_item JSONB;
  v_acct_type TEXT;
  v_acct_amt NUMERIC(12,2);
BEGIN
  SELECT next_invoice_no INTO v_next_no FROM shop_settings WHERE id = 1 FOR UPDATE;
  v_invoice_no := COALESCE(NULLIF(payload->>'invoiceNo', ''), v_next_no::TEXT);

  IF payload->>'invoiceNo' IS NULL OR payload->>'invoiceNo' = '' THEN
    UPDATE shop_settings SET next_invoice_no = v_next_no + 1, updated_at = NOW() WHERE id = 1;
  END IF;

  v_party_id := NULLIF(payload->>'partyId', '')::UUID;
  v_net_total := (payload->>'netTotal')::NUMERIC;
  v_received := (payload->>'amountReceived')::NUMERIC;
  v_balance_due := GREATEST(0, v_net_total - v_received);
  v_split := COALESCE(payload->'paymentSplit', '[]'::jsonb);

  INSERT INTO sales (
    doc_type, invoice_no, sale_date, party_id, customer_name, customer_mobile,
    pricing_mode, subtotal, item_discount_total, bill_discount_value,
    bill_discount_type, bill_discount_amount, additional_charges,
    net_total, amount_received, balance_due, payment_mode, payment_split, remarks
  ) VALUES (
    'SALE',
    v_invoice_no,
    COALESCE((payload->>'saleDate')::TIMESTAMPTZ, NOW()),
    v_party_id,
    COALESCE(payload->>'customerName', 'Walk-in Customer'),
    COALESCE(payload->>'customerMobile', ''),
    COALESCE(payload->>'pricingMode', 'RETAIL'),
    (payload->>'subtotal')::NUMERIC,
    (payload->>'itemDiscountTotal')::NUMERIC,
    (payload->>'billDiscountValue')::NUMERIC,
    COALESCE(payload->>'billDiscountType', 'FLAT'),
    (payload->>'billDiscountAmount')::NUMERIC,
    (payload->>'additionalCharges')::NUMERIC,
    v_net_total,
    v_received,
    v_balance_due,
    COALESCE(payload->>'paymentMode', 'CASH'),
    v_split,
    COALESCE(payload->>'remarks', '')
  ) RETURNING id INTO v_sale_id;

  FOR v_line IN SELECT * FROM jsonb_array_elements(payload->'items')
  LOOP
    INSERT INTO sale_items (
      sale_id, item_id, barcode, item_name, size_range, qty, unit,
      unit_price, discount_value, discount_type, discount_amount,
      tax_rate, line_total, purchase_price_snapshot
    ) VALUES (
      v_sale_id,
      NULLIF(v_line->>'itemId', '')::UUID,
      v_line->>'barcode',
      v_line->>'itemName',
      COALESCE(v_line->>'sizeRange', ''),
      (v_line->>'qty')::NUMERIC,
      COALESCE(v_line->>'unit', 'PCS'),
      (v_line->>'unitPrice')::NUMERIC,
      (v_line->>'discountValue')::NUMERIC,
      COALESCE(v_line->>'discountType', 'FLAT'),
      (v_line->>'discountAmount')::NUMERIC,
      0,
      (v_line->>'lineTotal')::NUMERIC,
      COALESCE((v_line->>'purchasePriceSnapshot')::NUMERIC, 0)
    );

    IF NULLIF(v_line->>'itemId', '') IS NOT NULL THEN
      UPDATE items
      SET current_stock = current_stock - (v_line->>'qty')::NUMERIC,
          updated_at = NOW()
      WHERE id = (v_line->>'itemId')::UUID;
    END IF;
  END LOOP;

  IF v_party_id IS NOT NULL AND v_balance_due > 0 THEN
    UPDATE parties
    SET current_balance = current_balance + v_balance_due,
        updated_at = NOW()
    WHERE id = v_party_id;
  END IF;

  IF jsonb_array_length(v_split) > 0 THEN
    FOR v_split_item IN SELECT * FROM jsonb_array_elements(v_split)
    LOOP
      v_acct_amt := (v_split_item->>'amount')::NUMERIC;
      v_acct_type := CASE
        WHEN UPPER(v_split_item->>'mode') IN ('PHONEPE', 'UPI', 'GPAY') THEN 'UPI'
        WHEN UPPER(v_split_item->>'mode') IN ('CARD', 'BANK') THEN 'BANK'
        ELSE 'CASH'
      END;
      IF v_acct_amt > 0 AND UPPER(v_split_item->>'mode') <> 'CREDIT' THEN
        UPDATE cash_accounts SET balance = balance + v_acct_amt
        WHERE id = (SELECT id FROM cash_accounts WHERE account_type = v_acct_type LIMIT 1);
      END IF;
    END LOOP;
  ELSIF v_received > 0 AND UPPER(COALESCE(payload->>'paymentMode', 'CASH')) <> 'CREDIT' THEN
    v_acct_type := CASE
      WHEN UPPER(payload->>'paymentMode') IN ('PHONEPE', 'UPI', 'GPAY') THEN 'UPI'
      WHEN UPPER(payload->>'paymentMode') IN ('CARD', 'BANK') THEN 'BANK'
      ELSE 'CASH'
    END;
    UPDATE cash_accounts SET balance = balance + LEAST(v_received, v_net_total)
    WHERE id = (SELECT id FROM cash_accounts WHERE account_type = v_acct_type LIMIT 1);
  END IF;

  RETURN jsonb_build_object('id', v_sale_id, 'invoiceNo', v_invoice_no);
END;
$$;

-- Transactional RPC: Create Purchase atomically
CREATE OR REPLACE FUNCTION create_purchase_tx(payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
AS $$
DECLARE
  v_purchase_id UUID;
  v_purchase_no TEXT;
  v_next_no INTEGER;
  v_line JSONB;
  v_party_id UUID;
  v_total NUMERIC(12,2);
  v_paid NUMERIC(12,2);
  v_balance NUMERIC(12,2);
  v_acct_type TEXT;
BEGIN
  SELECT next_purchase_no INTO v_next_no FROM shop_settings WHERE id = 1 FOR UPDATE;
  v_purchase_no := COALESCE(NULLIF(payload->>'purchaseNo', ''), 'PUR-' || v_next_no::TEXT);
  IF payload->>'purchaseNo' IS NULL OR payload->>'purchaseNo' = '' THEN
    UPDATE shop_settings SET next_purchase_no = v_next_no + 1, updated_at = NOW() WHERE id = 1;
  END IF;

  v_party_id := NULLIF(payload->>'partyId', '')::UUID;
  v_total := (payload->>'totalAmount')::NUMERIC;
  v_paid := (payload->>'amountPaid')::NUMERIC;
  v_balance := GREATEST(0, v_total - v_paid);

  INSERT INTO purchases (
    purchase_no, supplier_bill_no, purchase_date, party_id, supplier_name,
    total_amount, amount_paid, balance_due, payment_mode, notes
  ) VALUES (
    v_purchase_no,
    COALESCE(payload->>'supplierBillNo', ''),
    COALESCE((payload->>'purchaseDate')::TIMESTAMPTZ, NOW()),
    v_party_id,
    COALESCE(payload->>'supplierName', 'Supplier'),
    v_total,
    v_paid,
    v_balance,
    COALESCE(payload->>'paymentMode', 'CASH'),
    COALESCE(payload->>'notes', '')
  ) RETURNING id INTO v_purchase_id;

  FOR v_line IN SELECT * FROM jsonb_array_elements(payload->'items')
  LOOP
    INSERT INTO purchase_items (
      purchase_id, item_id, barcode, item_name, size_range, qty, unit,
      purchase_rate, retail_price_snapshot, wholesale_price_snapshot, line_total
    ) VALUES (
      v_purchase_id,
      NULLIF(v_line->>'itemId', '')::UUID,
      v_line->>'barcode',
      v_line->>'itemName',
      COALESCE(v_line->>'sizeRange', ''),
      (v_line->>'qty')::NUMERIC,
      COALESCE(v_line->>'unit', 'PCS'),
      (v_line->>'purchaseRate')::NUMERIC,
      COALESCE((v_line->>'retailPriceSnapshot')::NUMERIC, 0),
      COALESCE((v_line->>'wholesalePriceSnapshot')::NUMERIC, 0),
      (v_line->>'lineTotal')::NUMERIC
    );

    IF NULLIF(v_line->>'itemId', '') IS NOT NULL THEN
      UPDATE items
      SET current_stock = current_stock + (v_line->>'qty')::NUMERIC,
          purchase_price = (v_line->>'purchaseRate')::NUMERIC,
          retail_price = CASE WHEN COALESCE((v_line->>'retailPriceSnapshot')::NUMERIC, 0) > 0
                              THEN (v_line->>'retailPriceSnapshot')::NUMERIC ELSE retail_price END,
          wholesale_price = CASE WHEN COALESCE((v_line->>'wholesalePriceSnapshot')::NUMERIC, 0) > 0
                                 THEN (v_line->>'wholesalePriceSnapshot')::NUMERIC ELSE wholesale_price END,
          updated_at = NOW()
      WHERE id = (v_line->>'itemId')::UUID;
    END IF;
  END LOOP;

  IF v_party_id IS NOT NULL AND v_balance > 0 THEN
    UPDATE parties
    SET current_balance = current_balance - v_balance,
        updated_at = NOW()
    WHERE id = v_party_id;
  END IF;

  IF v_paid > 0 AND UPPER(COALESCE(payload->>'paymentMode', 'CASH')) <> 'CREDIT' THEN
    v_acct_type := CASE
      WHEN UPPER(payload->>'paymentMode') IN ('PHONEPE', 'UPI', 'GPAY') THEN 'UPI'
      WHEN UPPER(payload->>'paymentMode') IN ('CARD', 'BANK') THEN 'BANK'
      ELSE 'CASH'
    END;
    UPDATE cash_accounts SET balance = balance - v_paid
    WHERE id = (SELECT id FROM cash_accounts WHERE account_type = v_acct_type LIMIT 1);
  END IF;

  RETURN jsonb_build_object('id', v_purchase_id, 'purchaseNo', v_purchase_no);
END;
$$;
