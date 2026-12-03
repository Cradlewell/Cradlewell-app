// Demo dataset (JSON content). Edit values here; screens never hard-code them.
export default {
  "_note": "Configurable commercial catalogue rules for the demo. These are not clinical eligibility criteria; professional suitability assessments still apply.",
  "babyAges": [
    { "id": "0-7d", "label": "0–7 days" },
    { "id": "8-14d", "label": "8–14 days" },
    { "id": "15-30d", "label": "15–30 days" },
    { "id": "1-3m", "label": "1–3 months" },
    { "id": "3-6m", "label": "3–6 months" },
    { "id": "6-12m", "label": "6–12 months" },
    { "id": "hospital", "label": "Baby is still in hospital" }
  ],
  "pregnancy": {
    "nutrition": [1, 9],
    "mental-wellness": [1, 9],
    "prenatal-yoga": [3, 9],
    "garbha-samskar": [3, 4],
    "physiotherapy": [5, 9],
    "birth-prep": [7, 9],
    "lactation-prep": [7, 9],
    "newborn-care-prep": [7, 9],
    "advance-nursing": [7, 9],
    "free-consult": [1, 9]
  },
  "postpartum": {
    "newborn-nursing": ["0-7d", "8-14d", "15-30d", "1-3m", "3-6m", "6-12m", "hospital"],
    "lactation": ["0-7d", "8-14d", "15-30d", "1-3m", "3-6m", "6-12m", "hospital"],
    "mental-wellness": ["0-7d", "8-14d", "15-30d", "1-3m", "3-6m", "6-12m", "hospital"],
    "nutrition": ["0-7d", "8-14d", "15-30d", "1-3m", "3-6m", "6-12m", "hospital"],
    "physiotherapy": ["0-7d", "8-14d", "15-30d", "1-3m", "3-6m", "6-12m", "hospital"],
    "pediatric": ["0-7d", "8-14d", "15-30d", "1-3m", "3-6m", "6-12m", "hospital"],
    "infant-massage": ["0-7d", "8-14d", "15-30d", "1-3m", "3-6m", "6-12m"],
    "postnatal-yoga": ["1-3m", "3-6m", "6-12m"],
    "starting-solids": ["6-12m"],
    "free-consult": ["0-7d", "8-14d", "15-30d", "1-3m", "3-6m", "6-12m", "hospital"]
  },
  "enquiryOnly": {
    "postpartum": { "newborn-nursing": ["hospital"] }
  }
}
;
