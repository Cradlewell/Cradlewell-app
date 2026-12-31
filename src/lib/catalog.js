// Read-only catalogue: services, eligibility rules, professionals, nurses, packages.
import services from '../data/services.js';
import rules from '../data/eligibility.js';
import professionals from '../data/professionals.js';
import nurses from '../data/nurses.js';
import packages from '../data/packages.js';
import { DEMO_MODE, SHIFT_OPTIONS } from '../config.js';
import { fmtTimeRange, dow, toMin, fromMin } from './dates.js';

export { services, rules, professionals, nurses };

export const babyAges = rules.babyAges;
const babyAgeLabel = (id) => babyAges.find((a) => a.id === id)?.label ?? id;

// Team members removed in the dashboard: kept only by name for families' booking history.
const removed = new Map();
const formerMember = (id, name = 'Former team member', designation = '') => ({
  id, name, designation, role: 'removed', removed: true, sample: false, active: false, photo: '', qualification: '', experience: 0,
  languages: [], specialisations: [], education: [], certifications: [], about: '', services: [], skills: [], shiftTypes: [], weeklyOff: [0],
  schedule: { workDays: [], slots: [] }, leave: [],
});
// Records the names saved on bookings of people who are no longer in the team.
export function setRemoved(items) {
  removed.clear();
  for (const x of items) if (x.proName && !removed.has(x.proId)) removed.set(x.proId, formerMember(x.proId, x.proName, x.proDesignation));
}
export const getPerson = (id) => professionals.find((p) => p.id === id) ?? nurses.find((p) => p.id === id)
  ?? (id ? removed.get(id) ?? formerMember(id) : undefined);

// Replaces the built-in team with the one from the admin dashboard (MySQL), in place,
// so every screen and rule sees new or edited experts and nurses.
export function setCatalog(list) {
  professionals.splice(0, professionals.length, ...list.filter((p) => p.role !== 'nurse'));
  nurses.splice(0, nurses.length, ...list.filter((p) => p.role === 'nurse'));
}
export const getService = (id) => services.find((s) => s.id === id);
export const isBuiltIn = (id) => BUILT_IN.has(id);
// Two service names count as the same when they differ only in capitals, spaces or punctuation
// ("Baby sleep-coaching" = "Baby Sleep Coaching").
export const nameKey = (x) => String(x ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
// The other service already called this (by its name or short name), or undefined.
export const sameNamed = (name, exceptId) => services.find((s) => s.id !== exceptId && nameKey(name)
  && (nameKey(s.name) === nameKey(name) || nameKey(s.short) === nameKey(name)));

// Services added in the admin dashboard (MySQL), merged in place into the services, their booking options and
// who can book them, so every screen and rule sees them like the built-in ones. An inactive one keeps its name
// (for past bookings) but nobody can book it. Calling again replaces the previous list.
// An entry with a built-in service's ID renames it (name, short name, about) and, when it has options, replaces its
// booking options (sessions, minutes, prices set in the dashboard); its rules of who can book it stay.
// removed: families can no longer book it on its own (it keeps its name for past bookings). A removed built-in
// service still comes inside the packages that include it.
const BUILT_IN = new Map(services.map((s) => [s.id, { name: s.name, short: s.short, about: s.about, pregnancy: rules.pregnancy[s.id], postpartum: rules.postpartum[s.id] }]));
// The standard booking options of each built-in service, put back when the dashboard's own are gone.
const BUILT_OPTIONS = new Map(Object.entries(packages.consultation).filter(([id]) => BUILT_IN.has(id)));
const restoreRule = (stage, id, v) => { if (v) rules[stage][id] = v; else delete rules[stage][id]; };
export function setCustomServices(list) {
  for (let i = services.length - 1; i >= 0; i--) {
    const id = services[i].id;
    if (BUILT_IN.has(id)) {
      const { pregnancy, postpartum, ...names } = BUILT_IN.get(id);
      Object.assign(services[i], names, { removed: false });
      if (CLASS_SERVICES.includes(id)) services[i].group = defaultClass(id);
      if (BUILT_OPTIONS.has(id)) packages.consultation[id] = BUILT_OPTIONS.get(id);
      restoreRule('pregnancy', id, pregnancy); restoreRule('postpartum', id, postpartum);
      continue;
    }
    services.splice(i, 1);
    delete packages.consultation[id]; delete rules.pregnancy[id]; delete rules.postpartum[id];
  }
  for (const s of list) {
    if (BUILT_IN.has(s.id)) {
      Object.assign(getService(s.id), { name: s.name, short: s.short, about: s.about || BUILT_IN.get(s.id).about, removed: !!s.removed });
      if (s.removed) { delete rules.pregnancy[s.id]; delete rules.postpartum[s.id]; }
      if (CLASS_SERVICES.includes(s.id) && s.group) getService(s.id).group = withLabel(allDays(s.id, s.group)); // class times set in the dashboard
      if (s.options?.length) packages.consultation[s.id] = s.options; // sessions and prices set in the dashboard
      continue;
    }
    services.push({ id: s.id, name: s.name, short: s.short, about: s.about, kind: 'expert', icon: s.icon || 'sparkles', custom: true, active: s.active,
      removed: !!s.removed, group: withLabel(s.group) });
    packages.consultation[s.id] = s.options;
    if (!s.active || s.removed) continue;
    if (s.pregnancy) rules.pregnancy[s.id] = s.pregnancy;
    if (s.postpartum?.length) rules.postpartum[s.id] = s.postpartum;
  }
}

// Booking options of a service. With an expert, each price is that expert's own (set in the admin dashboard),
// else the standard catalogue price.
export const consultOptions = (serviceId, pro) => (packages.consultation[serviceId] ?? [])
  .map((o) => (pro?.prices?.[o.id] > 0 ? { ...o, price: pro.prices[o.id] } : o));
export const getConsultOption = (serviceId, optionId, pro) => consultOptions(serviceId, pro).find((o) => o.id === optionId);

// Demo-only packages (e.g. Weekly Day Care) stay hidden in production until approved.
// withExpert: true = the 'With expert' packages (nursing plus expert sessions), false = nurse only, undefined = all.
// Shortest first (by service days), so a package added in the dashboard takes its place in the list.
export const nursingPackages = (withExpert) => packages.nursing.filter((p) => p.enabled && !p.extension && (DEMO_MODE || !p.demoOnly)
  && (withExpert === undefined || !!p.withExpert === withExpert)).sort((a, b) => a.serviceDays - b.serviceDays);
// Extending care: the same packages as a new booking, of the plan's kind (nurse + expert packages have no 3-day trial).
export const extensionPackages = (withExpert) => nursingPackages(!!withExpert);
// Night care costs more (nightPrice); packages without one cost the same day or night.
export const packagePrice = (pkg, shiftType) => (shiftType === 'night' && pkg.nightPrice) || pkg.price;
export const getNursingPackage = (id) => packages.nursing.find((p) => p.id === id);

// Packages edited or added in the admin dashboard (MySQL), merged in place into the built-in ones, so every screen
// and the server's booking rules see the same names and prices. list: [{ id, kind: 'nursing' | 'pregnancy' |
// 'pregnancy-prices', data }]. For a built-in package, data holds only the fields changed; for a new one, all of it.
// Packages are never deleted (past bookings keep them): one taken off sale has enabled: false.
const copy = (x) => JSON.parse(JSON.stringify(x));
const BUILT_PACKAGES = { nursing: copy(packages.nursing), pregnancy: copy(packages.pregnancy), prices: copy(packages.pregnancyPrices) };
export const isBuiltInPackage = (id) => BUILT_PACKAGES.nursing.some((p) => p.id === id) || BUILT_PACKAGES.pregnancy.some((p) => p.id === id);
export function setPackageEdits(list) {
  for (const kind of ['nursing', 'pregnancy']) {
    const mine = list.filter((e) => e.kind === kind);
    const merged = BUILT_PACKAGES[kind].map((p) => ({ ...copy(p), ...(mine.find((e) => e.id === p.id)?.data ?? {}) }));
    for (const e of mine) if (!merged.some((p) => p.id === e.id)) merged.push({ ...copy(e.data), id: e.id, custom: true });
    packages[kind].splice(0, packages[kind].length, ...merged);
  }
  const prices = packages.pregnancyPrices;
  for (const k of Object.keys(prices)) delete prices[k];
  Object.assign(prices, copy(BUILT_PACKAGES.prices), copy(list.find((e) => e.kind === 'pregnancy-prices')?.data ?? {}));
  // Shift timings set in the dashboard (kind 'shift-timings', data { day: [...], night: [...] }) replace the built-in ones.
  const timings = list.find((e) => e.kind === 'shift-timings')?.data;
  for (const t of ['day', 'night']) SHIFT_OPTIONS[t].splice(0, SHIFT_OPTIONS[t].length, ...copy(timings?.[t]?.length ? timings[t] : BUILT_SHIFTS[t]));
}
const BUILT_SHIFTS = copy(SHIFT_OPTIONS);

// The shift timings a family can choose with a package: { id, start, end, packages? }. A timing with a packages list
// is only for those packages (chosen in each package's form in the dashboard); one without is for all of them.
// A package left with none gets them all, so it can always be booked.
export const timingFor = (t, pkg) => !t.packages || t.packages.includes(pkg?.id);
export function shiftOptionsFor(pkg, shiftType) {
  const all = SHIFT_OPTIONS[shiftType] ?? [];
  const mine = all.filter((t) => timingFor(t, pkg));
  return mine.length ? mine : all;
}

// Pregnancy care: combination packages only. For a month: the ones on sale now.
const pregnancyOnSale = () => (packages.pregnancy ?? []).filter((p) => p.enabled && (DEMO_MODE || !p.demoOnly));
export const pregnancyPackages = (month) => pregnancyOnSale().filter((p) => month >= p.months[0] && month <= p.months[1]);
export const getPregnancyPackage = (id) => (packages.pregnancy ?? []).find((p) => p.id === id);

// Pregnancy packages are built by the family: for each service included that month they choose how many sessions
// (packages.pregnancyChoices: 0–6 for one-to-one services, 0/8/12/20 yoga classes, and Garbha Samskar 0 or that month's
// number, e.g. 8 in month 3 and 4 in month 4; 0 leaves it out).
// Prices: packages.pregnancyPrices. picks: { serviceId: number of sessions }; a service not in picks gets the month's
// suggested number. At least one session must be chosen.
export function pregnancyChoices(include) {
  const c = packages.pregnancyChoices?.[include.serviceId] ?? packages.pregnancyChoices?.default ?? [1];
  return c === 'month' ? [0, include.sessions] : c;
}
// Price of n sessions of a service: per session ("each") or a set price for that many classes. null: no price set.
export function pregnancyPrice(serviceId, n) {
  if (n === 0) return 0;
  const p = packages.pregnancyPrices?.[serviceId];
  if (!p) return null;
  if (p.each) return n * p.each;
  return p[String(n)] ?? null;
}
export function defaultPick(include) {
  return pregnancyChoices(include).reduce((best, n) => (best === null || Math.abs(n - include.sessions) < Math.abs(best - include.sessions) ? n : best), null);
}
export function pregnancySelection(pkg, picks = {}) {
  const includes = [];
  let amount = 0;
  for (const inc of pkg.includes) {
    const n = Object.hasOwn(picks, inc.serviceId) ? picks[inc.serviceId] : defaultPick(inc);
    if (!pregnancyChoices(inc).includes(n)) return { error: 'Choose the sessions again.' };
    if (n === 0) continue; // left out
    const price = pregnancyPrice(inc.serviceId, n);
    if (price === null) return { error: 'This package is not available right now.' };
    includes.push({ serviceId: inc.serviceId, sessions: n });
    amount += price;
  }
  if (!includes.length) return { error: 'Choose at least one service.' };
  return { includes, amount, sessions: includes.reduce((a, i) => a + i.sessions, 0) };
}
export const PACKAGE_SERVICE_ID = 'pregnancy-package';
// Garbha Samskar's class time until the admin dashboard sets one (packages.garbhaClass).
export const GARBHA_CLASS = packages.garbhaClass;
// A service taught as one group class at fixed weekly times ({days, start, end, label}); null when one-to-one.
// Families do not choose a time: everyone booked joins the same classes.
export const groupClass = (serviceId) => getService(serviceId)?.group ?? null;
const DAY_NAMES = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
// A class can run at more than one time on its days (prenatal yoga: a morning and an evening batch). The family picks
// the time with the first class, and all its classes are at that time.
export const classTimes = (c) => (c?.times?.length ? c.times : c ? [{ start: c.start, end: c.end }] : []);
const ONE_DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
// "Monday to Friday" for 3 or more days in a row, else "Mondays and Thursdays".
const dayLabel = (days) => (days.length >= 3 && days.every((d, i) => !i || d === days[i - 1] + 1)
  ? `${ONE_DAY[days[0]]} to ${ONE_DAY[days.at(-1)]}` : days.map((d) => DAY_NAMES[d]).join(', ').replace(/, ([^,]*)$/, ' and $1'));
const classLabel = (c) => `${dayLabel(c.days)}, ${classTimes(c).map((t) => fmtTimeRange(t.start, t.end)).join(' or ')}`;
// Built-in services taught as group classes. The admin dashboard sets each one's class days and time; until it does,
// they keep these. Families choose their first class; the others follow on the next class days at the same time.
export const CLASS_SERVICES = ['garbha-samskar', 'prenatal-yoga', 'postnatal-yoga'];
export const CLASS_REQUIRED = CLASS_SERVICES; // packages include these classes, so they always have a time
const DEFAULT_CLASS = { 'garbha-samskar': GARBHA_CLASS,
  'prenatal-yoga': { days: [1, 3], times: [{ start: '08:00', end: '09:00' }, { start: '18:30', end: '19:30' }] },
  'postnatal-yoga': { days: [2, 5], times: [{ start: '07:00', end: '08:00' }] } };
// start/end: the first time (the default when none is chosen); times: every time the class runs.
const withLabel = (c) => { if (!c) return null; const times = classTimes(c); return { days: c.days, start: times[0].start, end: times[0].end, times, label: classLabel(c) }; };
// The class at one of its times (start), or at its first time when start is not given; null when it does not run then.
export function classAt(cls, start) {
  const t = cls && (start ? classTimes(cls).find((x) => x.start === start) : classTimes(cls)[0]);
  return t ? { ...cls, start: t.start, end: t.end, times: [t], label: classLabel({ days: cls.days, ...t }) } : null;
}
// Garbha Samskar with a teacher on Cal.com: the class times come from her Cal.com, not from the fixed class time. The
// family picks the first class from her free times; the others follow weekly, on the same day at the same time.
const CAL_TIMED_CLASSES = ['garbha-samskar'];
export const calTimedClass = (serviceId, pro) => CAL_TIMED_CLASSES.includes(serviceId) && !!pro?.calUrl;
// That weekly class, from a first class on `date` at `start` (one of her Cal.com free times); null without both.
export function calClass(date, start, minutes) {
  if (!date || !start) return null;
  const days = [dow(date)], end = fromMin(toMin(start) + minutes);
  return { days, start, end, times: [{ start, end }], label: classLabel({ days, start, end }) };
}
// Prenatal and postnatal yoga: the days depend on how many classes are bought: 8 classes on Tuesdays and Thursdays,
// 12 on Mondays, Wednesdays and Fridays, 20 Monday to Friday (postnatal: 1 and 4 classes also on Tuesdays and
// Thursdays). The class times stay the class's own.
const YOGA_DAYS = { 8: [2, 4], 12: [1, 3, 5], 20: [1, 2, 3, 4, 5] };
const DAYS_BY_COUNT = { 'prenatal-yoga': YOGA_DAYS, 'postnatal-yoga': { 1: [2, 4], 4: [2, 4], ...YOGA_DAYS } };
export const classDaysFor = (serviceId, sessions) => DAYS_BY_COUNT[serviceId]?.[sessions] ?? null;
export const classDaysLabel = (days) => dayLabel(days);
// Days (counted from the first class, which is day 1) in which every class must be done, extra classes for missed
// ones included: prenatal yoga 8 classes in 35 days, 12 in 40, 20 in 45. No extra class after that.
const VALID_BY_COUNT = { 'prenatal-yoga': { 8: 35, 12: 40, 20: 45 } };
export const classValidDays = (serviceId, sessions) => VALID_BY_COUNT[serviceId]?.[sessions] ?? null;
export const MAKEUP_SERVICES = Object.keys(VALID_BY_COUNT);
// The class for a number of classes bought: on that number's days (above), else on the class's own days.
export function classForCount(cls, serviceId, sessions) {
  const days = cls && classDaysFor(serviceId, sessions);
  return days ? withLabel({ ...cls, days }) : cls;
}
// The class as a whole runs on every one of those days (the teacher's calendar is closed then, and its label says so).
const allDays = (id, c) => (c && DAYS_BY_COUNT[id] ? { ...c, days: [...new Set(Object.values(DAYS_BY_COUNT[id]).flat())].sort() } : c);
const defaultClass = (id) => withLabel(allDays(id, DEFAULT_CLASS[id]));
for (const id of CLASS_SERVICES) { const s = getService(id); if (s) s.group = defaultClass(id); }
// Length of one session of a service (its single-session option).
export const sessionMinutes = (serviceId) => {
  const opts = packages.consultation[serviceId] ?? [];
  return (opts.find((o) => o.sessions === 1) ?? opts[0])?.duration ?? 45;
};
// A booking's name as customers see it.
export function bookingTitle(b) {
  if (b.type === 'nursing') return getNursingPackage(b.packageId)?.name ?? b.optionLabel;
  if (b.type === 'package') return getPregnancyPackage(b.packageId)?.name ?? b.optionLabel;
  return getService(b.serviceId)?.name ?? b.optionLabel;
}

export function stageLabel(stage) {
  if (!stage) return '';
  if (stage.type === 'pregnancy') return `Pregnancy — Month ${stage.month}`;
  return `Postpartum — ${stage.age === 'hospital' ? 'Baby in hospital' : `Baby ${babyAgeLabel(stage.age)}`}`;
}

// Services a customer can newly enrol in for a care stage. Commercial catalogue
// rules only: professional suitability assessments still apply afterwards.
export function eligibleServices(stage) {
  if (!stage) return [];
  return services.filter((s) => isEligible(s.id, stage));
}

export function isEligible(serviceId, stage) {
  if (stage.type === 'pregnancy') {
    const range = rules.pregnancy[serviceId];
    return !!range && stage.month >= range[0] && stage.month <= range[1];
  }
  const ages = rules.postpartum[serviceId];
  return !!ages && ages.includes(stage.age);
}

// Babies still in hospital can enquire about nursing but not book immediate home care.
export function isEnquiryOnly(serviceId, stage) {
  const list = rules.enquiryOnly?.[stage?.type]?.[serviceId];
  return !!list && list.includes(stage.age);
}

// Online sessions included in a nurse + expert package ("2 online lactation sessions") as { label, serviceId, sessions }.
const INCLUDE_SERVICE = [[/lactation/i, 'lactation'], [/wellness|mental/i, 'mental-wellness'], [/yoga/i, 'postnatal-yoga'], [/nutrition/i, 'nutrition']];
export function expertIncludes(pkg) {
  // Online sessions only: rescue nights are nurse visits (see rescueState in bookings.js).
  return (pkg?.withExpert ? pkg.includes ?? [] : []).filter((x) => typeof x === 'string' && !/rescue night/i.test(x)).map((label) => ({
    label: label[0].toUpperCase() + label.slice(1),
    serviceId: INCLUDE_SERVICE.find(([re]) => re.test(label))?.[1] ?? null,
    sessions: Number(label.match(/^\d+/)?.[0] ?? 1),
  }));
}

// What a family can take instead of all the yoga classes in a nurse + expert package.
export const yogaSwapOptions = (pkg) => pkg?.yogaSwap ?? [];
// The included sessions a package's swap replaces: its postnatal yoga classes, unless the package names another
// included service (swapFrom: lactation, mental-wellness or nutrition). swapWhat: how families read it.
export const swapFrom = (pkg) => pkg?.swapFrom ?? 'postnatal-yoga';
export const swapWhat = (pkg) => (swapFrom(pkg) === 'postnatal-yoga' ? 'yoga classes' : `${(getService(swapFrom(pkg))?.short ?? swapFrom(pkg)).toLowerCase()} sessions`);

// Every active expert (the team from the admin dashboard; a live app never has the built-in sample ones), in the
// dashboard's order, and what each one offers as set there: "Lactation, Nutrition".
export const activeExperts = () => professionals.filter((p) => p.role === 'consultant' && p.active !== false && !p.removed);
export const expertLabel = (p) => (p.services ?? []).filter((id) => id !== 'free-consult')
  .map((id) => getService(id)?.name.replace(/ (Consultation|Guidance)$/, '')).filter(Boolean).join(', ');
export const expertsForService = (serviceId) => professionals.filter((p) => p.active !== false && p.services.includes(serviceId));
