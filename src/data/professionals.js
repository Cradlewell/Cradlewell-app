// Demo dataset (JSON content). Edit values here; screens never hard-code them.
export default [
  {
    "id": "CW-E-001", "name": "Ananya S.", "role": "coordinator", "designation": "Care Coordinator",
    "qualification": "Care Coordination", "experience": 4, "photo": "assets/profiles/expert-001.jpg",
    "languages": ["English", "Hindi", "Kannada"],
    "about": "Ananya is your first point of contact at Cradlewell. She understands your needs, plans your care and coordinates with every expert and nurse on your team.",
    "education": ["B.A. Social Work"], "certifications": ["Care Coordination Training (demo record)"],
    "specialisations": ["Care planning", "Family support", "Service coordination"],
    "mode": "Online (Google Meet)", "verified": false,
    "services": ["free-consult"],
    "schedule": { "workDays": [1, 2, 3, 4, 5, 6], "slots": ["10:00", "11:00", "12:00", "15:00", "17:00"] },
    "leave": []
  },
  {
    "id": "CW-E-002", "name": "Meera S.", "role": "consultant", "designation": "Lactation Consultant",
    "qualification": "IBCLC", "experience": 8, "photo": "assets/profiles/expert-002.jpg",
    "languages": ["English", "Tamil", "Kannada"],
    "about": "Meera helps mothers with latching, milk supply, pumping and returning to work. She works gently and practically, at the mother's pace.",
    "education": ["B.Sc. Nursing"], "certifications": ["IBCLC (demo record)", "Childbirth Education Certification (demo record)"],
    "specialisations": ["Latch and positioning", "Low milk supply", "Pumping and storage", "Breastfeeding after C-section", "Childbirth education", "Labour preparation"],
    "mode": "Online (Google Meet)", "verified": false,
    "services": ["lactation", "lactation-prep", "birth-prep", "labour-prep"],
    "schedule": { "workDays": [1, 2, 3, 4, 5, 6], "slots": ["09:00", "10:00", "11:30", "14:00", "16:00"] },
    "leave": [{ "from": "2026-12-08", "to": "2026-12-08", "reason": "Leave" }]
  },
  {
    "id": "CW-E-003", "name": "Kavya M.", "role": "consultant", "designation": "Psychologist",
    "qualification": "M.Sc. Psychology", "experience": 7, "photo": "assets/profiles/expert-003.jpg",
    "languages": ["English", "Hindi", "Telugu"],
    "about": "Kavya supports parents through anxiety, low mood, sleep changes and adjusting to life with a baby, in a calm and confidential space.",
    "education": ["M.Sc. Psychology"], "certifications": ["Perinatal Mental Health Training (demo record)"],
    "specialisations": ["Perinatal anxiety", "Postpartum mood", "Stress and sleep", "Couple adjustment"],
    "mode": "Online (Google Meet)", "verified": false,
    "services": ["mental-wellness"],
    "schedule": { "workDays": [1, 2, 3, 4, 5], "slots": ["10:00", "11:00", "15:00", "17:00"] },
    "leave": []
  },
  {
    "id": "CW-E-004", "name": "Neha R.", "role": "consultant", "designation": "Yoga Instructor",
    "qualification": "Prenatal and Postnatal Yoga Certification", "experience": 5, "photo": "assets/profiles/expert-004.jpg",
    "languages": ["English", "Hindi"],
    "about": "Neha teaches gentle, safe yoga for pregnancy and recovery after birth, with a focus on breathing, posture and pelvic floor awareness.",
    "education": ["B.A. Physical Education"], "certifications": ["Prenatal and Postnatal Yoga Certification (demo record)"],
    "specialisations": ["Prenatal yoga", "Postnatal recovery yoga", "Breathing and relaxation"],
    "mode": "Online (Google Meet)", "verified": false,
    "services": ["prenatal-yoga", "postnatal-yoga"],
    "schedule": { "workDays": [1, 2, 3, 4, 5, 6], "slots": ["07:00", "08:00", "17:00", "18:00"] },
    "leave": []
  },
  {
    "id": "CW-E-006", "name": "Anjali P.", "role": "consultant", "designation": "Nutritionist",
    "qualification": "M.Sc. Nutrition", "experience": 5, "photo": "assets/profiles/expert-006.jpg",
    "languages": ["English", "Hindi", "Marathi"],
    "about": "Anjali builds simple, home-style meal plans for pregnancy, breastfeeding and recovery, and helps families start solids with confidence.",
    "education": ["M.Sc. Food and Nutrition"], "certifications": ["Maternal Nutrition Course (demo record)"],
    "specialisations": ["Pregnancy nutrition", "Breastfeeding diet", "Starting solids"],
    "mode": "Online (Google Meet)", "verified": false,
    "services": ["nutrition", "starting-solids"],
    "schedule": { "workDays": [1, 2, 3, 4, 5, 6], "slots": ["10:00", "12:00", "14:30", "17:00"] },
    "leave": []
  },
  {
    "id": "CW-E-007", "name": "Pooja V.", "role": "consultant", "designation": "Garbha Samskar Educator",
    "qualification": "Programme Certification", "experience": 5, "photo": "assets/profiles/expert-007.jpg",
    "languages": ["English", "Hindi", "Kannada"],
    "about": "Pooja runs Garbha Samskar sessions with music, mindful practices and reading for expectant parents.",
    "education": ["M.A. Indian Philosophy"], "certifications": ["Garbha Samskar Programme Certification (demo record)"],
    "specialisations": ["Garbha Samskar", "Mindfulness", "Music and reading practices"],
    "mode": "Online (Google Meet)", "verified": false,
    "services": ["garbha-samskar"],
    "schedule": { "workDays": [2, 4, 6], "slots": ["09:00", "11:00", "16:00"] },
    "leave": []
  }
]
;
