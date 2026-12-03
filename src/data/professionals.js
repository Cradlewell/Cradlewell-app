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
    "education": ["B.Sc. Nursing"], "certifications": ["IBCLC (demo record)"],
    "specialisations": ["Latch and positioning", "Low milk supply", "Pumping and storage", "Breastfeeding after C-section"],
    "mode": "Online (Google Meet)", "verified": false,
    "services": ["lactation", "lactation-prep"],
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
    "id": "CW-E-005", "name": "Divya K.", "role": "consultant", "designation": "Physiotherapist",
    "qualification": "MPT", "experience": 6, "photo": "assets/profiles/expert-005.jpg",
    "languages": ["English", "Kannada", "Malayalam"],
    "about": "Divya helps with back pain, pelvic girdle pain, diastasis recti and a safe return to exercise during and after pregnancy. She also guides parents on infant massage.",
    "education": ["BPT", "MPT (Women's Health)"], "certifications": ["Pelvic Health Physiotherapy (demo record)"],
    "specialisations": ["Pelvic floor", "Diastasis recti", "Back and pelvic pain", "Infant massage guidance"],
    "mode": "Online (Google Meet)", "verified": false,
    "services": ["physiotherapy", "infant-massage"],
    "schedule": { "workDays": [1, 2, 3, 4, 5, 6], "slots": ["09:00", "11:00", "15:00", "16:30"] },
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
  },
  {
    "id": "CW-E-008", "name": "Sneha A.", "role": "consultant", "designation": "Childbirth Educator",
    "qualification": "Childbirth Education Certification", "experience": 7, "photo": "assets/profiles/expert-008.jpg",
    "languages": ["English", "Hindi", "Bengali"],
    "about": "Sneha prepares parents for labour, birth and the first weeks at home: what to expect, comfort techniques and newborn basics.",
    "education": ["B.Sc. Nursing"], "certifications": ["Childbirth Education Certification (demo record)"],
    "specialisations": ["Labour preparation", "Birth partner support", "Newborn basics"],
    "mode": "Online (Google Meet)", "verified": false,
    "services": ["birth-prep", "newborn-care-prep"],
    "schedule": { "workDays": [1, 3, 5, 6], "slots": ["10:00", "14:00", "16:00"] },
    "leave": []
  },
  {
    "id": "CW-E-009", "name": "Rohan S.", "role": "consultant", "designation": "Pediatric Specialist",
    "qualification": "MBBS, MD Pediatrics", "experience": 10, "photo": "assets/profiles/expert-009.jpg",
    "languages": ["English", "Hindi", "Kannada"],
    "about": "Rohan offers online pediatric consultations for feeding, sleep, growth questions and common newborn concerns. Emergencies need in-person care.",
    "education": ["MBBS", "MD Pediatrics"], "certifications": [],
    "specialisations": ["Newborn care", "Infant feeding", "Starting solids", "Common childhood illnesses"],
    "mode": "Online (Google Meet)", "verified": false,
    "services": ["pediatric", "newborn-care-prep", "starting-solids"],
    "schedule": { "workDays": [1, 2, 3, 4, 5], "slots": ["10:00", "12:00", "17:00"] },
    "leave": [{ "from": "2026-12-03", "to": "2026-12-12", "reason": "Leave" }]
  }
]
;
