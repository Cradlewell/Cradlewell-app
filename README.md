# Cradlewell — interactive mobile demo

A mobile-first, fully clickable prototype of the Cradlewell customer app. It covers the schedule, care team, professional profiles, service eligibility, consultation and nursing booking, simulated payment, receipts and notifications. It runs on fixed demo data and needs no backend or API keys.

## Run

```bash
npm install      # dev-only: htm/preact, Inter font, Lucide icons (copied into vendor/ by `npm run vendor`)
npm start        # http://localhost:5173  (open in a phone-sized browser window)
```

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
npm test                      # logic tests (eligibility, dates, nurse availability, bookings)
node scripts/e2e.mjs [dir]    # 72-check acceptance walkthrough in headless Chrome (server must be running)
```

## Demo controls (Profile → Demo tools)

- **Demo clock.** Fixed at Thu 3 Dec 2026, 3:52 PM IST. Presets and ±10 min let you test the Join window (opens 10 minutes before a session) and the Completed state.
- **Reset Demo Data.** Restores the seeded customer Priya Sharma (CW-C-0001).
- **Start as a new customer.** Shows the empty states and recommendations.

Demo data persists in `localStorage` under its own key (`cradlewell:demo:v1`), separate from any live data.

## Photos (must be provided)

Profile photos load from `assets/profiles/expert-001.jpg` … `expert-009.jpg` and `nurse-001.jpg` … `nurse-007.jpg`, and the welcome card photo from `assets/care/welcome-mother.png`. Replace them with licensed or real staff photos before publishing; a missing profile photo falls back to initials. Every profile is labelled "Sample profile".

## Where things live

| Path | What |
|---|---|
| `src/config.js` | Demo mode, demo clock, join window, reservation time, support channel, shift timings |
| `src/data/*.js` | Fixed datasets (JSON content): professionals, nurses, services, eligibility rules, prices and packages |
| `src/lib/` | Pure logic: dates (IST), eligibility, expert slots, nurse availability, bookings, seed data |
| `src/ui/` | Screens and components (Preact + htm) |
| `src/store.js` | State and persistence. **In production, replace this with the backend.** |

## Production notes

The demo deliberately simplifies the following. Replace each before going live:

- **Backend.** Move `src/lib/bookings.js` and the availability checks server-side (Supabase with row-level security, so customers only see their own bookings).
- **Payments.** Integrate a payment gateway and confirm bookings only from a verified webhook. Demo payments are simulated and collect nothing.
- **Nurse availability.** Use real shift timestamps instead of whole-day blocking. Make reservations atomic with expiry, and require assignment approval before confirming.
- **Meetings.** Generate Google Meet links through Google Calendar. The demo uses the Meet homepage as a labelled test link.
- **Notifications.** Use push notifications. Set `DEMO_MODE = false` in `src/config.js` to switch to the real clock and hide demo-only packages.
