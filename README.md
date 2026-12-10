# Cradlewell — interactive mobile demo

A mobile-first, fully clickable prototype of the Cradlewell customer app. It covers the schedule, care team, professional profiles, service eligibility, consultation and nursing booking, simulated payment, receipts and notifications. On its own it runs on fixed demo data with no backend. With MySQL running, it saves bookings to the database and an **admin dashboard** manages nurses, experts, availability and backup nurses.

## Run

```bash
npm install      # dev-only: htm/preact, Inter font, Lucide icons (copied into vendor/ by `npm run vendor`)
npm start        # http://localhost:5173  (open in a phone-sized browser window)
npm run dev      # the same, restarting whenever a file changes (this also signs the dashboard out)
```

## Admin dashboard (MySQL)

```bash
npm run db       # terminal 1: private MySQL on 127.0.0.1:3307 (data in %LOCALAPPDATA%Cradlewellmysql-data)
npm start        # terminal 2: app http://localhost:5173  ·  dashboard http://localhost:5173/admin
```

- On first start the server creates the `cradlewell` database, its tables and the demo data. Sign in with `ADMIN_EMAIL` and `ADMIN_PASSWORD` from `.env.local`. That file is not committed; if the password is missing, a random one is created there.
- To use another MySQL server, set `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD` and `MYSQL_DATABASE` in `.env.local`.
- `npm run db:reset` deletes the database. The next `npm start` loads the demo data again.
- **Overview:** today's sessions and home visits, items that need action (absent nurses, replacement requests, enquiries, care ending soon, reschedules), and charts.
- **Nurse availability:** a 14-day board. Booked days are blocked automatically, and the database refuses to book a nurse twice on one day. Click a day to mark a nurse absent. The dashboard lists every nurse, free ones first (nurses work anywhere in Bengaluru), and you can send one or use **Auto-assign all**. The family is notified in the app.
- **Expert calendar:** a demo calendar with working days and slot times. Each expert has a Cal.com link field ready for the later Cal.com sync.
- **Nurses & experts:** add or edit with a profile photo and every field the app shows. Changes reach the app within a few seconds. A nurse signs in to the same app as families: when an account's email **and** mobile number both match a nurse saved here, she sees her visits and checks in and out with the family's PIN. No two nurses can share an email or mobile number.
- **Bookings, Payments:** every booking, including those made in the app.

The app syncs when the server is reachable. `npm run app` points the Expo build at this PC's server over Wi-Fi. Without the server, the app falls back to its offline demo data.

There is no build step. The browser loads plain ES modules from `src/`, and `vendor/` and `assets/fonts/` are already committed. `npm install` is only needed to re-vendor them.

## Open on a phone (Expo Go)

`mobile/` is an Expo app. The whole demo (screens, data, photos, font) is bundled into `mobile/webapp.js`, so it runs inside Expo Go with no web server and no browser.

**Same Wi-Fi (local):**

```bash
npm run app
```

This builds the demo into the Expo app, prints an Expo Go QR code (also saved as `qr/expo-go.png`) and starts Expo. Scan it with Expo Go on Android, or with the Camera app on iPhone. Press Ctrl+C to stop. `npm run app:tunnel` uses an Expo tunnel instead, on networks whose DNS allows `*.exp.direct` / `*.on.expo.app`.

**Public link (any network, works when the PC is off):** publish with EAS Update. You need a free Expo account.

```bash
cd mobile
npx eas-cli@latest login
npx eas-cli@latest init
npx eas-cli@latest update:configure
cd ..
```

You only need these steps the first time. After that, publish each change with `npm run publish:expo`. Open the update on expo.dev and scan its QR code with Expo Go.

## Test

```bash
npm test                      # logic tests (eligibility, dates, nurse availability, bookings, backup nurses)
node scripts/e2e.mjs [dir]    # 225-check app walkthrough in headless Chrome (server must be running)
npm run test:admin [dir]      # 54-check dashboard walkthrough
npm run test:security         # server checks: sign-in, other families' data, prices, Cal.com, PINs
npm run test:auth             # sign-in and nurse check-in walkthrough in the browser
```

The last four change data. Run them against a test server and a fresh test database, never the live one (admin first):

```bash
MYSQL_DATABASE=cradlewell_test npm run db:reset
CRADLEWELL_FIXED_CLOCK=1 CRADLEWELL_GOOGLE_TEST=1 CRADLEWELL_MAIL_TEST=1 CRADLEWELL_CAL_TEST_URL=http://localhost:5197/v2 MYSQL_DATABASE=cradlewell_test PORT=5198 node server.mjs
BASE=http://localhost:5198/ npm run test:admin   # then test:security, test:auth, node scripts/e2e.mjs
```

## Demo controls (Profile → Demo tools)

- **Demo clock.** Fixed at Thu 3 Dec 2026, 3:52 PM IST. Presets and ±10 min let you test the Join window (opens 10 minutes before a session) and the Completed state.
- **Reset Demo Data.** Restores the seeded customer Priya Sharma (CW-C-0001).
- **Start as a new customer.** Shows the empty states and recommendations.

Demo data persists in `localStorage` under its own key (`cradlewell:demo:v1`), separate from any live data.

## Photos (must be provided)

Profile photos load from `assets/profiles/expert-001.jpg` … `expert-009.jpg` and `nurse-001.jpg` … `nurse-007.jpg`, and the Home photos from `assets/home/` (`hero.jpg`, `pregnancy.jpg`, `postpartum.jpg`, `nursing.jpg`; a missing one shows a soft placeholder). Replace them with licensed or real staff photos before publishing; a missing profile photo falls back to initials. Every profile is labelled "Sample profile".

## Where things live

| Path | What |
|---|---|
| `src/config.js` | Demo mode, demo clock, join window, reservation time, support channel, shift timings |
| `src/data/*.js` | Fixed datasets (JSON content): professionals, nurses, services, eligibility rules, prices and packages |
| `src/lib/` | Pure logic: dates (IST), eligibility, expert slots, nurse availability, bookings, seed data |
| `src/ui/` | Screens and components (Preact + htm) |
| `src/store.js`, `src/lib/sync.js` | State, local persistence and optional sync with the server |
| `src/lib/cover.js` | Backup and replacement nurse matching (shared by the server and the tests) |
| `server/` | MySQL schema and demo data (`db.mjs`), data access (`repo.mjs`), REST API (`api.mjs`) |
| `admin/` | Admin dashboard (Preact + htm, no build step) |
| `scripts/mysql.mjs` | Starts the private development MySQL server |

## Production notes

The demo deliberately simplifies the following. Replace each before going live:

- **Backend.** Families sign in with their mobile number and an SMS code (or Google), see only their own data, and every booking, price and payment is checked on the server. Before going live: run behind HTTPS, and set `TRUST_PROXY=1` in `.env.local` when a proxy (nginx, Caddy) handles HTTPS, or all visitors share one sign-in and SMS-code limit.
- **SMS codes (MSG91).** Put `MSG91_AUTH_KEY` and `MSG91_TEMPLATE_ID` in `.env.local`. The template is your DLT-approved OTP message with `##OTP##` where the code goes. Until then, `CRADLEWELL_SMS_CONSOLE=1` in `.env.local` prints each code in the server's window, so you can try sign-in on this computer (never use it on a public server). Also give each staff member their own dashboard login instead of the shared password.
- **Payments (Razorpay).** Put `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` in `.env.local` (Test mode keys `rzp_test_…` first, Live `rzp_live_…` at launch). Without them, payments stay simulated. The server prices every booking, creates the Razorpay order, checks Checkout's signature and the payment with Razorpay, then books; if the booking cannot be made, the payment is refunded at once, and every 10 minutes a sweep refunds payments whose booking never came (e.g. the app was closed while paying). Tests use a local stand-in: see `scripts/pay-e2e.mjs`.
- **Cal.com.** An expert with a Cal.com link is booked on their real Cal.com calendar after payment; others use the app's demo calendar.
- **Payments.** Integrate a payment gateway and confirm bookings only from a verified webhook. Demo payments are simulated and collect nothing.
- **Nurse availability.** Use real shift timestamps instead of whole-day blocking. Make reservations atomic with expiry, and require assignment approval before confirming.
- **Meetings.** Generate Google Meet links through Google Calendar. The demo uses the Meet homepage as a labelled test link.
- **Notifications.** Use push notifications. Set `DEMO_MODE = false` in `src/config.js` to switch to the real clock and hide demo-only packages.
