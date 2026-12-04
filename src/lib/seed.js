// Fixed demonstration dataset. Always the same, never generated randomly.
// Stored under its own key, separate from any live customer data.
import { DEMO_CLOCK, DEMO_MEET_URL } from '../config.js';
import { datesBetween, dow } from './dates.js';

const customer = {
  id: 'CW-C-0001',
  name: 'Priya Sharma',
  mobile: '9000000001',
  email: 'priya@example.com',
  location: 'Whitefield, Bengaluru',
  careStage: { type: 'postpartum', age: '15-30d' },
};

const addresses = [
  { id: 'A-1', label: 'Home', line1: 'Flat 402, Sample Residency', line2: 'ITPL Main Road', area: 'Whitefield', city: 'Bengaluru', pincode: '560066' },
];

const family = [
  { id: 'F-1', relation: 'Spouse', name: 'Rahul Sharma', phone: '9000000002' },
  { id: 'F-2', relation: 'Baby', name: 'Baby Sharma', dob: '2026-11-12' },
];

// Other customers' bookings: only dates/times are kept, never names or addresses.
const dayShift = (nurseId, from, to, ref) =>
  datesBetween(from, to).filter((d) => dow(d) !== 0).map((date) => ({
    nurseId, date, start: '09:00', end: '17:00', shiftType: 'day', customerId: 'other', bookingId: ref,
  }));

const externalNurseShifts = [
  ...dayShift('CW-N-002', '2026-12-07', '2026-12-09', 'EXT-1'),
  ...dayShift('CW-N-003', '2026-12-07', '2026-12-15', 'EXT-2'),
  ...dayShift('CW-N-004', '2026-12-10', '2026-12-12', 'EXT-3'),
  ...dayShift('CW-N-005', '2026-12-14', '2026-12-19', 'EXT-4'),
];

const nurseLeaves = [{ nurseId: 'CW-N-006', from: '2026-12-03', to: '2026-12-31', reason: 'Leave' }];

const externalExpertSlots = [
  { proId: 'CW-E-002', date: '2026-12-05', time: '10:00', duration: 45 },
  { proId: 'CW-E-002', date: '2026-12-05', time: '11:30', duration: 45 },
  { proId: 'CW-E-003', date: '2026-12-04', time: '10:00', duration: 45 },
  { proId: 'CW-E-004', date: '2026-12-04', time: '18:00', duration: 45 },
  { proId: 'CW-E-005', date: '2026-12-04', time: '15:00', duration: 45 },
  { proId: 'CW-E-006', date: '2026-12-04', time: '12:00', duration: 30 },
];

const S = (id, bookingId, proId, serviceId, title, date, start, end, status, seq = 1, of = 1) => ({
  id, bookingId, customerId: customer.id, proId, serviceId, title, date, start, end,
  mode: 'online', status, meetUrl: DEMO_MEET_URL, seq, of,
});

const B = (id, serviceId, proId, optionId, optionLabel, sessionsTotal, amount, createdAt, extra = {}) => ({
  id, type: 'consult', customerId: customer.id, serviceId, proId, optionId, optionLabel, sessionsTotal, amount,
  status: 'confirmed', paymentStatus: 'paid', assignmentStatus: 'assigned', createdAt, paymentId: `CW-P-${id.slice(5)}`, ...extra,
});

const P = (bookingId, amount, date, method = 'UPI', status = 'paid') => ({
  id: `CW-P-${bookingId.slice(5)}`, bookingId, amount, method, status, date, invoiceNo: `CW-INV-${bookingId.slice(5)}`, demo: true,
});

function existingCustomer() {
  const bookings = [
    B('CW-B-1000', 'lactation', 'CW-E-002', 'lac-single', 'Individual consultation', 1, 800, '2026-11-24', { status: 'completed' }),
    B('CW-B-1001', 'lactation', 'CW-E-002', 'lac-followup', 'Follow-up consultation', 1, 500, '2026-11-30'),
    B('CW-B-1002', 'postnatal-yoga', 'CW-E-004', 'nyoga-single', 'Single session', 1, 300, '2026-11-30',
      { note: 'Subject to suitability (demo).' }),
    B('CW-B-1003', 'mental-wellness', 'CW-E-003', 'mw-4', 'Four-session package', 4, 3600, '2026-11-25', { validUntil: '2027-01-24' }),
    B('CW-B-1004', 'nutrition', 'CW-E-006', 'nut-single', 'Single consultation', 1, 700, '2026-11-29'),
    B('CW-B-1005', 'physiotherapy', 'CW-E-005', 'physio-single', 'Single session', 1, 900, '2026-12-01'),
    B('CW-B-1006', 'physiotherapy', 'CW-E-005', 'physio-single', 'Single session', 1, 900, '2026-11-28',
      { status: 'cancelled', paymentStatus: 'refunded', assignmentStatus: 'released' }),
  ];
  const sessions = [
    S('CW-S-1000', 'CW-B-1000', 'CW-E-002', 'lactation', 'Lactation Consultation', '2026-11-26', '16:00', '16:45', 'completed'),
    S('CW-S-1001', 'CW-B-1001', 'CW-E-002', 'lactation', 'Lactation Consultation', '2026-12-03', '16:00', '16:30', 'confirmed'),
    S('CW-S-1002', 'CW-B-1002', 'CW-E-004', 'postnatal-yoga', 'Postnatal Yoga Consultation', '2026-12-03', '18:00', '18:45', 'confirmed'),
    S('CW-S-1003', 'CW-B-1003', 'CW-E-003', 'mental-wellness', 'Mental Wellness Consultation', '2026-11-27', '11:00', '11:45', 'completed', 1, 4),
    S('CW-S-1004', 'CW-B-1003', 'CW-E-003', 'mental-wellness', 'Mental Wellness Consultation', '2026-12-04', '11:00', '11:45', 'confirmed', 2, 4),
    S('CW-S-1005', 'CW-B-1003', 'CW-E-003', 'mental-wellness', 'Mental Wellness Consultation', '2026-12-11', '11:00', '11:45', 'confirmed', 3, 4),
    S('CW-S-1006', 'CW-B-1003', 'CW-E-003', 'mental-wellness', 'Mental Wellness Consultation', '2026-12-18', '11:00', '11:45', 'confirmed', 4, 4),
    { ...S('CW-S-1007', 'CW-B-1004', 'CW-E-006', 'nutrition', 'Nutrition Consultation', '2026-12-05', '10:00', '10:30', 'confirmed'),
      rescheduledFrom: { date: '2026-12-04', start: '16:00', end: '16:30' }, rescheduledAt: '2026-12-02' },
    S('CW-S-1008', 'CW-B-1005', 'CW-E-005', 'physiotherapy', 'Physiotherapy Consultation', '2026-12-07', '15:00', '15:45', 'confirmed'),
    S('CW-S-1009', 'CW-B-1006', 'CW-E-005', 'physiotherapy', 'Physiotherapy Consultation', '2026-12-09', '11:00', '11:45', 'cancelled'),
  ];
  const payments = [
    P('CW-B-1000', 800, '2026-11-24'),
    P('CW-B-1001', 500, '2026-11-30'),
    P('CW-B-1002', 300, '2026-11-30', 'Card'),
    P('CW-B-1003', 3600, '2026-11-25', 'Net banking'),
    P('CW-B-1004', 700, '2026-11-29'),
    P('CW-B-1005', 900, '2026-12-01'),
    P('CW-B-1006', 900, '2026-11-28', 'UPI', 'refunded'),
  ];
  const N = (id, type, title, body, date, time, link, read = false) => ({ id, type, title, body, date, time, link, read });
  const notifications = [
    N('N-08', 'session_10', 'Session starting in 10 minutes', 'Lactation Consultation with Meera S. at 4:00 PM.', '2026-12-03', '15:50', '/appointment/CW-S-1001'),
    N('N-07', 'session_30', 'Session starting in 30 minutes', 'Lactation Consultation with Meera S. at 4:00 PM.', '2026-12-03', '15:30', '/appointment/CW-S-1001'),
    N('N-06', 'reminder', 'Upcoming appointment', 'Mental Wellness Consultation with Kavya M. tomorrow at 11:00 AM.', '2026-12-03', '09:00', '/appointment/CW-S-1004'),
    N('N-05', 'rescheduled', 'Appointment rescheduled', 'Your Nutrition Consultation with Anjali P. moved to Sat, 5 Dec at 10:00 AM.', '2026-12-02', '18:20', '/appointment/CW-S-1007', true),
    N('N-04', 'cancelled', 'Appointment cancelled', 'Physiotherapy session on 9 Dec was cancelled. ₹900 refund issued (demo).', '2026-12-02', '11:05', '/appointment/CW-S-1009', true),
    N('N-03', 'payment', 'Payment successful', '₹900 received for Physiotherapy Consultation (demo payment).', '2026-12-01', '14:12', '/receipt/CW-P-1005', true),
    N('N-02', 'booking', 'Booking confirmed', 'Physiotherapy Consultation with Divya K. on Mon, 7 Dec at 3:00 PM.', '2026-12-01', '14:12', '/appointment/CW-S-1008', true),
    N('N-01', 'feedback', 'How was your session?', 'Tell us about your Lactation Consultation with Meera S. on 26 Nov.', '2026-11-26', '17:00', '/appointment/CW-S-1000', true),
  ];
  return {
    careTeam: ['CW-E-001', 'CW-E-002', 'CW-E-003', 'CW-E-004', 'CW-E-005', 'CW-E-006'],
    bookings, sessions, payments, notifications,
  };
}

function newCustomer() {
  return {
    careTeam: ['CW-E-001'],
    bookings: [], sessions: [], payments: [],
    notifications: [{
      id: 'N-01', type: 'welcome', title: 'Welcome to Cradlewell', body: 'Ananya S. is your care coordinator. Book a free care consultation to get started.',
      date: DEMO_CLOCK.date, time: '09:00', link: '/pro/CW-E-001', read: false,
    }],
  };
}

export function buildSeed(persona = 'existing') {
  const part = persona === 'new' ? newCustomer() : existingCustomer();
  return {
    schema: 1,
    persona,
    loggedIn: true,
    demoClock: { ...DEMO_CLOCK },
    customer: { ...customer, careStage: persona === 'new' ? null : customer.careStage },
    addresses: structuredClone(addresses),
    family: persona === 'new' ? [] : structuredClone(family),
    nurseShifts: structuredClone(externalNurseShifts),
    nurseLeaves: structuredClone(nurseLeaves),
    externalExpertSlots: structuredClone(externalExpertSlots),
    reservations: [],
    replacementRequests: [],
    enquiries: [],
    settings: { reminders: true, sessionAlerts: true, payments: true, offers: false },
    counter: 2000,
    ...part,
  };
}
