// Central configuration. Everything commercial (prices, packages, eligibility)
// lives in src/data/*.json so it can be changed without touching screens.

export const DEMO_MODE = true;

export const TIMEZONE = 'Asia/Kolkata';

// Fixed demo clock (IST). Production uses the real current time instead.
export const DEMO_CLOCK = { date: '2026-12-03', time: '15:52' };

// Join button becomes active this many minutes before an online session.
export const JOIN_WINDOW_MIN = 10;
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
