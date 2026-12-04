// Experts with a Cal.com link: their real free times, booking and moving sessions on Cal.com.
// All calls go through the Cradlewell server, which books with the signed-in customer's own
// name, email and phone. Cal.com emails the confirmation to the customer and the expert.
import { useState, useEffect } from './core.js';
import { apiBase, calSlots, calBook, calReschedule } from '../lib/sync.js';
import { addDays } from '../lib/dates.js';

const OFFLINE = 'Live times need the Cradlewell server. Check that it is running and that you are online.';

// { status: 'loading' | 'ready' | 'error', slots: { 'YYYY-MM-DD': ['09:30', ...] }, error }
// null when the expert has no Cal.com link (the app's own calendar is used).
export function useCalSlots(pro, start, days = 21) {
  const on = !!pro?.calUrl;
  const [st, setSt] = useState({ status: 'loading', slots: {} });
  useEffect(() => {
    if (!on) return undefined;
    const base = apiBase();
    if (base === null) { setSt({ status: 'error', slots: {}, error: OFFLINE }); return undefined; }
    let live = true;
    setSt({ status: 'loading', slots: {} });
    calSlots(base, pro.id, start, addDays(start, days))
      .then((slots) => { if (live) setSt({ status: 'ready', slots }); })
      .catch((e) => { if (live) setSt({ status: 'error', slots: {}, error: e.message }); });
    return () => { live = false; };
  }, [on, pro?.id, start, days]);
  return on ? st : null;
}

// Day state for DateStrip / MonthCalendar from Cal.com free times.
export const calDayStatus = (cal, date, today) => (date < today ? 'past' : cal.slots[date]?.length ? 'available' : 'full');

export function bookOnCal({ pro, customer, date, time, title }) {
  const base = apiBase();
  if (base === null) return Promise.reject(new Error(OFFLINE));
  return calBook(base, { pro: pro.id, customer: customer.id, date, time, title });
}

export function rescheduleOnCal({ uid, date, time }) {
  const base = apiBase();
  if (base === null) return Promise.reject(new Error(OFFLINE));
  return calReschedule(base, { uid, date, time });
}
