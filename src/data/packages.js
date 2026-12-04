// Demo dataset (JSON content). Edit values here; screens never hard-code them.
export default {
  "_note": "All prices are demonstration values. Change them here; no screen hard-codes a price.",
  "consultation": {
    "lactation": [
      { "id": "lac-single", "label": "Individual consultation", "sessions": 1, "duration": 45, "price": 800 },
      { "id": "lac-followup", "label": "Follow-up consultation", "sessions": 1, "duration": 30, "price": 500 },
      { "id": "lac-3", "label": "Three-session package", "sessions": 3, "duration": 45, "price": 2100, "frequencyDays": 7, "validityDays": 45 }
    ],
    "lactation-prep": [
      { "id": "lacp-single", "label": "Individual session", "sessions": 1, "duration": 45, "price": 800 }
    ],
    "prenatal-yoga": [
      { "id": "pyoga-single", "label": "Single session", "sessions": 1, "duration": 45, "price": 300 },
      { "id": "pyoga-4", "label": "Four-session package", "sessions": 4, "duration": 45, "price": 1200, "frequencyDays": 7, "validityDays": 45 },
      { "id": "pyoga-12", "label": "Twelve-session package", "sessions": 12, "duration": 45, "price": 3600, "frequencyDays": 7, "validityDays": 120 }
    ],
    "postnatal-yoga": [
      { "id": "nyoga-single", "label": "Single session", "sessions": 1, "duration": 45, "price": 300 },
      { "id": "nyoga-4", "label": "Four-session package", "sessions": 4, "duration": 45, "price": 1200, "frequencyDays": 7, "validityDays": 45 },
      { "id": "nyoga-12", "label": "Twelve-session package", "sessions": 12, "duration": 45, "price": 3600, "frequencyDays": 7, "validityDays": 120 }
    ],
    "mental-wellness": [
      { "id": "mw-single", "label": "Single session", "sessions": 1, "duration": 45, "price": 1000 },
      { "id": "mw-4", "label": "Four-session package", "sessions": 4, "duration": 45, "price": 3600, "frequencyDays": 7, "validityDays": 60 }
    ],
    "physiotherapy": [
      { "id": "physio-single", "label": "Single session", "sessions": 1, "duration": 45, "price": 900 },
      { "id": "physio-4", "label": "Four-session package", "sessions": 4, "duration": 45, "price": 3200, "frequencyDays": 7, "validityDays": 60 }
    ],
    "nutrition": [
      { "id": "nut-single", "label": "Single consultation", "sessions": 1, "duration": 30, "price": 700 },
      { "id": "nut-4", "label": "Four-session package", "sessions": 4, "duration": 30, "price": 2400, "frequencyDays": 14, "validityDays": 90 }
    ],
    "garbha-samskar": [
      { "id": "gs-single", "label": "Single session", "sessions": 1, "duration": 45, "price": 600 },
      { "id": "gs-8", "label": "Eight-session programme", "sessions": 8, "duration": 45, "price": 4000, "frequencyDays": 7, "validityDays": 90 }
    ],
    "birth-prep": [
      { "id": "bp-single", "label": "Single session", "sessions": 1, "duration": 60, "price": 900 },
      { "id": "bp-4", "label": "Four-session course", "sessions": 4, "duration": 60, "price": 3000, "frequencyDays": 7, "validityDays": 60 }
    ],
    "newborn-care-prep": [
      { "id": "ncp-single", "label": "Single session", "sessions": 1, "duration": 60, "price": 800 }
    ],
    "pediatric": [
      { "id": "ped-single", "label": "Online consultation", "sessions": 1, "duration": 20, "price": 1000 }
    ],
    "infant-massage": [
      { "id": "im-single", "label": "Guided session", "sessions": 1, "duration": 45, "price": 700 }
    ],
    "starting-solids": [
      { "id": "ss-single", "label": "Guidance session", "sessions": 1, "duration": 30, "price": 700 }
    ],
    "free-consult": [
      { "id": "free-20", "label": "Free care consultation", "sessions": 1, "duration": 20, "price": 0 }
    ]
  },
  "nursing": [
    {
      "id": "trial-3", "name": "3-Day Trial", "price": 10000, "serviceDays": 3, "durationLabel": "3 service days",
      "shiftTypes": ["day", "night"], "hoursLabel": "8-hour day shift or 9-hour night shift", "weeklyOff": [0], "enabled": true
    },
    {
      "id": "weekly-day", "name": "Weekly Day Care", "price": 15000, "serviceDays": 6, "durationLabel": "6 service days",
      "shiftTypes": ["day"], "hoursLabel": "8 hours per day", "weeklyOff": [0], "enabled": true, "demoOnly": true
    },
    {
      "id": "monthly-day", "name": "Monthly Day Care", "price": 50000, "serviceDays": 26, "durationLabel": "Monthly · 26 service days",
      "shiftTypes": ["day"], "hoursLabel": "8 hours per day", "weeklyOff": [0], "enabled": true
    },
    {
      "id": "monthly-night", "name": "Monthly Night Care", "price": 75000, "serviceDays": 26, "durationLabel": "Monthly · 26 service days",
      "shiftTypes": ["night"], "hoursLabel": "9 hours per night", "weeklyOff": [0], "enabled": true
    },
    {
      "id": "ext-3", "name": "Care extension · 3 days", "short": "3 additional days", "price": 10000, "serviceDays": 3,
      "shiftTypes": ["day", "night"], "weeklyOff": [0], "enabled": true, "extension": true
    },
    {
      "id": "ext-1w", "name": "Care extension · 1 week", "short": "1 week", "price": 15000, "nightPrice": 22500, "serviceDays": 6,
      "shiftTypes": ["day", "night"], "weeklyOff": [0], "enabled": true, "extension": true
    },
    {
      "id": "ext-2w", "name": "Care extension · 2 weeks", "short": "2 weeks", "price": 27500, "nightPrice": 41250, "serviceDays": 13,
      "shiftTypes": ["day", "night"], "weeklyOff": [0], "enabled": true, "extension": true
    },
    {
      "id": "ext-1m", "name": "Care extension · 1 month", "short": "1 month", "price": 50000, "nightPrice": 75000, "serviceDays": 26,
      "shiftTypes": ["day", "night"], "weeklyOff": [0], "enabled": true, "extension": true
    }
  ]
}
;
