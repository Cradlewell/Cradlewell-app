// Experts with a Cal.com or Hashboard link: their real free times. Booking and moving happen on the Cradlewell server
// inside the pay and reschedule actions (after payment and the app's rules), with the customer's own
// name, email and phone. Cal.com or Hashboard emails the confirmation to the customer and the expert.
import { useState, useEffect } from './core.js';
import { apiBase, calSlots } from '../lib/sync.js';
import { addDays } from '../lib/dates.js';
import { calTimes } from '../lib/slots.js';
export { calTimes };

const OFFLINE = 'Live times need the Cradlewell server. Check that it is running and that you are online.';
const LOADING = { status: 'loading', slots: {} };

// The live free times of each expert in `pros` that has a booking link: { [proId]: state }, where state is
// { status: 'loading' | 'ready' | 'error', slots: { 'YYYY-MM-DD': ['09:30', ...] }, error }.
// Experts without a link are left out (the app's own calendar is used for them).
export function useCalSlotsFor(pros, start, days = 21) {
  const linked = pros.filter((p) => p?.calUrl);
  const ids = linked.map((p) => p.id).join();
  const [st, setSt] = useState({});
  useEffect(() => {
    if (!ids) return undefined;
    const base = apiBase();
    let live = true;
    const set = (id, v) => { if (live) setSt((s) => ({ ...s, [id]: v })); };
    for (const id of ids.split(',')) {
      if (base === null) { set(id, { status: 'error', slots: {}, error: OFFLINE }); continue; }
      set(id, LOADING);
      calSlots(base, id, start, addDays(start, days))
        .then((slots) => set(id, { status: 'ready', slots }), (e) => set(id, { status: 'error', slots: {}, error: e.message }));
    }
    return () => { live = false; };
  }, [ids, start, days]);
  return Object.fromEntries(linked.map((p) => [p.id, st[p.id] ?? LOADING]));
}

// One expert's live free times (see useCalSlotsFor), or null when the expert has no booking link.
export const useCalSlots = (pro, start, days = 21) => useCalSlotsFor(pro ? [pro] : [], start, days)[pro?.id] ?? null;

// The first free time in the live times that does not clash with the family's own sessions, or null.
export function calNext(cal, duration, sessions) {
  if (cal.status !== 'ready') return null;
  for (const date of Object.keys(cal.slots).sort()) {
    const t = calTimes(cal, date, duration, sessions).find((x) => x.available);
    if (t) return { date, time: t.time };
  }
  return null;
}

// Day state for DateStrip / MonthCalendar from the live free times: 'loading' until they arrive, 'unknown' when
// they could not be loaded (never 'full', which would say the expert has no time).
export const calDayStatus = (cal, date, today, duration, sessions) => (date < today ? 'past' : cal.status === 'loading' ? 'loading' : cal.status === 'error' ? 'unknown'
  : calTimes(cal, date, duration, sessions).some((t) => t.available) ? 'available' : 'full');
