// Demo dataset (JSON content). Edit values here; screens never hard-code them.
export default {
  "_note": "All prices are demonstration values. Change them here; no screen hard-codes a price.",
  "consultation": {
    "lactation": [
      { "id": "lac-single", "label": "1-to-1 session", "sessions": 1, "duration": 45, "price": 1000 },
      { "id": "lac-3", "label": "3 sessions (1-to-1)", "sessions": 3, "duration": 45, "price": 3000, "frequencyDays": 7, "validityDays": 45 }
    ],
    "lactation-prep": [
      { "id": "lacp-single", "label": "1-to-1 session", "sessions": 1, "duration": 45, "price": 1000 }
    ],
    "prenatal-yoga": [
      { "id": "pyoga-8", "label": "8 sessions", "sessions": 8, "duration": 45, "price": 4200, "frequencyDays": 7, "validityDays": 35 },
      { "id": "pyoga-12", "label": "12 sessions", "sessions": 12, "duration": 45, "price": 5400, "frequencyDays": 7, "validityDays": 40 },
      { "id": "pyoga-20", "label": "20 sessions", "sessions": 20, "duration": 45, "price": 6400, "frequencyDays": 7, "validityDays": 45 }
    ],
    "postnatal-yoga": [
      { "id": "nyoga-8", "label": "8 sessions", "sessions": 8, "duration": 45, "price": 4200, "frequencyDays": 7, "validityDays": 35 },
      { "id": "nyoga-12", "label": "12 sessions", "sessions": 12, "duration": 45, "price": 5400, "frequencyDays": 7, "validityDays": 40 },
      { "id": "nyoga-20", "label": "20 sessions", "sessions": 20, "duration": 45, "price": 6400, "frequencyDays": 7, "validityDays": 45 }
    ],
    "mental-wellness": [
      { "id": "mw-single", "label": "1-to-1 session", "sessions": 1, "duration": 45, "price": 4500 },
      { "id": "mw-2", "label": "2 sessions (1-to-1)", "sessions": 2, "duration": 45, "price": 9000, "frequencyDays": 7, "validityDays": 30 },
      { "id": "mw-4", "label": "4 sessions (1-to-1)", "sessions": 4, "duration": 45, "price": 18000, "frequencyDays": 7, "validityDays": 60 }
    ],
    "nutrition": [
      { "id": "nut-single", "label": "1-to-1 session", "sessions": 1, "duration": 30, "price": 5000 },
      { "id": "nut-2", "label": "2 sessions (1-to-1)", "sessions": 2, "duration": 30, "price": 10000, "frequencyDays": 14, "validityDays": 45 },
      { "id": "nut-4", "label": "4 sessions (1-to-1)", "sessions": 4, "duration": 30, "price": 20000, "frequencyDays": 14, "validityDays": 90 }
    ],
    "garbha-samskar": [
      { "id": "gs-4", "label": "4 sessions", "sessions": 4, "duration": 45, "price": 1700, "frequencyDays": 7, "validityDays": 35 },
      { "id": "gs-8", "label": "8 sessions", "sessions": 8, "duration": 45, "price": 3500, "frequencyDays": 7, "validityDays": 63 }
    ],
    "birth-prep": [
      { "id": "bp-single", "label": "1-to-1 session", "sessions": 1, "duration": 60, "price": 1000 },
      { "id": "bp-2", "label": "2 sessions (1-to-1)", "sessions": 2, "duration": 60, "price": 2000, "frequencyDays": 7, "validityDays": 30 },
      { "id": "bp-4", "label": "4 sessions (1-to-1)", "sessions": 4, "duration": 60, "price": 4000, "frequencyDays": 7, "validityDays": 60 }
    ],
    "labour-prep": [
      { "id": "lp-single", "label": "1-to-1 session", "sessions": 1, "duration": 60, "price": 1000 },
      { "id": "lp-2", "label": "2 sessions (1-to-1)", "sessions": 2, "duration": 60, "price": 2000, "frequencyDays": 7, "validityDays": 30 }
    ],
    "starting-solids": [
      { "id": "ss-single", "label": "Guidance session", "sessions": 1, "duration": 30, "price": 700 }
    ],
    "free-consult": [
      { "id": "free-20", "label": "Free care consultation", "sessions": 1, "duration": 20, "price": 0 }
    ]
  },
  "_pregnancyChoicesNote": "How many sessions the family can choose for each service in a pregnancy package. 0 = leave the service out. \"month\" = 0 or the number set for that month in the package (e.g. Garbha Samskar: 8 in month 3, 4 in month 4). Each session costs the service's single-session price (consultation section).",
  "_garbhaClassNote": "Garbha Samskar is one group class a week at a fixed time (days: 0 = Sunday … 6 = Saturday). In a pregnancy package the family picks the first class and the rest follow on the next class days; the teacher's calendar is closed to other bookings at that time.",
  "garbhaClass": { "days": [4], "start": "11:00", "end": "12:00", "times": [{ "start": "11:00", "end": "12:00" }, { "start": "19:00", "end": "20:00" }] },
  "_pregnancyPricesNote": "Prices in pregnancy packages. A number list (e.g. yoga \"8\": 4200) is the price for that many sessions; \"each\" is per session (all one-to-one).",
  "pregnancyPrices": {
    "prenatal-yoga": { "8": 4200, "12": 5400, "20": 6400 },
    "garbha-samskar": { "4": 1700, "8": 3500 },
    "nutrition": { "each": 5000 },
    "birth-prep": { "each": 1000 },
    "labour-prep": { "each": 1000 },
    "mental-wellness": { "each": 4500 }
  },
  "pregnancyChoices": { "prenatal-yoga": [0, 8, 12, 20], "garbha-samskar": "month", "default": [0, 1, 2, 3, 4, 5, 6] },
  "_pregnancyNote": "Pregnancy care is sold only as combination packages, one per month of pregnancy. months: [first, last] month the package can be bought in; label: what the card shows (default: Month N). includes: service id + number of sessions (+ optional note shown after the name, e.g. yoga 'with labour preparation' from month 7). Services with 1 session are one-to-one; multi-session yoga and Garbha Samskar are classes. The family schedules each session, and the first class of each group class, after payment.",
  "pregnancy": [
    {"id": "preg-m3", "name": "Month 3 Pregnancy Care", "price": 10, "months": [3, 3], "label": "Month 3–4", "validityDays": 60, "enabled": true, "about": "Settle into pregnancy with Garbha Samskar, gentle yoga and good food.", "includes": [{"serviceId": "garbha-samskar", "sessions": 8}, {"serviceId": "prenatal-yoga", "sessions": 8}, {"serviceId": "nutrition", "sessions": 1}]},
    {"id": "preg-m4", "name": "Month 4 Pregnancy Care", "price": 10, "months": [4, 4], "validityDays": 30, "enabled": true, "about": "Garbha Samskar and yoga, with nutrition and emotional support.", "includes": [{"serviceId": "garbha-samskar", "sessions": 4}, {"serviceId": "prenatal-yoga", "sessions": 8}, {"serviceId": "nutrition", "sessions": 1}, {"serviceId": "mental-wellness", "sessions": 1}]},
    {"id": "preg-m5", "name": "Month 5 Pregnancy Care", "price": 10, "months": [5, 5], "validityDays": 30, "enabled": true, "about": "Stay strong and comfortable as your baby grows.", "includes": [{"serviceId": "prenatal-yoga", "sessions": 8}, {"serviceId": "nutrition", "sessions": 1}, {"serviceId": "mental-wellness", "sessions": 1}]},
    {"id": "preg-m6", "name": "Month 6 Pregnancy Care", "price": 10, "months": [6, 6], "validityDays": 30, "enabled": true, "about": "Keep moving, eat well and look after your mind.", "includes": [{"serviceId": "prenatal-yoga", "sessions": 8}, {"serviceId": "nutrition", "sessions": 1}, {"serviceId": "mental-wellness", "sessions": 1}]},
    {"id": "preg-m7", "name": "Month 7 Pregnancy Care", "price": 10, "months": [7, 7], "validityDays": 30, "enabled": true, "about": "Yoga that prepares you for labour, with nutrition and emotional support.", "includes": [{"serviceId": "prenatal-yoga", "sessions": 8}, {"serviceId": "nutrition", "sessions": 1}, {"serviceId": "mental-wellness", "sessions": 1}]},
    {"id": "preg-m8", "name": "Month 8 Pregnancy Care", "price": 10, "months": [8, 8], "validityDays": 30, "enabled": true, "about": "One-to-one childbirth education, labour preparation, nutrition and emotional support.", "includes": [{"serviceId": "birth-prep", "sessions": 1}, {"serviceId": "labour-prep", "sessions": 1}, {"serviceId": "nutrition", "sessions": 1}, {"serviceId": "mental-wellness", "sessions": 1}]},
    {"id": "preg-m9", "name": "Month 9 Pregnancy Care", "price": 10, "months": [9, 9], "validityDays": 30, "enabled": true, "about": "Final one-to-one childbirth education and labour preparation, with nutrition and emotional support.", "includes": [{"serviceId": "birth-prep", "sessions": 1}, {"serviceId": "labour-prep", "sessions": 1}, {"serviceId": "nutrition", "sessions": 1}, {"serviceId": "mental-wellness", "sessions": 1}]}
  ],
  "_nursingNote": "Nurse packages: 3, 15, 30 and 45 service days (working days: Sundays are off and are added at the end). Nurse-only per day / per night: 3 days 2500/3000, 15 days 1900/2200, 30 and 45 days 1700/2000; extensions 3 days, 1 week = 7, 2 weeks = 14, 1 month = 30 working days; day or night shift (nightPrice). The 15/30/45-day packages also come with expert sessions. Yoga classes are group classes, on days set by the number of classes (1, 4 or 8 on Tuesdays and Thursdays, 12 on Mondays, Wednesdays and Fridays, 20 Monday to Friday; 1 and 4 for postnatal only): postnatal 7:00-8:00 AM, prenatal 8:00-9:00 AM or 6:30-7:30 PM; Garbha Samskar on Thursdays, 11:00 AM-12:00 PM or 7:00-8:00 PM (DEFAULT_CLASS in src/lib/catalog.js); the family picks the first class; yogaSwap lists what a family can take instead of all its yoga classes (once, before the first class). A rescue night is one night shift by a nurse at home: day-service families choose the nights (any time, during or after care) and a free nurse in the app; night-service families arrange theirs with the care team. An extra night (extraShifts) is one more shift of the family's kind (day or night): the family chooses the date (any time) and a free nurse. The nurse-only and Nurse + Expert packages have their real prices; care extensions are still test values.",
  "nursing": [
    {
      "id": "trial-3", "name": "3-Day Trial", "price": 7500, "nightPrice": 9000, "serviceDays": 3, "durationLabel": "3 service days",
      "shiftTypes": ["day", "night"], "hoursLabel": "8-hour day shift or 9-hour night shift", "weeklyOff": [0], "enabled": true
    },
    {
      "id": "care-15", "name": "15-Day Care", "price": 28500, "nightPrice": 33000, "serviceDays": 15, "durationLabel": "15 service days",
      "shiftTypes": ["day", "night"], "hoursLabel": "8-hour day shift or 9-hour night shift", "weeklyOff": [0], "enabled": true
    },
    {
      "id": "care-30", "name": "30-Day Care", "badge": "Most recommended", "price": 51000, "nightPrice": 60000, "serviceDays": 30, "durationLabel": "30 service days",
      "shiftTypes": ["day", "night"], "hoursLabel": "8-hour day shift or 9-hour night shift", "weeklyOff": [0], "enabled": true
    },
    {
      "id": "care-45", "name": "45-Day Care", "price": 76500, "nightPrice": 90000, "serviceDays": 45, "durationLabel": "45 service days",
      "shiftTypes": ["day", "night"], "hoursLabel": "8-hour day shift or 9-hour night shift", "weeklyOff": [0], "enabled": true
    },
    {
      "id": "care-15-expert", "name": "15-Day Care + Expert", "price": 36000, "nightPrice": 42000, "serviceDays": 15, "durationLabel": "15 service days",
      "shiftTypes": ["day", "night"], "hoursLabel": "8-hour day shift or 9-hour night shift", "weeklyOff": [0], "enabled": true,
      "withExpert": true, "includes": ["1 online lactation session", "4 postnatal yoga classes"],
      "yogaSwap": [
        { "id": "breastfeeding", "label": "2 lactation sessions", "about": "Online sessions with our lactation consultant. Book the second after the first is done.", "add": [{ "serviceId": "lactation", "sessions": 2, "label": "lactation" }] },
        { "id": "extra-night", "label": "1 extra night", "about": "One more shift whenever you like, during or after your care: you choose the date and a nurse who is free then.", "extraShifts": 1 }
      ]
    },
    {
      "id": "care-30-expert", "name": "30-Day Care + Expert", "badge": "Most recommended", "price": 63000, "nightPrice": 75000, "serviceDays": 30, "durationLabel": "30 service days",
      "shiftTypes": ["day", "night"], "hoursLabel": "8-hour day shift or 9-hour night shift", "weeklyOff": [0], "enabled": true,
      "withExpert": true, "includes": ["1 online lactation session", "1 online mental health session", "1 rescue night", "8 postnatal yoga classes"],
      "yogaSwap": [
        { "id": "breastfeeding", "label": "3 lactation sessions", "about": "Online sessions with our lactation consultant, one after the other.", "add": [{ "serviceId": "lactation", "sessions": 3, "label": "lactation" }] },
        { "id": "rescue-nights", "label": "2 rescue nights", "about": "A nurse at your home for 2 nights, so you can sleep.", "rescueNights": 2 }
      ]
    },
    {
      "id": "care-45-expert", "name": "45-Day Care + Expert", "price": 94500, "nightPrice": 112500, "serviceDays": 45, "durationLabel": "45 service days",
      "shiftTypes": ["day", "night"], "hoursLabel": "8-hour day shift or 9-hour night shift", "weeklyOff": [0], "enabled": true,
      "withExpert": true, "includes": ["1 online lactation session", "1 online mental health session", "1 online nutrition session", "2 rescue nights", "12 postnatal yoga classes"],
      "yogaSwap": [
        { "id": "mental-health", "label": "1 extra mental health session", "about": "One more online session with our mental health therapist.", "add": [{ "serviceId": "mental-wellness", "sessions": 1 }] },
        { "id": "breastfeeding", "label": "4 lactation sessions", "about": "Online sessions with our lactation consultant, one after the other.", "add": [{ "serviceId": "lactation", "sessions": 4, "label": "lactation" }] },
        { "id": "rescue-nights", "label": "3 rescue nights", "about": "A nurse at your home for 3 nights, so you can sleep.", "rescueNights": 3 }
      ]
    },
    {
      "id": "ext-3", "name": "Care extension · 3 days", "short": "3 additional days", "price": 10, "serviceDays": 3,
      "shiftTypes": ["day", "night"], "weeklyOff": [0], "enabled": false, "extension": true
    },
    {
      "id": "ext-1w", "name": "Care extension · 1 week", "short": "1 week", "price": 10, "nightPrice": 10, "serviceDays": 7,
      "shiftTypes": ["day", "night"], "weeklyOff": [0], "enabled": false, "extension": true
    },
    {
      "id": "ext-2w", "name": "Care extension · 2 weeks", "short": "2 weeks", "price": 10, "nightPrice": 10, "serviceDays": 14,
      "shiftTypes": ["day", "night"], "weeklyOff": [0], "enabled": false, "extension": true
    },
    {
      "id": "ext-1m", "name": "Care extension · 1 month", "short": "1 month", "price": 10, "nightPrice": 10, "serviceDays": 30,
      "shiftTypes": ["day", "night"], "weeklyOff": [0], "enabled": false, "extension": true
    }
  ]
}
;
