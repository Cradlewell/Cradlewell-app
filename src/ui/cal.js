// Experts with a Cal.com link: their real free times. Booking and moving happen on the Cradlewell server
// inside the pay and reschedule actions (after payment and the app's rules), with the customer's own
// name, email and phone. Cal.com emails the confirmation to the customer and the expert.
import { useState, useEffect } from './core.js';
import { apiBase, calSlots } from '../lib/sync.js';
import { addDays } from '../lib/dates.js';
import { calTimes } from '../lib/slots.js';
export { calTimes };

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
export const calDayStatus = (cal, date, today, duration, sessions) => (date < today ? 'past' : calTimes(cal, date, duration, sessions).some((t) => t.available) ? 'available' : 'full');
