<div align="center">

<img src="docs/images/vastradesk-hero.svg" alt="VastraDesk POS Hero Banner" width="100%" />

<br />

<p>
  <strong>Wholesale &amp; Retail Apparel POS, Size-Range Inventory, Party Khata &amp; 203 DPI Thermal Tag Studio</strong>
</p>

<p>
  <a href="#core-features">Features</a> •
  <a href="#screenshots-tour">Screenshots</a> •
  <a href="#architecture">Architecture</a> •
  <a href="#engineering-highlights">Engineering</a> •
  <a href="#keyboard-shortcuts">Shortcuts</a> •
  <a href="#quick-start">Quick Start</a>
</p>

<p>
  <img src="https://img.shields.io/badge/React-19-149eca?style=flat-square&logo=react&logoColor=white" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5.7-3178c6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Tailwind_CSS-v4-06b6d4?style=flat-square&logo=tailwindcss&logoColor=white" alt="Tailwind CSS v4" />
  <img src="https://img.shields.io/badge/Supabase-PostgreSQL_%2B_RLS-3ecf8e?style=flat-square&logo=supabase&logoColor=white" alt="Supabase" />
  <img src="https://img.shields.io/badge/PWA-Offline_%2B_Mobile-5a0fc8?style=flat-square&logo=pwa&logoColor=white" alt="PWA Ready" />
  <img src="https://img.shields.io/badge/Vitest-Tested-6e9f18?style=flat-square&logo=vitest&logoColor=white" alt="Vitest" />
  <img src="https://img.shields.io/badge/License-MIT-slate?style=flat-square" alt="MIT License" />
</p>

</div>

---

**VastraDesk POS** is a production-oriented **garment retail &amp; wholesale billing system** engineered as both a fast Windows counter application and a 24/7 cloud-synced Mobile PWA. Built around real textile counter ergonomics, it pairs sub-second keyboard billing (`Alt+Z`, `F2`–`F11`, `Ctrl+T/W/P/M`) with a **2-up 50×38mm thermal barcode Tag Studio** (`TSPL-EZ` + Windows driver printing), guided **48-hour exchanges**, **Vyapar Excel batch migration**, and **dual-mode WhatsApp invoice delivery**.

---

<h2 id="screenshots-tour">📸 Product Tour</h2>

### Executive Dashboard &amp; Live Store Pulse
> Real-time revenue chart, receivable/payable khata metrics, stock valuation, WhatsApp link status, mobile QR sync badge, and 4" tag print queue — running seamlessly in **Local Mode** or **24/7 Cloud Sync**.

<p align="center">
  <img src="docs/screenshots/vastradesk-dashboard.png" alt="VastraDesk POS Dashboard showing revenue chart, stock valuation, tag queue, and recent bills" width="100%" />
</p>

---

### Desktop Counter POS vs. Mobile Synced PWA
> Multi-tab parallel billing (`Ctrl+T` / `Ctrl+W`) with USB barcode scanning on PC and a clean stacked touch layout on mobile. Looking up a wholesale party's mobile (`F11`) automatically flips non-overridden cart lines from Retail to Wholesale pricing.

<table>
  <tr>
    <td width="72%" valign="top">
      <img src="docs/screenshots/vastradesk-pos-counter.png" alt="Desktop Counter POS with multi-tab cart, line discounts, and keyboard shortcuts" width="100%" />
      <p align="center"><sub><b>Desktop Counter Workspace</b> — Multi-tab bills, barcode search, auto discounts &amp; one-key checkout</sub></p>
    </td>
    <td width="28%" valign="top">
      <img src="docs/screenshots/vastradesk-mobile-pos.png" alt="Responsive Mobile PWA Counter POS view" width="100%" />
      <p align="center"><sub><b>Mobile PWA</b> — Synced counter billing on phone</sub></p>
    </td>
  </tr>
</table>

---

### Core Workflows Side-by-Side

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/vastradesk-tag-studio.png" alt="4-inch Tag Studio showing 2-Up 50x38mm barcode labels and TSC TE244 calibration" width="100%" />
      <p><b>🏷️ 4" Tag Studio (2-Up 50×38mm · 203 DPI)</b><br />
      <sub>Live <code>JsBarcode</code> Code-128 preview, editable policy lines, mm/dot offset calibration, and one-click toggle between Windows Driver HTML and Raw <code>TSPL-EZ</code> spooling.</sub></p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/vastradesk-items-stock-adjust.png" alt="Items catalog and Stock Adjustment modal" width="100%" />
      <p><b>📦 Size-Range Inventory &amp; Instant Stock Adjust</b><br />
      <sub>Tracks garment size runs (<code>22-32</code>, <code>34-38</code>, <code>M-XXL</code>, <code>LXL</code>), cost-coded SKUs, and a fast per-item Add/Reduce Stock modal without creating dummy bills.</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/vastradesk-sales-receipt.png" alt="Sale Invoices defaulting to Today with Thermal Receipt Preview modal open" width="100%" />
      <p><b>🧾 Today-First Sale Invoices &amp; Receipt Drawer</b><br />
      <sub>Opens directly to today's bills for fast counter verification with instant 80mm/57-char thermal receipt preview, PNG invoice export, WhatsApp resend, and one-click Edit/Delete.</sub></p>
    </td>
    <td width="50%" valign="top">
      <br />
      <p><b>🔄 Built-in Safeguards Across Every Screen</b></p>
      <ul>
        <li><b>48h Garment Exchange:</b> Returnable-line validation prevents returning more garments than originally billed while computing net balance adjustments cleanly.</li>
        <li><b>Party Khata Ledger:</b> Tracks Cash Drawer, PhonePe / UPI, and Bank splits alongside customer credit balances and Payment In / Out receipts.</li>
        <li><b>Vyapar Migration Engine:</b> Streaming Excel (<code>xlsx</code>) parser handles thousands of historical invoices and parties in seconds via chunked Supabase upserts.</li>
        <li><b>Security &amp; Offline Resilience:</b> Authenticated PostgreSQL Row Level Security (RLS), optional Shop PIN screen lock, and automatic offline queue replay on reconnect.</li>
      </ul>
    </td>
  </tr>
</table>

---

<h2 id="core-features">✨ Core Capabilities</h2>

| Module | What It Delivers |
| :--- | :--- |
| **Counter POS (`Alt+Z`)** | Parallel multi-tab billing (`Ctrl+T` / `Ctrl+W`), barcode/size/name instant search, **auto wholesale price switching** on wholesale party selection (`F11`), `Enter` walk-in customer quick-add, split/partial credit (`Ctrl+M`), and edit/delete ledger reversal. |
| **Garment Catalog &amp; Stock** | Size-range SKU model (`M-XXL`, `34-38`, `22-32`, `FREE SIZE`), auto cost-encoded barcodes, per-item Add/Reduce Stock modal, low-stock alerts, and CSV/Excel import + export. |
| **4" Barcode Tag Studio** | Queues tags directly from Purchase Bills or Items; renders crisp **2-up 50×38mm** hangtags via `jsbarcode` (Code 128 + MRP + Size + underlined exchange policy) supporting Windows Drivers &amp; **Raw `TSPL-EZ`** on TSC TE244 printers. |
| **Exchanges &amp; Party Khata** | Guided 48h exchange workflow tracking already-returned lines, automated Cash/UPI/Bank account balances, customer/supplier ledger statements, Daybook, and item-wise profit reports. |
| **Smart WhatsApp Bills** | Supports **Official Meta WhatsApp Business Cloud API** (`CLOUD_API` utility templates) and a **rate-paced local QR Bridge** (`@whiskeysockets/baileys`) with number registration checks, rendered invoice PNG attachment, and `wa.me` fallback. |
| **24/7 Cloud Sync + PWA** | Zero-config `localStorage` mode out of the box, or connect **Supabase PostgreSQL** (`001`–`003` migrations) with authenticated RLS, `<2s` Realtime updates, QR Mobile Pairing, Shop PIN lock, and local offline mutation queuing. |

---

<h2 id="architecture">🏗️ Architecture</h2>

```mermaid
flowchart LR
  subgraph Client["Desktop Counter & Mobile PWA (React 19 + Vite + Tailwind v4)"]
    UI["Counter POS · Items · Tag Studio · Sales · Khata"]
    Ledger["Pure Ledger Engine (saleLedger.ts) & Offline Queue"]
    UI <--> Ledger
  end

  subgraph Cloud["Supabase Cloud (Optional 24/7 Sync Mode)"]
    Auth["Supabase Auth + Shop PIN"]
    PG["PostgreSQL + RLS Policies<br/>Atomic RPCs (create_sale_tx / create_purchase_tx)"]
    RT["Realtime WebSocket Broadcast"]
    Auth --> PG --> RT
  end

  subgraph Bridge["Local Windows Hardware Bridge (127.0.0.1:17440)"]
    NodeBridge["server/printBridge.mjs"]
    Printer["winspool.Drv<br/>Raw TSPL-EZ / 80mm Receipt"]
    WA["Baileys QR Session<br/>Rate-Paced PNG Dispatch"]
    NodeBridge --> Printer
    NodeBridge --> WA
  end

  Ledger <-->|"Batched REST / RPC + Echo Guard"| PG
  RT -->|"Debounced Sync (Non-blocking)"| Client
  UI -->|"Local HTTP"| NodeBridge
  UI -->|"Graph API (Optional)"| MetaCloud["Meta WhatsApp Cloud API"]
```

---

<h2 id="engineering-highlights">⚡ Engineering Highlights</h2>

Designed for real retail scale (`10,000+` historical invoices &amp; `5,000+` customer accounts) without UI stutters:

- **Zero-Reload Mutation Pipeline ([`src/lib/saleLedger.ts`](src/lib/saleLedger.ts), [`src/App.tsx`](src/App.tsx)):** Saving, editing, or deleting a bill executes the minimal database transaction and updates React state via immutable shallow-cloned ledger helpers (`withCreatedSale`, `withUpdatedSale`, `withDeletedSale`, `withRecordedPayment`) in under `1ms` — eliminating redundant full-snapshot cloud reloads and suppressing self-triggered Realtime echoes for `3.5s`.
- **Batched Net-Delta PostgreSQL Writes ([`src/lib/db.ts`](src/lib/db.ts)):** Replaced sequential per-line item/party/cash round-trips inside `deleteSale`, `updateSale`, and `recordPayment` with aggregated net-delta maps (skipping untouched SKUs/balances) + `.in(...)` batch reads + `Promise.all` parallel writes, alongside 4-wave parallel pagination (`fetchAllRows`).
- **Non-Blocking POS Checkout ([`src/components/PosScreen.tsx`](src/components/PosScreen.tsx)):** Clears the active bill tab immediately after database commit while receipt printing and WhatsApp PNG generation/sending run asynchronously with toast/retry alerts.
- **O(S) Exchange Indexing &amp; Paginated Views ([`src/components/SalesPage.tsx`](src/components/SalesPage.tsx), [`src/components/PartiesPage.tsx`](src/components/PartiesPage.tsx)):** Replaced `O(N²)` per-row exchange lookups with a pre-computed `Map`, added 60-row pagination / progressive loading, capped offline `localStorage` fallback serialization (`600` sales / `300` purchases / `400` payments), and defaulted Sale Invoices to **Today** when navigating back from POS.

---

<h2 id="keyboard-shortcuts">⌨️ Counter Keyboard Shortcuts</h2>

| Shortcut | Action | Scope |
| :--- | :--- | :--- |
| `Alt + Z` | Toggle between **Counter POS** and **Dashboard** | Global |
| `Ctrl + T` / `Ctrl + W` | Open **New Bill Tab** / Close active tab | Counter POS |
| `Ctrl + P` | **Save &amp; Print** Thermal Receipt (+ WhatsApp dispatch) | Counter POS |
| `Ctrl + M` | Open **Split / Credit Payment** modal | Counter POS |
| `F2` | **Change Quantity** of selected line | Counter POS |
| `F3` | Apply **Item Discount** (`%` or `₹`) | Counter POS |
| `F4` | **Remove Selected Item** from cart | Counter POS |
| `F9` | Apply **Bill-Level Discount** | Counter POS |
| `F11` | Jump to **Party Mobile / Name** search (auto-applies Wholesale pricing) | Counter POS |

---

<h2 id="quick-start">🚀 Quick Start</h2>

### 1. Install, Test &amp; Build

```bash
npm install
npm test        # Runs Vitest unit suite (calculations, exchange, ledger, print layouts, sync, import)
npm run build   # TypeScript check + production PWA bundle
```

### 2. Run Locally (Local Mode or Desktop Counter + Hardware Bridge)

```bash
# Starts Vite dev server (:5173) + local thermal print & WhatsApp bridge (127.0.0.1:17440)
npm run shop:desktop
```

<details>
<summary><b>Windows Desktop Wrapper &amp; Electron Scripts</b></summary>

- Run `npm run electron:dev` or `npm run electron:start` to launch inside the bundled Electron desktop frame (`electron/main.cjs`).
- On Windows, `scripts/Setup-Desktop-And-AutoStart.bat` creates Desktop &amp; Start Menu shortcuts using the standalone Edge/Chrome app-mode launcher (`scripts/KstLauncher.cs` / `launch-vastradesk.bat`).

</details>

### 3. Optional 24/7 Cloud Sync Setup (Supabase + Vercel)

1. Create a project on [supabase.com](https://supabase.com) and run the SQL migrations **in order** inside **Supabase SQL Editor**:
   - `supabase/migrations/001_init.sql` — Schema, stock/ledger triggers, `create_sale_tx` &amp; `create_purchase_tx` atomic RPCs
   - `supabase/migrations/002_realtime_mobile_sync.sql` — Multi-device heartbeats (`sync_devices`) &amp; Realtime publication
   - `supabase/migrations/003_auth_rls_security.sql` — Authenticated Row Level Security policies &amp; role grants
2. Create your shop sign-in account under **Authentication → Users** (or register in-app).
3. Deploy the frontend to Vercel (SPA rewrite configured in `vercel.json`) or open **Mobile Sync** inside VastraDesk POS to enter your **Supabase URL + Anon/Publishable Key** and scan the generated QR code from your phone to install the synced PWA.

---

<details>
<summary><b>📁 Project Structure</b></summary>

```text
VastraDesk-POS/
├── docs/
│   ├── images/vastradesk-hero.svg      # Vector README hero banner
│   └── screenshots/                    # Desktop & mobile UI walkthrough PNGs
├── electron/                           # Electron main/preload shell
├── public/                             # PWA icons & manifest assets
├── scripts/                            # Windows launcher & setup utilities
├── server/
│   └── printBridge.mjs                 # Local HTTP bridge: raw TSPL-EZ (winspool.Drv) & Baileys WA
├── src/
│   ├── components/                     # PosScreen, Dashboard, SalesPage, ItemsPage, TagStudioPage, etc.
│   ├── hooks/                          # PWA install & online-status hooks
│   └── lib/                            # calculations, saleLedger, db, cloudSync, printLayouts, vyaparImport
├── supabase/migrations/                # Ordered PostgreSQL SQL migrations (001–003)
└── package.json
```

</details>

---

## 🛠️ Tech Stack

- **Frontend:** React 19, TypeScript, Tailwind CSS v4, Vite 6, `vite-plugin-pwa`, Lucide Icons
- **Labeling, Documents &amp; Excel:** `jsbarcode` (Code 128), HTML5 Canvas (`invoiceImage.ts`), SheetJS (`xlsx`), `qrcode`
- **Cloud Backend &amp; Sync:** Supabase Auth, PostgreSQL PL/pgSQL RPCs, Row Level Security, Realtime WebSockets
- **Hardware &amp; Messaging Bridge:** Node.js local bridge (`127.0.0.1:17440`), Windows `winspool.Drv` raw spooling (`TSPL-EZ`), Baileys v7 &amp; Meta Cloud API
- **Testing:** Vitest (`npm test`)

---

## 📄 License

Licensed under the [MIT License](LICENSE).
