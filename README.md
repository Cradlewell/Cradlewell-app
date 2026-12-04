# Cradlewell — interactive mobile demo

A mobile-first, fully clickable prototype of the Cradlewell customer app. It covers the schedule, care team, professional profiles, service eligibility, consultation and nursing booking, simulated payment, receipts and notifications. On its own it runs on fixed demo data with no backend. With MySQL running, it saves bookings to the database and an **admin dashboard** manages nurses, experts, availability and backup nurses.

## Run

```bash
npm install      # dev-only: htm/preact, Inter font, Lucide icons (copied into vendor/ by `npm run vendor`)
npm start        # http://localhost:5173  (open in a phone-sized browser window)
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
- **Nurses & experts:** add or edit with a profile photo and every field the app shows. Changes reach the app within a few seconds.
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
node scripts/e2e.mjs [dir]    # 105-check app walkthrough in headless Chrome (server must be running; uses offline data)
npm run test:admin [dir]      # 27-check dashboard walkthrough (MySQL + server running; changes data, then npm run db:reset)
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

- **Backend.** The demo server trusts the app. Before going live: customer login, booking checks and payments must run on the server (the app must not send its whole state), and each customer must see only their own data. Run the dashboard behind HTTPS, with one login per staff member instead of a shared password.
- **Cal.com.** Expert calendars are demo calendars. The Cal.com link is stored for each professional, ready for the sync.
- **Payments.** Integrate a payment gateway and confirm bookings only from a verified webhook. Demo payments are simulated and collect nothing.
- **Nurse availability.** Use real shift timestamps instead of whole-day blocking. Make reservations atomic with expiry, and require assignment approval before confirming.
- **Meetings.** Generate Google Meet links through Google Calendar. The demo uses the Meet homepage as a labelled test link.
- **Notifications.** Use push notifications. Set `DEMO_MODE = false` in `src/config.js` to switch to the real clock and hide demo-only packages.
