// Central configuration. Everything commercial (prices, packages, eligibility)
// lives in src/data/*.json so it can be changed without touching screens.

export const DEMO_MODE = false;

export const TIMEZONE = 'Asia/Kolkata';

// The app always runs on the real current date and time (IST), read fresh every second.
// This fixed clock is only for the automated tests: localStorage "cradlewell:clock" = "fixed"
// in the app, CRADLEWELL_FIXED_CLOCK=1 for the server.
export const FIXED_CLOCK_KEY = 'cradlewell:clock';
export const DEMO_CLOCK = { date: '2026-12-03', time: '15:52' };

// Join button becomes active this many minutes before an online session.
export const JOIN_WINDOW_MIN = 10;
// Nurse visits: the check-in PIN opens 1 hour before the shift starts, the check-out PIN 1 hour before it ends.
export const PIN_OPENS_BEFORE_MIN = 60;
// The family's app shows the check-in PIN until the shift ends and the check-out PIN (after check-in) until it is entered.
// A PIN still not entered when the shift ends goes to the care team at once (Missed PINs in the dashboard): minutes
// after the end; 0 = as soon as the shift ends.
export const MISSED_PIN_AFTER_MIN = 0;
export const RESCHEDULE_CUTOFF_MIN = 60; // online sessions can be rescheduled until 1 hour before they start
export const MAX_RESCHEDULES = 2; // each expert session can be rescheduled at most this many times

// Temporary nurse reservation during checkout.
export const RESERVATION_MINUTES = 10;

// A family can have at most this many different nurses booked for the same days (e.g. a day nurse and a night nurse).
export const MAX_NURSES_AT_ONCE = 2;

// Minimum rest between two shifts of the same nurse (hours).
export const NURSE_REST_HOURS = 8;

// Days ahead that count as "available soon" on the expert list.
export const EXPERT_AVAILABILITY_WINDOW_DAYS = 7;

// Areas of Bengaluru where nurses visit homes (src/lib/areas.js), as the care team listed them (22 Dec 2026). A care
// address is served when its Area (or street) names one of them, or when its spot on the map is within SERVICE_RADIUS_KM
// (straight line) of one. Otherwise the family sees "We're not in your area yet". also: other spellings families type.
// at: the area's centre [lat, lng] (from Google); a big area or a long road has two points, so the circle covers it.
export const SERVICE_RADIUS_KM = 5;
export const SERVICE_AREAS = [
  // East
  { name: 'Bellandur', at: [[12.9304, 77.6784]] },
  { name: 'Brookefield', also: ['Brookfield'], at: [[12.9655, 77.7184]] },
  { name: 'CV Raman Nagar', at: [[12.9856, 77.6639]] },
  { name: 'Hoodi', at: [[12.9896, 77.7127]] },
  { name: 'KR Puram', also: ['Krishnarajapuram', 'Krishnarajapura'], at: [[13.0170, 77.7044]] },
  { name: 'Mahadevapura', also: ['Mahadevpura'], at: [[12.9880, 77.6894]] },
  { name: 'Marathahalli', also: ['Marthahalli', 'Marathalli'], at: [[12.9569, 77.7011]] },
  { name: 'Tin Factory', at: [[12.9974, 77.6696]] }, // Old Madras Road
  { name: 'Varthur', at: [[12.9383, 77.7469]] },
  { name: 'Whitefield', at: [[12.9698, 77.7500], [12.9866, 77.7366]] }, // centre, ITPL
  // Central
  { name: 'Frazer Town', also: ['Fraser Town'], at: [[12.9970, 77.6144]] },
  { name: 'Indiranagar', also: ['Indira Nagar'], at: [[12.9784, 77.6408]] },
  { name: 'Koramangala', also: ['Koramangla'], at: [[12.9352, 77.6245]] },
  { name: 'Ulsoor', also: ['Halasuru', 'Halsoor'], at: [[12.9817, 77.6284]] },
  // North
  { name: 'Banaswadi', also: ['Banasawadi'], at: [[13.0104, 77.6482]] },
  { name: 'Hebbal', at: [[13.0354, 77.5988]] },
  { name: 'Hennur Road', also: ['Hennur'], at: [[13.0367, 77.6309], [13.0535, 77.6462]] }, // Hennur Cross, Kothanur
  { name: 'Jakkur', at: [[13.0631, 77.6207]] },
  { name: 'Kalyan Nagar', also: ['Kalyananagar'], at: [[13.0240, 77.6433]] },
  { name: 'Nagawara', also: ['Nagavara', 'Nagwara'], at: [[13.0422, 77.6136]] },
  { name: 'Thanisandra', at: [[13.0559, 77.6325]] },
  { name: 'Vidyaranyapura', at: [[13.0811, 77.5562]] },
  { name: 'Yelahanka', at: [[13.1155, 77.6070], [13.1042, 77.5700]] }, // old town, New Town
  // South
  { name: 'Arekere', at: [[12.8874, 77.5969]] },
  { name: 'Banashankari', also: ['Banshankari'], at: [[12.9255, 77.5500]] },
  { name: 'Begur', at: [[12.8792, 77.6328]] },
  { name: 'Bommanahalli', also: ['Bommanhalli'], at: [[12.9030, 77.6242]] },
  { name: 'BTM Layout', also: ['BTM'], at: [[12.9100, 77.6100], [12.9137, 77.6063]] }, // 1st Stage, 2nd Stage
  { name: 'Central Silk Board', also: ['Silk Board'], at: [[12.9166, 77.6234]] }, // the junction
  { name: 'Electronic City', also: ['Electronics City'], at: [[12.8393, 77.6555], [12.8468, 77.6810]] }, // Phase 1, Phase 2
  { name: 'HSR Layout', also: ['HSR'], at: [[12.9121, 77.6446]] },
  { name: 'Jayanagar', also: ['Jaynagar'], at: [[12.9308, 77.5839]] },
  { name: 'JP Nagar', also: ['Jayaprakash Nagar'], at: [[12.9063, 77.5857], [12.8922, 77.5819]] }, // centre, 7th Phase
];

// Demo test link only. Real meeting links come from Google Calendar / Meet in production.
export const DEMO_MEET_URL = 'https://meet.google.com/';

// The care team's contact details (Profile > Contact us). phone: with country code, e.g. '+91 98765 43210';
// empty = no Call row.
export const SUPPORT = {
  label: 'Email the Cradlewell care team',
  email: 'care@cradlewell.com',
  phone: '+91 93638 93639',
  url: 'mailto:care@cradlewell.com?subject=Help%20with%20my%20care',
  hours: 'Mon–Sat, 9:00 AM – 7:00 PM',
};

// Who issues the invoices. Empty values (cin, phone) are left off the invoice.
// gstRate: GST in percent, already included in every price (half CGST, half SGST: supply within Karnataka).
// 0 = no GST: the invoice becomes a "Bill of Supply".
export const COMPANY = {
  brand: 'Cradlewell',
  legalName: 'TENDERKIN WELLNESS PRIVATE LIMITED',
  address: ['Site No. 26, Laskar Hosur', 'Adugodi, Koramangala', 'Bengaluru, Karnataka 560030', 'India'],
  gstin: '29AALCT8756G1ZL',
  cin: '',
  email: 'care@cradlewell.com',
  phone: '',
  website: 'https://www.cradlewell.com/',
  placeOfSupply: 'Karnataka (29)',
  gstRate: 18,
  // Invoice numbers: INV-000072, INV-000073, ... one at a time. firstInvoiceNo is used only for the very first one
  // (and again after scripts/fresh-start.mjs).
  firstInvoiceNo: 72,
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
    { id: 'd-1200', start: '14:00', end: '20:00' }, // a shorter (6-hour) day shift
    { id: 'd-1800', start: '18:00', end: '02:00' }, // ends after midnight, like the night shifts
  ],
  night: [
    { id: 'n-2100', start: '21:00', end: '06:00' },
    { id: 'n-2200', start: '22:00', end: '07:00' },
  ],
};
