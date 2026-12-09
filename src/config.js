// Central configuration. Everything commercial (prices, packages, eligibility)
// lives in src/data/*.json so it can be changed without touching screens.

export const DEMO_MODE = true;

export const TIMEZONE = 'Asia/Kolkata';

// The app always runs on the real current date and time (IST), read fresh every second.
// This fixed clock is only for the automated tests: localStorage "cradlewell:clock" = "fixed"
// in the app, CRADLEWELL_FIXED_CLOCK=1 for the server.
export const FIXED_CLOCK_KEY = 'cradlewell:clock';
export const DEMO_CLOCK = { date: '2026-12-03', time: '15:52' };

// Join button becomes active this many minutes before an online session.
export const JOIN_WINDOW_MIN = 10;
// Nurse visits: the check-in PIN opens 30 minutes before the shift starts, the check-out PIN 30 minutes before it ends.
export const PIN_OPENS_BEFORE_MIN = 30;
// Nurse app: the reminder to check in (or out) is sent this many minutes before the shift starts (or ends).
export const NURSE_REMIND_BEFORE_MIN = 30;
export const RESCHEDULE_CUTOFF_MIN = 60; // online sessions can be rescheduled until 1 hour before they start

// Temporary nurse reservation during checkout.
export const RESERVATION_MINUTES = 10;

// Minimum rest between two shifts of the same nurse (hours).
export const NURSE_REST_HOURS = 8;

// Days ahead that count as "available soon" on the expert list.
export const EXPERT_AVAILABILITY_WINDOW_DAYS = 7;

// Demo test link only. Real meeting links come from Google Calendar / Meet in production.
export const DEMO_MEET_URL = 'https://meet.google.com/';

// Configured support channel (demo placeholder on the reserved example.com domain).
export const SUPPORT = {
  label: 'Email the Cradlewell care team',
  url: 'mailto:care@example.com?subject=Help%20with%20my%20care',
  hours: 'Mon–Sat, 8:00 AM – 8:00 PM',
};

// Demo data is stored under its own key, separate from any live customer data.
export const STORAGE_KEY = 'cradlewell:demo:v4';

// Visit Details > "What's included": what a home nursing shift covers. Edit to match your service.
export const NURSING_INCLUDES = {
  day: ['Bathing, cord and skin care', 'Feeding support (breast or bottle) and burping', 'Diaper changes and hygiene', 'Baby massage, settling and naps', 'A short handover at the end of the shift'],
  night: ['Overnight care of your baby so you can rest', 'Help with night feeds (bottle, or bringing baby to you to breastfeed)', 'Burping, settling and soothing', 'Diaper changes and hygiene', 'A short handover in the morning'],
};

export const SHIFT_OPTIONS = {
  day: [
    { id: 'd-0800', start: '08:00', end: '16:00' },
    { id: 'd-0900', start: '09:00', end: '17:00' },
    { id: 'd-1000', start: '10:00', end: '18:00' },
  ],
  night: [
    { id: 'n-2100', start: '21:00', end: '06:00' },
    { id: 'n-2200', start: '22:00', end: '07:00' },
  ],
};
