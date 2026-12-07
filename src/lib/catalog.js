// Read-only catalogue: services, eligibility rules, professionals, nurses, packages.
import services from '../data/services.js';
import rules from '../data/eligibility.js';
import professionals from '../data/professionals.js';
import nurses from '../data/nurses.js';
import packages from '../data/packages.js';
import { DEMO_MODE } from '../config.js';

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

export const consultOptions = (serviceId) => packages.consultation[serviceId] ?? [];
export const getConsultOption = (serviceId, optionId) => consultOptions(serviceId).find((o) => o.id === optionId);

// Demo-only packages (e.g. Weekly Day Care) stay hidden in production until approved.
// withExpert: true = the 'With expert' packages (nursing plus expert sessions), false = nurse only, undefined = all.
export const nursingPackages = (withExpert) => packages.nursing.filter((p) => p.enabled && !p.extension && (DEMO_MODE || !p.demoOnly)
  && (withExpert === undefined || !!p.withExpert === withExpert));
export const extensionPackages = () => packages.nursing.filter((p) => p.enabled && p.extension);
// Night care costs more (nightPrice); packages without one cost the same day or night.
export const packagePrice = (pkg, shiftType) => (shiftType === 'night' && pkg.nightPrice) || pkg.price;
export const getNursingPackage = (id) => packages.nursing.find((p) => p.id === id);

// Pregnancy care: combination packages only. For a month: the ones on sale now, and the ones that open later.
const pregnancyOnSale = () => (packages.pregnancy ?? []).filter((p) => p.enabled && (DEMO_MODE || !p.demoOnly));
export const pregnancyPackages = (month) => pregnancyOnSale().filter((p) => month >= p.months[0] && month <= p.months[1]);
export const laterPregnancyPackages = (month) => pregnancyOnSale().filter((p) => p.months[0] > month).sort((a, b) => a.months[0] - b.months[0]);
// One line of a package's "includes": a single session is one-to-one ("1-to-1 Nutrition Consultation").
export const includeText = (i) => { const name = (getService(i.serviceId)?.name ?? i.serviceId) + (i.note ? ` ${i.note}` : ''); return i.sessions === 1 ? `1-to-1 ${name}` : `${i.sessions} × ${name}`; };
export const getPregnancyPackage = (id) => (packages.pregnancy ?? []).find((p) => p.id === id);
export const PACKAGE_SERVICE_ID = 'pregnancy-package';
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
  if (getService(serviceId)?.packageOnly) return false; // e.g. childbirth education: only inside packages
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
  return (pkg?.withExpert ? pkg.includes ?? [] : []).filter((x) => typeof x === 'string').map((label) => ({
    label: label[0].toUpperCase() + label.slice(1),
    serviceId: INCLUDE_SERVICE.find(([re]) => re.test(label))?.[1] ?? null,
    sessions: Number(label.match(/^\d+/)?.[0] ?? 1),
  }));
}

// What a family can take instead of all the yoga classes in a nurse + expert package.
export const yogaSwapOptions = (pkg) => pkg?.yogaSwap ?? [];

export const expertsForService = (serviceId) => professionals.filter((p) => p.active !== false && p.services.includes(serviceId));
