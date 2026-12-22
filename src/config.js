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
// The family's app shows the check-in PIN until the shift ends and the check-out PIN (after check-in) until 3 hours after
// it ends. A PIN still not entered 3 hours after the shift ends goes to the care team (Missed PINs in the dashboard).
export const MISSED_PIN_AFTER_MIN = 180;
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

// Areas of Bengaluru where nurses visit homes (src/lib/areas.js). A care address is served when its Area (or street)
// names one of them, or when the address is within SERVICE_RADIUS_KM of one. Otherwise the family sees
// "We're not in your area yet". also: other spellings families type. at: the area's centre [lat, lng]; a long road
// has a few points along it.
export const SERVICE_RADIUS_KM = 2.5;
export const SERVICE_AREAS = [
  { name: 'Whitefield', at: [[12.9698, 77.7500]] },
  { name: 'Koramangala', also: ['Koramangla'], at: [[12.9352, 77.6245]] },
  { name: 'Indiranagar', at: [[12.9719, 77.6412]] },
  { name: 'HSR Layout', also: ['HSR'], at: [[12.9121, 77.6446]] },
  { name: 'Marathahalli', also: ['Marthahalli', 'Marathalli'], at: [[12.9591, 77.6974]] },
  { name: 'Electronic City', also: ['Electronics City'], at: [[12.8452, 77.6602]] },
  { name: 'Jayanagar', also: ['Jaynagar'], at: [[12.9299, 77.5826]] },
  { name: 'JP Nagar', also: ['Jayaprakash Nagar'], at: [[12.9077, 77.5851]] },
  { name: 'Bannerghatta Road', also: ['Bannerghatta Main Road', 'BG Road'], at: [[12.9150, 77.6000], [12.8890, 77.5970], [12.8650, 77.5930]] },
  { name: 'Sarjapur Road', also: ['Sarjapura Road', 'Sarjapur Main Road'], at: [[12.9200, 77.6720], [12.9070, 77.6870], [12.9010, 77.7110]] },
  { name: 'Hebbal', at: [[13.0358, 77.5970]] },
  { name: 'Yelahanka', at: [[13.1007, 77.5963]] },
  { name: 'Rajajinagar', at: [[12.9915, 77.5545]] },
  { name: 'Malleswaram', also: ['Malleshwaram'], at: [[13.0031, 77.5643]] },
  { name: 'Basavanagudi', also: ['Basavangudi'], at: [[12.9416, 77.5755]] },
  { name: 'Banashankari', also: ['Banshankari'], at: [[12.9255, 77.5468]] },
  { name: 'BTM Layout', also: ['BTM'], at: [[12.9166, 77.6101]] },
  { name: 'Bellandur', at: [[12.9257, 77.6762]] },
  { name: 'Domlur', at: [[12.9609, 77.6387]] },
  { name: 'Frazer Town', also: ['Fraser Town'], at: [[12.9986, 77.6150]] },
  { name: 'KR Puram', also: ['Krishnarajapuram', 'Krishnarajapura'], at: [[13.0077, 77.6950]] },
  { name: 'Bommanahalli', also: ['Bommanhalli'], at: [[12.9031, 77.6240]] },
  { name: 'Nagarabhavi', also: ['Nagarbhavi'], at: [[12.9605, 77.5110]] },
  { name: 'Vijayanagar', also: ['Vijaynagar'], at: [[12.9711, 77.5376]] },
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
