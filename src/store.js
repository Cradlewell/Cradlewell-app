// App state: demo database + booking draft, persisted to localStorage so a reload keeps
// bookings and nurse availability. When the Cradlewell server (MySQL) is reachable, the
// customer's data is also saved there and refreshed from it (see lib/sync.js), so the
// admin dashboard sees new bookings and the app sees backup nurses and new team members.
import { html, createContext, useState, useEffect, useRef, useContext } from './ui/core.js';
import { buildSeed } from './lib/seed.js';
import { STORAGE_KEY, FIXED_CLOCK_KEY } from './config.js';
import { realNowIST, toMin, fromMin } from './lib/dates.js';
import { apiBase, adopt, ownKey, fetchState, fetchVersion, pushState, postAction, registerInstall, setToken } from './lib/sync.js';
import {
  reserveNurse, releaseReservation, expireReservations, confirmConsultBooking, confirmNursingBooking, confirmPackageBooking, submitEnquiry, nursingRequest, rescheduleSession, schedulePackageSession,
  requestReplacement, swapYoga, scheduleYogaClasses, readNotifications,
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
// The server version this phone last saw, and what it last saved (see remember()).
const SYNC_KEY = 'cradlewell:sync';
const savedSync = () => {
  try {
    const x = JSON.parse(localStorage.getItem(SYNC_KEY));
    const s = JSON.parse(localStorage.getItem(SESSION_KEY));
    if (x && s && x.customerId === s.customerId) return { customerVersion: x.customerVersion, lastKey: x.lastKey };
  } catch { /* none */ }
  return {};
};
// Demo on a signed-in account (Profile > Load demo): sample bookings on this phone only. Nothing is loaded
// from or saved to the server until Delete demo, which brings the account's own data back.
const DEMO_KEY = 'cradlewell:demo';
const demoOn = () => { try { return localStorage.getItem(DEMO_KEY) === '1'; } catch { return false; } };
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
  const session = loadSession();
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    // Data kept for another family (or the demo) is never shown to, or sent as, the signed-in account.
    if (saved?.db?.schema === 1 && (!session || demoOn() || saved.db.customer?.id === session.customerId)) return { draft: emptyDraft(), ...saved };
  } catch { /* fall through to a fresh seed */ }
  return { db: session ? accountDb(session) : buildSeed('new'), draft: emptyDraft() };
}

export function StoreProvider({ children }) {
  const [state, setState] = useState(load);
  const [session, setSession] = useState(loadSession);
  const [demo, setDemo] = useState(demoOn);
  const demoRef = useRef(demo);
  demoRef.current = demo;
  const sessionRef = useRef(session);
  sessionRef.current = session;
  setToken(session?.token ?? null);
  const [toastMsg, setToast] = useState(null);
  const [, setTick] = useState(0);
  const ref = useRef(state);
  ref.current = state;

  useEffect(() => { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }, [state]);
  // Re-render every second for reservation countdowns / real clock.
  useEffect(() => { const t = setInterval(() => setTick((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  useEffect(() => { if (!toastMsg) return; const t = setTimeout(() => setToast(null), 3200); return () => clearTimeout(t); }, [toastMsg]);

  const commit = (next) => { ref.current = next; setState(next); };

  // ---- server sync (optional) ----
  const sync = useRef({ base: apiBase(), on: false, customerVersion: null, lastKey: null, version: 0, saving: null, timer: null, ...savedSync() });
  // With the server, the app needs a signed-in account; nothing is loaded or saved until then.
  const needsAuth = sync.current.base !== null && !session;
  const online = () => sync.current.base !== null && !!sessionRef.current && !demoRef.current;
  const forget = () => {
    localStorage.removeItem(SESSION_KEY); localStorage.removeItem(SYNC_KEY); localStorage.removeItem(DEMO_KEY); demoRef.current = false; setDemo(false); setToken(null); sessionRef.current = null; setSession(null);
    Object.assign(sync.current, { on: false, customerVersion: null, lastKey: null });
    commit({ db: buildSeed('new'), draft: emptyDraft() });
  };
  // What was last saved to (or loaded from) the server, kept so changes made offline are saved after a restart.
  const remember = () => {
    const S = sync.current;
    try { localStorage.setItem(SYNC_KEY, JSON.stringify({ customerId: ref.current.db.customer.id, customerVersion: S.customerVersion, lastKey: S.lastKey })); } catch { /* storage full */ }
  };
  const applyServer = (server) => {
    const S = sync.current;
    if (server.customer?.customer?.id !== ref.current.db.customer.id) return; // an answer for the account before a sign-in or sign-out
    const out = adopt(ref.current.db, server, S.base);
    S.customerVersion = out.customerVersion;
    S.lastKey = ownKey(out.db);
    if (server.version) S.version = server.version;
    commit({ ...ref.current, db: out.db });
    remember();
  };
  // Saves this phone's changes (profile, addresses, family, settings, read notifications). One save at a time.
  // Answers true when nothing is left unsaved. If the server changed in the meantime (409), its copy wins.
  const save = () => {
    const S = sync.current;
    if (S.saving) return S.saving;
    S.saving = (async () => {
      const db = ref.current.db;
      if (ownKey(db) === S.lastKey) return true;
      try {
        const r = await pushState(S.base, db, S.customerVersion);
        if (r.conflict) { applyServer(r); setToast(r.conflict); return true; }
        S.customerVersion = r.customerVersion; S.lastKey = ownKey(db); S.version = r.version; remember();
        return ownKey(ref.current.db) === S.lastKey;
      } catch (e) { if (e.status === 401) forget(); return false; /* kept on the phone; saved later */ }
    })().finally(() => { S.saving = null; });
    return S.saving;
  };
  useEffect(() => {
    const S = sync.current;
    if (S.base === null) return undefined;
    let stopped = false;
    const id = () => ref.current.db.customer.id;
    const connect = async () => {
      if (!sessionRef.current || demoRef.current) return; // signed out (wait for sign-in) or demo on this phone
      try {
        // Changes made on this phone while the server could not be reached are saved first.
        if (S.customerVersion != null && S.lastKey && ownKey(ref.current.db) !== S.lastKey) { S.on = true; await save(); }
        const before = ownKey(ref.current.db);
        const st = await fetchState(S.base, id());
        if (stopped || !st.customer) return;
        // Edited while loading (after an earlier save): kept, then saved and loaded on the next try.
        if (S.lastKey && ownKey(ref.current.db) !== before) return;
        S.on = true;
        applyServer(st);
        if (!S.installed) { S.installed = true; registerInstall(S.base, id()); }
      } catch (e) { S.on = false; if (e.status === 401) forget(); /* else no server yet: try again shortly */ }
    };
    S.connect = connect;
    connect();
    const poll = setInterval(async () => {
      if (demoRef.current) return;
      if (!S.on) { if (!S.connecting) { S.connecting = true; await connect(); S.connecting = false; } return; }
      if (S.saving || S.timer || S.acting) return;
      try {
        // Unsaved changes go to the server before anything is loaded, so a refresh never wipes them.
        if (ownKey(ref.current.db) !== S.lastKey && !(await save())) return;
        const v = await fetchVersion(S.base, id());
        if (v === S.version || S.saving || S.timer || S.acting) return;
        const st = await fetchState(S.base, id());
        // Checked again after the download: an edit saved meanwhile must not be replaced by the older copy.
        if (!S.saving && !S.timer && !S.acting && ownKey(ref.current.db) === S.lastKey) applyServer(st);
      } catch (e) { if (e.status === 401) forget(); /* else server unreachable for now */ }
    }, 4000);
    return () => { stopped = true; clearInterval(poll); };
  }, []);
  useEffect(() => {
    const S = sync.current;
    if (!S.on || demoRef.current || ownKey(state.db) === S.lastKey) return;
    clearTimeout(S.timer);
    S.timer = setTimeout(() => { S.timer = null; save(); }, 400);
  }, [state.db]);
  // A booking action on the server: unsaved changes are saved first (e.g. a new address), then the server
  // runs the action on its own copy and answers with the family's updated data.
  const onServer = async (action, args) => {
    const S = sync.current;
    clearTimeout(S.timer); S.timer = null;
    S.acting = true;
    try {
      if (S.on) await save();
      const r = await postAction(S.base, { customer: ref.current.db.customer.id, action, args, ...(fixedClock() && { clock: nowRef(ref.current) }) });
      S.on = true;
      applyServer(r);
      return { ...r.result, db: ref.current.db };
    } catch (e) {
      if (e.status === 401) { forget(); return { error: 'Please sign in again.' }; }
      return e.status ? { error: e.message } : { error: 'Could not reach Cradlewell. Check your internet connection and try again.', offline: true };
    } finally { S.acting = false; }
  };
  // Runs an action on the server when the app uses one, else here (offline demo). Always answers a promise.
  const run = async (action, args, local) => {
    if (online()) return onServer(action, args);
    const s = ref.current;
    const out = local(s);
    if (!out.error) commit({ ...s, db: out.db });
    return out;
  };
  const update = (fn) => commit(fn(ref.current));
  const now = nowRef(state); // real IST date and time, fresh on every render (the app re-renders each second)

  const actions = {
    toast: setToast,
    setDraft: (patch) => update((s) => ({ ...s, draft: { ...s.draft, payKey: null, ...(typeof patch === 'function' ? patch(s.draft) : patch) } })),
    setNursing: (patch) => update((s) => ({ ...s, draft: { ...s.draft, payKey: null, nursing: { ...(s.draft.nursing || {}), ...patch } } })),
    startBooking: () => update((s) => ({ ...s, draft: emptyDraft(null) })),
    setDb: (fn) => update((s) => ({ ...s, db: fn(s.db) })),

    // Holds the nurse on this phone for 10 minutes while the family pays. With the server, paying books the
    // nurse there in one step, so if another family paid first this family is told before anything is confirmed.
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
    // A Cal.com expert is booked on the server inside this payment, never before it.
    async pay(method, outcome = 'success') {
      const s = ref.current;
      const isNursing = !!s.draft.nursing && !!s.draft.nurseId && s.draft.kind === 'nursing';
      const dropHold = (db) => (isNursing && s.draft.reservationId ? releaseReservation(db, s.draft.reservationId) : db);
      if (outcome !== 'success') {
        commit({ ...s, db: dropHold(s.db), draft: { ...s.draft, reservationId: null } });
        return { error: isNursing ? 'Payment failed (simulated). The nurse hold has been released.' : 'Payment failed (simulated). You have not been charged.' };
      }
      if (online()) {
        // Kept with the draft, so tapping Pay again after a lost answer is recognised by the server (no second booking).
        const payKey = s.draft.payKey || `K-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
        if (!s.draft.payKey) commit({ ...ref.current, draft: { ...ref.current.draft, payKey } });
        const out = await onServer('pay', { draft: { ...s.draft, payKey }, method });
        if (out.error) {
          // Not booked (e.g. another family paid for this nurse first): the hold here goes too.
          if (isNursing) commit({ ...ref.current, db: dropHold(ref.current.db), draft: { ...ref.current.draft, reservationId: null } });
          return { error: out.error, offline: out.offline };
        }
        commit({ db: isNursing && s.draft.reservationId ? releaseReservation(ref.current.db, s.draft.reservationId, 'converted') : ref.current.db, draft: emptyDraft(s.draft.stage) });
        return { booking: out.booking };
      }
      const ctx = { now: nowRef(s), nowMs: Date.now(), method };
      const out = isNursing ? confirmNursingBooking(s.db, s.draft, ctx)
        : s.draft.kind === 'package' ? confirmPackageBooking(s.db, s.draft, ctx) : confirmConsultBooking(s.db, s.draft, ctx);
      if (out.error) { commit({ ...s, db: out.db, draft: isNursing ? { ...s.draft, reservationId: null } : s.draft }); return { error: out.error }; }
      commit({ db: out.db, draft: emptyDraft(s.draft.stage) });
      return { booking: out.booking };
    },
    requestReplacement: (planId, data) => run('replace', { planId, data }, (s) => requestReplacement(s.db, planId, data, nowRef(s))),
    // The customer books one included consultation (not yoga) at a free time.
    scheduleSession: (input) => run('scheduleSession', input, (s) => schedulePackageSession(s.db, input, nowRef(s), s.db.externalExpertSlots ?? [], { byCustomer: true })),
    swapYoga: (bookingId, optionId) => run('swapYoga', { bookingId, optionId }, (s) => swapYoga(s.db, bookingId, optionId, nowRef(s), Date.now())),
    scheduleYoga: (input) => run('scheduleYoga', input, (s) => scheduleYogaClasses(s.db, input, nowRef(s))),
    reschedule: (sessionId, date, time) => run('reschedule', { sessionId, date, time }, (s) => rescheduleSession(s.db, sessionId, date, time, nowRef(s))),
    enquire: (data) => run('enquire', data, (s) => ({ db: submitEnquiry(s.db, data, nowRef(s)) })),
    markRead: (id) => update((s) => ({ ...s, db: { ...s.db, notifications: readNotifications(s.db.notifications, [id], nowRef(s)) } })),
    markAllRead: () => update((s) => ({ ...s, db: { ...s.db, notifications: readNotifications(s.db.notifications, null, nowRef(s)) } })),
    // Test-only clock controls (shown in Profile > Demo tools when the clock is pinned).
    setClock: (time) => update((s) => ({ ...s, db: { ...s.db, demoClock: { ...s.db.demoClock, time } } })),
    shiftClock: (mins) => update((s) => ({ ...s, db: { ...s.db, demoClock: { ...s.db.demoClock, time: fromMin(Math.min(1439, Math.max(0, toMin(s.db.demoClock.time) + mins))) } } })),
    // Demo tools. Offline demo: replace the data on this phone. Signed in: Load demo shows sample bookings on this
    // phone only (the server is not changed); Delete demo goes back to the account's own data from the server.
    resetDemo: (persona = 'new') => { commit({ db: buildSeed(persona), draft: emptyDraft() }); },
    async loadDemo() {
      const S = sync.current;
      // The account's own unsaved changes are saved first; if that is not possible, nothing is replaced.
      const unsaved = sessionRef.current && !demoRef.current && ownKey(ref.current.db) !== S.lastKey;
      if (unsaved && !(S.on && await save())) return { error: 'Connect to the internet to save your changes first.' };
      clearTimeout(S.timer); S.timer = null;
      localStorage.setItem(DEMO_KEY, '1'); demoRef.current = true; setDemo(true);
      S.on = false;
      commit({ db: buildSeed('existing'), draft: emptyDraft() });
    },
    deleteDemo() {
      localStorage.removeItem(DEMO_KEY); demoRef.current = false; setDemo(false);
      const s = sessionRef.current;
      if (!s) { commit({ db: buildSeed('new'), draft: emptyDraft() }); return; }
      localStorage.removeItem(SYNC_KEY);
      Object.assign(sync.current, { on: false, customerVersion: null, lastKey: null });
      commit({ db: accountDb(s), draft: emptyDraft() });
      sync.current.connect?.();
    },
    logout: () => (sessionRef.current ? forget() : update((s) => ({ ...s, db: { ...s.db, loggedIn: false } }))),
    // After sign up, sign in or Google: keep the account and load its data from the server.
    signedIn(out) {
      const next = { customerId: out.customerId, name: out.name, token: out.token };
      localStorage.setItem(SESSION_KEY, JSON.stringify(next));
      localStorage.removeItem(SYNC_KEY);
      localStorage.removeItem(DEMO_KEY); demoRef.current = false; setDemo(false);
      setToken(next.token); sessionRef.current = next; setSession(next);
      Object.assign(sync.current, { on: false, customerVersion: null, lastKey: null });
      commit({ db: accountDb(next), draft: emptyDraft() });
      sync.current.connect?.();
    },
    login: () => update((s) => ({ ...s, db: { ...s.db, loggedIn: true } })),
  };

  return html`<${Ctx.Provider} value=${{ db: state.db, draft: state.draft, session, demo, needsAuth, apiBase: sync.current.base, now, fixedClock: fixedClock(), nowMs: Date.now(), ...actions }}>
    ${children}
    ${toastMsg && html`<div class="toast" role="status">${toastMsg}</div>`}
  <//>`;
}

// Tests pin the clock with localStorage "cradlewell:clock" = "fixed"; everyone else gets the real time.
const fixedClock = () => { try { return localStorage.getItem(FIXED_CLOCK_KEY) === 'fixed'; } catch { return false; } };
const nowRef = (s) => (fixedClock() ? s.db.demoClock : realNowIST());
