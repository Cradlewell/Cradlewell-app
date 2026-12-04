// Read-only catalogue: services, eligibility rules, professionals, nurses, packages.
import services from '../data/services.js';
import rules from '../data/eligibility.js';
import professionals from '../data/professionals.js';
import nurses from '../data/nurses.js';
import packages from '../data/packages.js';
import { DEMO_MODE } from '../config.js';

export { services, rules, professionals, nurses };

export const babyAges = rules.babyAges;
export const babyAgeLabel = (id) => babyAges.find((a) => a.id === id)?.label ?? id;

// Team members removed in the dashboard: kept only by name for families' booking history.
const removed = new Map();
export const formerMember = (id, name = 'Former team member', designation = '') => ({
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
export const nursingPackages = () => packages.nursing.filter((p) => p.enabled && !p.extension && (DEMO_MODE || !p.demoOnly));
export const extensionPackages = () => packages.nursing.filter((p) => p.enabled && p.extension);
// Night care costs more on extensions; every other package has one price.
export const packagePrice = (pkg, shiftType) => (shiftType === 'night' && pkg.nightPrice) || pkg.price;
export const getNursingPackage = (id) => packages.nursing.find((p) => p.id === id);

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

export const expertsForService = (serviceId) => professionals.filter((p) => p.active !== false && p.services.includes(serviceId));
