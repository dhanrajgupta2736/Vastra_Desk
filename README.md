# VastraDesk POS — Apparel Billing, Inventory, Khata & Thermal Tag Studio

A full-stack **Wholesale & Retail Garment POS, Inventory, Party Khata, and 203 DPI Thermal Label Studio** engineered as a fast desktop counter software + 24/7 cloud-synced Mobile PWA.

Designed with a dense, zero-clutter desktop ERP aesthetic, keyboard-first counter workflows (`F2`–`F12`, `Ctrl+T/W/P/M`, `Alt+Z`), atomic PostgreSQL transactions, direct raw `TSPL-EZ` + Windows driver printing, and dual-mode WhatsApp billing alerts.

---

## Core Capabilities

- **Keyboard-First Counter POS (`Alt+Z`):**
  - Multi-tab parallel billing (`Ctrl+T` / `Ctrl+W`) with USB barcode scanning.
  - **Mobile-Triggered Wholesale Pricing (`F11` / `F7`):** Looking up a wholesale party automatically switches cart pricing from Retail to Wholesale across all non-overridden rows.
  - Instant **`Enter` Quick Add** for walk-in phone numbers not yet in Party Ledger.
  - Split / Partial Credit (`Ctrl+M`), line/bill discounts (`F3` / `F9`), extra charges (`F8`), remarks (`F12`), and invoice editing.
- **Garment Catalog (`Size-Range` Model) & Excel Migration:**
  - Tracks apparel items using preset or custom size ranges (`22-32`, `34-38`, `M-XXL`, `FREE SIZE`).
  - Unique per-item **Cost-Coded SKU Barcodes** (`<2 random digits> + <purchase price> + <3 random digits>`), plus bulk Excel import & export (`xlsx`).
- **Built-in 2-Up 50×38mm Tag Studio (203 DPI Thermal Printers):**
  - Queues hangtag counts automatically when adding items or saving Purchase Bills.
  - Live `1×` & `2-Up` sticker preview rendered via `jsbarcode` (Code 128 + printed barcode number underneath + customizable policy lines).
  - Supports both **Windows Driver HTML printing** and **Raw TSPL-EZ spooler printing** (`winspool.Drv` via `server/printBridge.mjs`) with mm/dot calibration.
- **48-Hour Garment Exchange & Khata Ledger:**
  - Guided Exchange Modal supporting partial item returns, stock reversal, net difference settlement, and transaction audit links.
  - Automated Cash Drawer / UPI / Bank balances, Party Statements, Daybook Register, and Item-Wise Profit reports.
- **Smart WhatsApp Bill Delivery:**
  - Supports **Official Meta WhatsApp Business Cloud API** and a **rate-paced local QR Bridge** (`@whiskeysockets/baileys`) with `onWhatsApp` existence verification (skips unregistered numbers gracefully without errors), randomized typing cadence, 5-minute deduplication, daily limit tracking, and `wa.me` fallback.
- **24/7 Cloud Sync + Offline Queue (Supabase PostgreSQL):**
  - Works out-of-the-box in `localStorage` mode, or connects to Supabase PostgreSQL (`supabase/migrations/001`–`003`) with Row Level Security (`authenticated` policies), Supabase Realtime `<1s` sync, QR Desktop-to-Mobile pairing links (`#kst-pair=...`), Shop PIN lock, and automatic offline mutation replay.

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Tailwind CSS v4, Vite, `vite-plugin-pwa`, Lucide Icons, SheetJS (`xlsx`), `jsbarcode`, `qrcode`
- **Cloud Database & Realtime:** Supabase PostgreSQL (PL/pgSQL atomic RPCs `create_sale_tx` & `create_purchase_tx`, RLS, Realtime channels)
- **Desktop Hardware & WhatsApp Bridge:** Node.js `http` bridge (`127.0.0.1:17440`), `winspool.Drv` raw TSPL printer spooling, Baileys v7
- **Testing:** Vitest (`npm test`)

---

## Quick Start

### 1. Install & Test
```bash
npm install
npm test
npm run build
```

### 2. Run Locally (Local Mode or Desktop Counter Window)
```bash
# Dev server + local thermal printer & WhatsApp bridge
npm run shop:desktop
```
On Windows, run `scripts\Setup-Desktop-And-AutoStart.bat` to create Desktop & Start Menu shortcuts (or double-click `launch-vastradesk.bat`).

### 3. Optional 24/7 Cloud Sync Setup (Supabase + Vercel)
1. Create a free project at [supabase.com](https://supabase.com) and execute the SQL migrations in order inside **Supabase SQL Editor**:
   - `supabase/migrations/001_init.sql`
   - `supabase/migrations/002_realtime_mobile_sync.sql`
   - `supabase/migrations/003_auth_rls_security.sql`
2. Create an authenticated user in **Authentication → Users** (or sign up in-app).
3. Open **Mobile Sync** in VastraDesk POS, enter your Supabase URL + Anon Key (or set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`), sign in, and scan the generated QR code from your mobile browser to install the synced PWA.

---

## License

MIT
