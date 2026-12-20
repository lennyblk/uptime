// The team: people hired one by one, each with their own strengths.
export type Role = "tech" | "support" | "buyer" | "assembler" | "marketing" | "dev";
export const ROLES: Role[] = ["tech", "support", "buyer", "assembler", "marketing", "dev"];

export const STAFF = {
  unlock: 8, // servers under contract before anyone can be hired
  hireFee: 1000,
  refreshPrice: 300, // three new profiles before tomorrow's
  candidates: 4,
  hoursPerMonth: 30 * 24,
  // what one asks per hour: a base, plus so much per star (3 to 15 stars in all)
  wage: {
    tech: { base: 15, perStar: 5 }, support: { base: 8, perStar: 3.5 },
    buyer: { base: 12, perStar: 4 }, assembler: { base: 14, perStar: 4.5 },
    marketing: { base: 18, perStar: 6 }, dev: { base: 20, perStar: 7 },
  } as Record<Role, { base: number; perStar: number }>,
  // minutes before taking a job, for 3 stars of speed at level 1, rested
  delay: { tech: 45, support: 15, buyer: 20, assembler: 15, marketing: 0, dev: 0 } as Record<Role, number>,
  // the buyer orders what a signed contract lacks; it comes after this long,
  // less with speed; a botched order (reliability) takes twice as long
  delivery: { minutes: 90, botchPerMissingStar: 0.06 },
  // the assembler puts one delivered server in a rack in this long
  installMinutes: 20,
  // marketing and the web developer work all the time; their effect grows
  // with their stars (3 to 15) and level. Per average person (9 stars, level 1):
  marketing: { offers: 0.3, pay: 0.05, aiDemand: 0.1 }, // more offers, better paid, more AI users
  dev: { pointsPerHour: 1 }, // site progress; each site level needs more
  siteLevels: [0, 24, 72, 160, 320, 600], // points to reach each level (level 0 to 5)
  site: { offers: 0.06, aiDemand: 0.08, haggle: 0.05 }, // per site level
  speedStep: 0.15, // each star of speed above or below 3
  levelStep: 0.08, // each level above 1
  levelXp: 10, // jobs per level
  maxLevel: 5,
  // a tech short of reliability sometimes botches a repair, which then takes longer
  botchPerMissingStar: 0.06,
  botchMinutes: 30,
  // without monitoring, support guesses: right this often, plus so much per star
  guess: { base: 0.5, perStar: 0.1 },
  // fatigue: what a job adds (less with stamina), a mail a share of it
  fatigue: { base: 26, perStar: 4, mailShare: 0.4, slowdownAt100: 0.5 },
  rest: { from: 100, until: 30 }, // worn out at 100, back at work under 30
  recoverPerHour: 12, // when idle; twice that at rest
} as const;

export const FIRST_NAMES = [
  "Alix", "Camille", "Sacha", "Noa", "Eden", "Lou", "Maël", "Charlie", "Robin", "Andrea",
  "Yanis", "Inès", "Hugo", "Léa", "Malik", "Nora", "Théo", "Jade", "Sam", "Elio",
  "Mila", "Nael", "Zoé", "Rayan", "Lina", "Tom", "Aya", "Jules", "Selma", "Ilan",
];
export const LAST_NAMES = [
  "Morel", "Garnier", "Benali", "Perrin", "Lambert", "Fontaine", "Rousseau", "Diallo", "Chevalier", "Marchand",
  "Nguyen", "Faure", "Bertin", "Lemaire", "Haddad", "Colin", "Vidal", "Roche", "Aubert", "Kerbrat",
];
