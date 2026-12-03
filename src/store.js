// App state: demo database + booking draft, persisted to localStorage so a reload keeps
// bookings and nurse availability. Production replaces this with the Cradlewell backend.
import { html, createContext, useState, useEffect, useRef, useContext } from './ui/core.js';
import { buildSeed } from './lib/seed.js';
import { DEMO_MODE, STORAGE_KEY } from './config.js';
import { realNowIST, toMin, fromMin } from './lib/dates.js';
import {
  reserveNurse, releaseReservation, expireReservations, confirmConsultBooking, confirmNursingBooking, submitEnquiry, nursingRequest,
} from './lib/bookings.js';

const Ctx = createContext(null);
export const useStore = () => useContext(Ctx);

const emptyDraft = (stage = null) => ({
  stage, serviceId: null, proId: null, optionId: null, date: null, time: null, sessions: [],
  nursing: null, nurseId: null, reservationId: null, preferredNurseId: null,
});

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved?.db?.schema === 1) return { draft: emptyDraft(), ...saved };
  } catch { /* fall through to a fresh seed */ }
  return { db: buildSeed('new'), draft: emptyDraft() };
}

export function StoreProvider({ children }) {
  const [state, setState] = useState(load);
  const [toastMsg, setToast] = useState(null);
  const [tick, setTick] = useState(0);
  const ref = useRef(state);
  ref.current = state;

  useEffect(() => { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }, [state]);
  // Re-render every second for reservation countdowns / real clock.
  useEffect(() => { const t = setInterval(() => setTick((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  useEffect(() => { if (!toastMsg) return; const t = setTimeout(() => setToast(null), 3200); return () => clearTimeout(t); }, [toastMsg]);

  const commit = (next) => { ref.current = next; setState(next); };
  const update = (fn) => commit(fn(ref.current));
  const now = DEMO_MODE ? state.db.demoClock : realNowIST();

  const actions = {
    toast: setToast,
    setDraft: (patch) => update((s) => ({ ...s, draft: { ...s.draft, ...(typeof patch === 'function' ? patch(s.draft) : patch) } })),
    setNursing: (patch) => update((s) => ({ ...s, draft: { ...s.draft, nursing: { ...(s.draft.nursing || {}), ...patch } } })),
    clearBooking: () => update((s) => ({ ...s, draft: emptyDraft(s.draft.stage) })),
    startBooking: () => update((s) => ({ ...s, draft: emptyDraft(null) })),
    setDb: (fn) => update((s) => ({ ...s, db: fn(s.db) })),

    reserve(nurseId) {
      const s = ref.current;
      const req = nursingRequest(s.db, s.draft.nursing);
      const out = reserveNurse(expireReservations(s.db, Date.now()), nurseId, req, Date.now());
      if (out.error) return { error: out.error };
      commit({ ...s, db: out.db, draft: { ...s.draft, nurseId, reservationId: out.reservation.id } });
      return { reservation: out.reservation };
    },
    releaseHold() {
      const s = ref.current;
      if (!s.draft.reservationId) return;
      commit({ ...s, db: releaseReservation(s.db, s.draft.reservationId), draft: { ...s.draft, reservationId: null } });
    },
    // Simulated payment. No money or card details are ever collected in demo mode.
    pay(method, outcome = 'success') {
      const s = ref.current;
      const isNursing = !!s.draft.nursing && !!s.draft.nurseId && s.draft.kind === 'nursing';
      if (outcome !== 'success') {
        const db = isNursing && s.draft.reservationId ? releaseReservation(s.db, s.draft.reservationId) : s.db;
        commit({ ...s, db, draft: { ...s.draft, reservationId: null } });
        return { error: isNursing ? 'Payment failed (simulated). The nurse hold has been released.' : 'Payment failed (simulated). You have not been charged.' };
      }
      const ctx = { now: nowRef(s), nowMs: Date.now(), method };
      const out = isNursing ? confirmNursingBooking(s.db, s.draft, ctx) : confirmConsultBooking(s.db, s.draft, ctx);
      if (out.error) { commit({ ...s, db: out.db, draft: isNursing ? { ...s.draft, reservationId: null } : s.draft }); return { error: out.error }; }
      commit({ db: out.db, draft: emptyDraft(s.draft.stage) });
      return { booking: out.booking };
    },
    enquire(data) { update((s) => ({ ...s, db: submitEnquiry(s.db, data, nowRef(s)) })); },
    markRead: (id) => update((s) => ({ ...s, db: { ...s.db, notifications: s.db.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)) } })),
    markAllRead: () => update((s) => ({ ...s, db: { ...s.db, notifications: s.db.notifications.map((n) => ({ ...n, read: true })) } })),
    setClock: (time) => update((s) => ({ ...s, db: { ...s.db, demoClock: { ...s.db.demoClock, time } } })),
    shiftClock: (mins) => update((s) => ({ ...s, db: { ...s.db, demoClock: { ...s.db.demoClock, time: fromMin(Math.min(1439, Math.max(0, toMin(s.db.demoClock.time) + mins))) } } })),
    resetDemo: (persona = 'new') => commit({ db: buildSeed(persona), draft: emptyDraft() }),
    logout: () => update((s) => ({ ...s, db: { ...s.db, loggedIn: false } })),
    login: () => update((s) => ({ ...s, db: { ...s.db, loggedIn: true } })),
  };

  return html`<${Ctx.Provider} value=${{ db: state.db, draft: state.draft, now, tick, nowMs: Date.now(), ...actions }}>
    ${children}
    ${toastMsg && html`<div class="toast" role="status">${toastMsg}</div>`}
  <//>`;
}

const nowRef = (s) => (DEMO_MODE ? s.db.demoClock : realNowIST());
