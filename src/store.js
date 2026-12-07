// App state: demo database + booking draft, persisted to localStorage so a reload keeps
// bookings and nurse availability. When the Cradlewell server (MySQL) is reachable, the
// customer's data is also saved there and refreshed from it (see lib/sync.js), so the
// admin dashboard sees new bookings and the app sees backup nurses and new team members.
import { html, createContext, useState, useEffect, useRef, useContext } from './ui/core.js';
import { buildSeed } from './lib/seed.js';
import { STORAGE_KEY, FIXED_CLOCK_KEY } from './config.js';
import { realNowIST, toMin, fromMin } from './lib/dates.js';
import { apiBase, adopt, ownKey, fetchState, fetchVersion, pushState, registerInstall, setToken } from './lib/sync.js';
import {
  reserveNurse, releaseReservation, expireReservations, confirmConsultBooking, confirmNursingBooking, confirmPackageBooking, submitEnquiry, nursingRequest, rescheduleSession, schedulePackageSession,
  requestReplacement, swapYoga, scheduleYogaClasses,
} from './lib/bookings.js';

const Ctx = createContext(null);
export const useStore = () => useContext(Ctx);

const emptyDraft = (stage = null) => ({
  stage, focus: null, serviceId: null, proId: null, optionId: null, date: null, time: null, sessions: [],
  nursing: null, nurseId: null, reservationId: null, preferredNurseId: null, extendsBookingId: null,
});

// The signed-in account: { customerId, name, token }. Only used with the Cradlewell server;
// without it (offline demo) the app opens with the demo customer as before.
const SESSION_KEY = 'cradlewell:session';
function loadSession() {
  try { const s = JSON.parse(localStorage.getItem(SESSION_KEY)); if (s?.token && s?.customerId) return s; } catch { /* none */ }
  return null;
}
// Local data for an account before the server's copy arrives (nothing of another customer is kept).
const accountDb = (session) => ({
  ...buildSeed('new'), persona: 'account', addresses: [], family: [], notifications: [],
  customer: { id: session.customerId, name: session.name, mobile: '', email: '', location: '', careStage: null },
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
  const [session, setSession] = useState(loadSession);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  setToken(session?.token ?? null);
  const [toastMsg, setToast] = useState(null);
  const [tick, setTick] = useState(0);
  const ref = useRef(state);
  ref.current = state;

  useEffect(() => { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }, [state]);
  // Re-render every second for reservation countdowns / real clock.
  useEffect(() => { const t = setInterval(() => setTick((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  useEffect(() => { if (!toastMsg) return; const t = setTimeout(() => setToast(null), 3200); return () => clearTimeout(t); }, [toastMsg]);

  const commit = (next) => { ref.current = next; setState(next); };

  // ---- server sync (optional) ----
  const sync = useRef({ base: apiBase(), on: false, customerVersion: null, lastKey: null, version: 0, timer: null, busy: false, force: false });
  // With the server, the app needs a signed-in account; nothing is loaded or saved until then.
  const needsAuth = sync.current.base !== null && !session;
  const forget = () => {
    localStorage.removeItem(SESSION_KEY); setToken(null); sessionRef.current = null; setSession(null);
    Object.assign(sync.current, { on: false, customerVersion: null, lastKey: null });
    commit({ db: buildSeed('new'), draft: emptyDraft() });
  };
  const applyServer = (server) => {
    const S = sync.current;
    if (server.customer?.customer?.id !== ref.current.db.customer.id) return; // an answer for the account before a sign-in or sign-out
    const out = adopt(ref.current.db, server, S.base);
    S.customerVersion = out.customerVersion;
    S.lastKey = ownKey(out.db);
    if (server.version) S.version = server.version;
    commit({ ...ref.current, db: out.db });
  };
  useEffect(() => {
    const S = sync.current;
    if (S.base === null) return undefined;
    let stopped = false;
    const id = () => ref.current.db.customer.id;
    const connect = async () => {
      if (!sessionRef.current) return; // signed out: wait for sign-in
      try {
        let st = await fetchState(S.base, id());
        if (!st.customer) { await pushState(S.base, ref.current.db, null, true); st = await fetchState(S.base, id()); }
        if (stopped) return;
        S.on = true;
        applyServer(st);
        if (!S.installed) { S.installed = true; registerInstall(S.base, id()); }
      } catch (e) { S.on = false; if (e.status === 401) forget(); /* else no server yet: offline demo data, try again shortly */ }
    };
    S.connect = connect;
    connect();
    const poll = setInterval(async () => {
      if (!S.on) { if (!S.busy) { S.busy = true; await connect(); S.busy = false; } return; }
      if (S.busy || S.timer) return;
      try {
        const v = await fetchVersion(S.base);
        if (v !== S.version && !S.busy && !S.timer) applyServer(await fetchState(S.base, id()));
      } catch (e) { if (e.status === 401) forget(); /* else server unreachable for now */ }
    }, 4000);
    return () => { stopped = true; clearInterval(poll); };
  }, []);
  useEffect(() => {
    const S = sync.current;
    if (!S.on || ownKey(state.db) === S.lastKey) return;
    clearTimeout(S.timer);
    S.timer = setTimeout(async () => {
      S.timer = null; S.busy = true;
      const db = ref.current.db;
      try {
        const wasReset = S.force;
        const r = await pushState(S.base, db, S.customerVersion, S.force);
        S.force = false;
        if (r.conflict) { applyServer(r); setToast(r.conflict); } else if (wasReset) applyServer(await fetchState(S.base, db.customer.id));
        else { S.customerVersion = r.customerVersion; S.lastKey = ownKey(db); S.version = r.version; }
      } catch (e) { if (e.status === 401) forget(); /* else kept locally; saved with the next change */ } finally { S.busy = false; }
    }, 400);
  }, [state.db]);
  const update = (fn) => commit(fn(ref.current));
  const now = nowRef(state); // real IST date and time, fresh on every render (the app re-renders each second)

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
    // extra: more booking details, e.g. { cal } when the session was booked on Cal.com.
    pay(method, outcome = 'success', extra = {}) {
      const s = { ...ref.current, draft: { ...ref.current.draft, ...extra } };
      const isNursing = !!s.draft.nursing && !!s.draft.nurseId && s.draft.kind === 'nursing';
      if (outcome !== 'success') {
        const db = isNursing && s.draft.reservationId ? releaseReservation(s.db, s.draft.reservationId) : s.db;
        commit({ ...s, db, draft: { ...s.draft, reservationId: null } });
        return { error: isNursing ? 'Payment failed (simulated). The nurse hold has been released.' : 'Payment failed (simulated). You have not been charged.' };
      }
      const ctx = { now: nowRef(s), nowMs: Date.now(), method };
      const out = isNursing ? confirmNursingBooking(s.db, s.draft, ctx)
        : s.draft.kind === 'package' ? confirmPackageBooking(s.db, s.draft, ctx) : confirmConsultBooking(s.db, s.draft, ctx);
      if (out.error) { commit({ ...s, db: out.db, draft: isNursing ? { ...s.draft, reservationId: null } : s.draft }); return { error: out.error }; }
      commit({ db: out.db, draft: emptyDraft(s.draft.stage) });
      return { booking: out.booking };
    },
    requestReplacement(planId, data) {
      const s = ref.current;
      const out = requestReplacement(s.db, planId, data, nowRef(s));
      if (!out.error) commit({ ...s, db: out.db });
      return out;
    },
    // The customer books one included consultation (not yoga) at a free time.
    scheduleSession(input) {
      const s = ref.current;
      const out = schedulePackageSession(s.db, input, nowRef(s), s.db.externalExpertSlots ?? [], { byCustomer: true });
      if (!out.error) commit({ ...s, db: out.db });
      return out;
    },
    swapYoga(bookingId, optionId) {
      const s = ref.current;
      const out = swapYoga(s.db, bookingId, optionId, nowRef(s), Date.now());
      if (!out.error) commit({ ...s, db: out.db });
      return out;
    },
    scheduleYoga(input) {
      const s = ref.current;
      const out = scheduleYogaClasses(s.db, input, nowRef(s));
      if (!out.error) commit({ ...s, db: out.db });
      return out;
    },
    reschedule(sessionId, date, time, cal = null) {
      const s = ref.current;
      const out = rescheduleSession(s.db, sessionId, date, time, nowRef(s), cal);
      if (!out.error) commit({ ...s, db: out.db });
      return out;
    },
    enquire(data) { update((s) => ({ ...s, db: submitEnquiry(s.db, data, nowRef(s)) })); },
    markRead: (id) => update((s) => ({ ...s, db: { ...s.db, notifications: s.db.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)) } })),
    markAllRead: () => update((s) => ({ ...s, db: { ...s.db, notifications: s.db.notifications.map((n) => ({ ...n, read: true })) } })),
    // Test-only clock controls (shown in Profile > Demo tools when the clock is pinned).
    setClock: (time) => update((s) => ({ ...s, db: { ...s.db, demoClock: { ...s.db.demoClock, time } } })),
    shiftClock: (mins) => update((s) => ({ ...s, db: { ...s.db, demoClock: { ...s.db.demoClock, time: fromMin(Math.min(1439, Math.max(0, toMin(s.db.demoClock.time) + mins))) } } })),
    resetDemo: (persona = 'new') => { sync.current.force = true; commit({ db: buildSeed(persona), draft: emptyDraft() }); },
    logout: () => (sessionRef.current ? forget() : update((s) => ({ ...s, db: { ...s.db, loggedIn: false } }))),
    // After sign up, sign in or Google: keep the account and load its data from the server.
    signedIn(out) {
      const next = { customerId: out.customerId, name: out.name, token: out.token };
      localStorage.setItem(SESSION_KEY, JSON.stringify(next));
      setToken(next.token); sessionRef.current = next; setSession(next);
      Object.assign(sync.current, { on: false, customerVersion: null, lastKey: null, force: false });
      commit({ db: accountDb(next), draft: emptyDraft() });
      sync.current.connect?.();
    },
    login: () => update((s) => ({ ...s, db: { ...s.db, loggedIn: true } })),
  };

  return html`<${Ctx.Provider} value=${{ db: state.db, draft: state.draft, session, needsAuth, apiBase: sync.current.base, now, fixedClock: fixedClock(), tick, nowMs: Date.now(), ...actions }}>
    ${children}
    ${toastMsg && html`<div class="toast" role="status">${toastMsg}</div>`}
  <//>`;
}

// Tests pin the clock with localStorage "cradlewell:clock" = "fixed"; everyone else gets the real time.
const fixedClock = () => { try { return localStorage.getItem(FIXED_CLOCK_KEY) === 'fixed'; } catch { return false; } };
const nowRef = (s) => (fixedClock() ? s.db.demoClock : realNowIST());
