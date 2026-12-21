// Visit feedback words, shared by the family's pop-up (src/ui/rating.js) and the admin Nurses tab.
export const WORDS = ['', 'Poor', 'Not great', 'Okay', 'Good', 'Excellent'];
// "What could {nurse} do better?", one choice (keys: NURSE_TOPICS in server/api.mjs).
// Which visits ask for feedback: the first visit of a plan, then every 3rd one after it (the 4th, 7th, 10th…), and the
// last one. dates: the plan's visit days, sorted ('YYYY-MM-DD').
export const RATE_EVERY = 3;
export function asksFeedback(dates, date) {
  const i = dates.indexOf(date);
  return i >= 0 && (i % RATE_EVERY === 0 || i === dates.length - 1);
}
export const NURSE_TOPICS = [
  ['behaviour', 'Behaviour and communication'], ['hygiene', 'Hygiene and cleanliness'], ['punctuality', 'Punctuality'],
  ['feeding', 'Feeding and breastfeeding support'], ['satisfied', 'Satisfied with the service'], ['other', 'Other'],
];
