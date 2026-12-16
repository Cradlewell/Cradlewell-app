// Offers made in the admin dashboard: money off between two dates, on expert services and/or the packages below.
// The server sends them to the app (Home banner, prices on the booking screens) and applies the same rule when it
// books, so the family pays what the app showed. Extending a nurse booking is never discounted.
export const offers = [];
export function setOffers(list) { offers.splice(0, offers.length, ...list); }

// What an offer can be for besides an expert service (whose service id is used).
// Shapes an uploaded banner image can have on Home (width:height).
export const BANNER_RATIOS = ['16:9', '3:2', '4:3', '1:1'];

export const PACKAGE_TARGETS = [
  { id: 'pregnancy-care', name: 'Pregnancy Care packages' },
  { id: 'nurse-expert', name: 'Nurse + Expert packages' },
  { id: 'nurse-only', name: 'Nurse only packages' },
];
export const nursingTarget = (pkg) => (pkg?.withExpert ? 'nurse-expert' : 'nurse-only');

// The offers this family can use on this date. An offer for first bookings only is for families with no booking yet.
export const liveOffers = (db, date) => offers.filter((o) => o.active && o.from <= date && date <= o.to
  && (!o.firstOnly || !db?.bookings?.some((b) => b.status !== 'cancelled')));

// The best offer on this price of this service or package type (PACKAGE_TARGETS): { offer, discount, price } (offer null, discount 0: none).
// shift: a nurse package's 'day' or 'night' (an offer can be for one shift only).
// scope: { month } for a pregnancy package (the family's month of pregnancy) or { packageId } for a nurse package: an
// offer can be for some months (months: [from, to]) or some nurse packages (packages: [ids]) only; empty means all. An offer of kind 'none' is only a
// banner (a marketing message) and takes nothing off. At least ₹1 is always paid, so a discounted booking is still a payment.
export function withOffer(db, date, target, price, shift, scope = {}) {
  let best = { offer: null, discount: 0, price };
  if (!(price > 1)) return best;
  for (const o of liveOffers(db, date)) {
    if (o.kind === 'none' || !o.services.includes(target)) continue;
    if (shift && o.shift && o.shift !== 'any' && o.shift !== shift) continue;
    if (target === 'pregnancy-care' && o.months && !(scope.month >= o.months[0] && scope.month <= o.months[1])) continue;
    if (target !== 'pregnancy-care' && PACKAGE_TARGETS.some((t) => t.id === target) && o.packages?.length && !o.packages.includes(scope.packageId)) continue;
    const discount = Math.min(price - 1, o.kind === 'percent' ? Math.round((price * o.value) / 100) : o.value);
    if (discount > best.discount) best = { offer: o, discount, price: price - discount };
  }
  return best;
}

// "20% off" or "₹200 off".
export const offerLabel = (o) => (o.kind === 'none' ? '' : o.kind === 'percent' ? `${o.value}% off` : `₹${o.value.toLocaleString('en-IN')} off`);
