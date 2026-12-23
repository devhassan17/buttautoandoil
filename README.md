# Butt Auto & Oil — Barcode POS & Inventory Management System

Production-ready, mobile-responsive Point of Sale (POS), barcode sticker printing, thermal receipt, and inventory management system built for **Butt Auto & Oil** (Lahore, Pakistan).

- **Currency:** PKR (`Rs.`) stored as integer minor units (`paisa`) — zero floating-point financial math.
- **Timezone:** `Asia/Karachi` (PKT, UTC+5).
- **Stack:** Next.js 15 (App Router, TypeScript), Tailwind CSS, shadcn/ui-style Radix primitives, Supabase PostgreSQL + Auth + RLS, IndexedDB (`idb`), PWA Service Worker, Zod, React Hook Form, `jsbarcode` (Code 128), `jspdf` (print-ready A4 sticker PDFs).

---

## Folder Structure

```text
├── public/
│   ├── icons/                      # PWA app icons
│   ├── manifest.webmanifest        # Installable desktop/mobile PWA manifest
│   └── sw.js                       # Offline app shell service worker
├── src/
│   ├── app/
│   │   ├── api/health/route.ts     # Health check endpoint
│   │   ├── barcodes/page.tsx       # Code 128 label designer & A4 PDF export
│   │   ├── customers/page.tsx      # Customers & immutable credit receivable ledger
│   │   ├── inventory/page.tsx      # Receive supplier stock & immutable stock ledger
│   │   ├── login/page.tsx          # Supabase Auth sign-in
│   │   ├── pos/page.tsx            # Fast USB-scanner POS checkout & receipts
│   │   ├── products/page.tsx       # Product CRUD, CSV import/export, adjustments
│   │   ├── reports/page.tsx        # Sales, COGS, gross profit, refunds & CSV export
│   │   ├── settings/page.tsx       # Shop branding, receipt width, permissions, backup
│   │   ├── suppliers/page.tsx      # Distributors & payable ledger
│   │   ├── sync/page.tsx           # Offline queue & conflict review console
│   │   ├── globals.css             # Brand theme + @media print thermal/label rules
│   │   ├── layout.tsx              # Root layout, fonts, AppProvider, Toaster
│   │   └── page.tsx                # Live KPI Dashboard
│   ├── components/
│   │   ├── barcode/                # Code128Barcode SVG component
│   │   ├── layout/                 # Responsive AppShell (sidebar + top bar)
│   │   ├── providers/              # AppProvider (auth, cache, online/offline sync)
│   │   ├── receipt/                # 58mm & 80mm ThermalReceipt template
│   │   └── ui/                     # Reusable accessible UI primitives
│   ├── lib/
│   │   ├── barcode-pdf.ts          # Physical-mm A4 Code 128 PDF exporter
│   │   ├── demo-engine.ts          # Pure business-logic engine (matches SQL RPCs)
│   │   ├── demo-seed.ts            # Starter automotive oil catalog for demo/tests
│   │   ├── money.ts                # Exact integer paisa math & weighted-avg cost
│   │   ├── offline-db.ts           # IndexedDB product cache & offline sale queue
│   │   ├── repository.ts           # Unified Supabase / Demo data repository
│   │   ├── supabase/               # Browser, server, middleware & env clients
│   │   ├── timezone.ts             # Asia/Karachi (PKT) formatters
│   │   ├── utils.ts                # Barcode generator, CSV export, idempotency keys
│   │   └── validators.ts           # Zod schemas
│   └── types/
│       └── database.ts             # Strict TypeScript domain types
├── supabase/migrations/
│   ├── 001_initial_schema.sql      # Normalized PostgreSQL schema + immutability guards
│   ├── 002_functions_and_rls.sql   # Atomic SECURITY DEFINER RPCs + RLS policies
│   └── 003_seed_dev_data.sql       # Optional automotive catalog starter seed
└── tests/
    ├── unit/                       # Vitest unit & integration tests
    └── e2e/                        # Playwright POS checkout E2E tests
```

---

## Local Development

```bash
npm install
cp .env.example .env.local
npm run dev
```

When Supabase env vars are **not** yet configured, the app runs safely in **Local Demo Mode** (persisted in `localStorage`) with a sidebar Owner/Cashier toggle so you can verify every screen and workflow immediately.

### Build, Lint, Typecheck & Test Commands

```bash
npm run typecheck     # Strict TypeScript check
npm run lint          # ESLint
npm run build         # Production Next.js build
npm test              # Vitest unit & checkout integration tests
npm run test:e2e      # Playwright principal POS workflow test
```

---

## Environment Variables

| Variable | Scope | Description |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Client + Server | Your Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Client + Server | Supabase public anon key (safe with RLS) |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server only** | Optional — NEVER add `NEXT_PUBLIC_` prefix |
| `NEXT_PUBLIC_APP_URL` | Client + Server | Deployed Vercel URL |
| `NEXT_PUBLIC_DEMO_MODE` | Client + Server | Set to `false` in production |

---

## Supabase Database Setup

1. Create a new project at [supabase.com](https://supabase.com).
2. Open **SQL Editor** and run the migrations in exact order:
   1. `supabase/migrations/001_initial_schema.sql`
   2. `supabase/migrations/002_functions_and_rls.sql`
   3. *(Optional starter catalog)* `supabase/migrations/003_seed_dev_data.sql`
3. **First Admin / Owner Setup** (no hardcoded credentials):
   - Go to **Authentication → Users → Add User** and create your owner account (e.g., `owner@buttautoandoil.pk`).
   - Run this SQL in the SQL Editor to promote that user to `owner`:
     ```sql
     UPDATE public.profiles
     SET role = 'owner', is_active = true
     WHERE email = 'owner@buttautoandoil.pk';
     ```
   - All subsequent staff created in Auth default to `cashier` automatically via trigger.
4. Copy your Project URL and Anon Key into `.env.local` (and Vercel Environment Variables).

---

## Vercel Deployment

1. Push this repository to GitHub.
2. Import the project into [Vercel](https://vercel.com).
3. Framework preset: **Next.js** (default build command: `npm run build`).
4. Add environment variables from `.env.example` (set `NEXT_PUBLIC_DEMO_MODE=false`).
5. Deploy! Visit `/api/health` to confirm `"mode": "supabase"` and `"ok": true`.

---

## USB Barcode Scanner Setup & Testing

Standard USB HID barcode scanners (e.g., HoneyWell, Zebra, Sunlux, Symcode) work **plug-and-play** with no drivers:

1. Plug the scanner into your shop PC/laptop.
2. Confirm the scanner is configured in **USB HID Keyboard Wedge** mode with **Enter (`CR`/`LF`) suffix enabled** (this is the factory default on 99% of scanners).
3. Open `/pos` — the barcode input is automatically focused (press `F2` anytime to re-focus).
4. Scan any oil bottle label:
   - Exact barcode adds the item immediately to the cart.
   - Scanning the same item again increments its quantity.
   - Unknown barcodes show a clear alert without adding an incorrect item.
   - Scanning **never** accidentally completes checkout — only pressing **Complete Sale (`F4`)** finalizes a sale.

---

## Barcode PDF Export & External Printing Shop Instructions

You do **not** need a dedicated thermal barcode printer.

1. Open **Barcode Labels (`/barcodes`)**.
2. Select one or more products and specify sticker quantities.
3. Choose an A4 sheet preset (e.g., `3 × 8` = 24 labels/sheet for 1L–4L oil gallons, `4 × 10` for filters/small bottles) or customize width, height, margins, and gaps in millimeters.
4. Click **Export PDF**. The exported file stores exact Code 128 barcode values matching the database verbatim.
5. Send the PDF via WhatsApp/USB to your local printing shop in Lahore with these instructions:
   - Paper: **Matte white adhesive sticker sheet (A4)** (avoid glossy lamination, which reflects scanner lasers).
   - Print scaling: **100% / Actual Size** — **DO NOT** select "Fit to Page".
   - Always test-scan **one printed sticker** before ordering a large batch.
6. To reprint damaged stickers later, return to `/barcodes` — existing barcodes are reused without changing database values.

---

## Thermal Receipt Printing (58mm & 80mm)

1. Install your thermal printer's OS driver (Windows/macOS) and set the paper size in Printer Preferences to **58mm** or **80mm** roll width.
2. In **Settings (`/settings`)**, pick your shop's default paper width (`58mm` or `80mm`), address, phone, and footer message.
3. After completing a sale (or clicking **Reprint** in POS / Reports), click **Print Receipt**.
4. In the browser print dialog:
   - Destination: your thermal printer
   - Margins: **None**
   - Headers & Footers: **Unchecked**
   - Scale: **100%**
5. *Note on silent printing:* Web browsers always show a print dialog for security. True zero-click silent printing requires launching Chrome in `--kiosk-printing` mode on the shop counter PC or running a small local printing bridge (e.g., QZ Tray) or desktop wrapper.

---

## Offline Mode Limitations & Troubleshooting

- The app caches its shell via Service Worker (`public/sw.js`) and caches the active product/customer catalog in IndexedDB.
- When internet disconnects, POS checkout queues sales locally with unique `idempotency_key` IDs and preserves them across page reloads and browser restarts.
- **Safety guarantee:** Offline sales are **clearly labeled as pending locally** and are never claimed as saved on the server until confirmed.
- **Multi-device limitation:** Two devices operating offline simultaneously cannot share live stock counts. When connectivity returns, if a product's stock or price changed while offline, the transaction is **flagged as a Conflict** in **Offline Queue (`/sync`)** for manual owner review rather than silently overwriting inventory or discarding the sale.
- If a queued transaction stays stuck on `Failed`, check **Offline Queue (`/sync`)** to inspect the exact server error message and click **Sync Now** once resolved.

---

## Backup & Restore Procedures

- **Quick JSON Snapshot:** Owner can download a full JSON export anytime from **Settings → Export JSON Backup**.
- **PostgreSQL Backups (Production):** Enable automated daily backups in Supabase (**Project Settings → Database → Backups**), or run:
  ```bash
  pg_dump "$SUPABASE_DB_URL" --format=custom --file="butt_auto_oil_$(date +%F).dump"
  ```
- **Restore:**
  ```bash
  pg_restore --clean --if-exists --dbname="$SUPABASE_DB_URL" butt_auto_oil_YYYY-MM-DD.dump
  ```

