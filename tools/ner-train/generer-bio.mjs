// Générateur compositionnel de corpus synthétique BIO multilingue (Piste 3).
//
//     node tools/ner-train/generer-bio.mjs [nombre] > corpus-bio.jsonl
//
// Conçu pour entraîner UN SEUL modèle TokenClassification capable de traiter à
// la fois la prose et le non-prose (CV à puces, formulaires tabulaires,
// cellules isolées) en FR, EN, ES et DE, sans sur-apprendre quelques gabarits
// fixes (assemblage combinatoire + perturbations réalistes de casse/accents).
import { fakerFR, fakerEN, fakerDE, fakerES } from '@faker-js/faker';
import { NEGATIFS_DURS, TECHNOS } from '../corpus/generer.mjs';
import { MOTS_DE_FORME, TOUS_LES_MOTS_DE_FORME } from '../../src/engine/vocabulaire-formats.js';

export const DECOUPEUR = /[\p{L}\p{N}_]+(?:[-_][\p{L}\p{N}_]+)*|\S/gu;
export const decouper = (texte) => String(texte || '').match(DECOUPEUR) || [];

const tirer = (a) => a[Math.floor(Math.random() * a.length)];
const chance = (p) => Math.random() < p;
const entier = (min, max) => min + Math.floor(Math.random() * (max - min + 1));

export const LABELS_BIO = [
  'O',
  'B-PER', 'I-PER',
  'B-ORG', 'I-ORG',
  'B-LOC', 'I-LOC',
  'B-DATE_NAISSANCE', 'I-DATE_NAISSANCE',
  'B-POSTE', 'I-POSTE',
  'B-NATIONALITE', 'I-NATIONALITE',
  'B-ETABLISSEMENT', 'I-ETABLISSEMENT',
  'B-SANTE', 'I-SANTE',
  'B-REFERENCE', 'I-REFERENCE',
];
const SET_LABELS = new Set(LABELS_BIO);

export const REGIMES = ['prose', 'cv', 'formulaire', 'cellule', 'negatif_pur'];
export const LANGUES_CIBLES = ['fr', 'en', 'es', 'de'];

const FAKERS = { fr: fakerFR, en: fakerEN, es: fakerES, de: fakerDE };

// ── Faux positifs réels observés au banc et en prod (toujours étiquetés 'O') ─
const TECH_ET_PUBLIC = [
  ...new Set([
    ...TECHNOS,
    'GitHub', 'GitLab', 'Faker', 'ChatGPT', 'OpenAI', 'Claude', 'Gemini', 'Mistral',
    'DeepSeek', 'Copilot', 'PyTorch', 'TensorFlow', 'Transformers.js', 'WebAssembly',
    'WebGPU', 'ONNX', 'Kubernetes', 'Docker', 'PostgreSQL', 'MongoDB', 'Redis',
    'FastAPI', 'Fastify', 'Next.js', 'React', 'Vue', 'Svelte', 'TypeScript', 'Node.js',
    'Prisma', 'GraphQL', 'gRPC', 'Linux', 'Ubuntu', 'AWS', 'GCP', 'Azure', 'Cloudflare',
    'Slack', 'Notion', 'Figma', 'Jira', 'Jenkins', 'SonarQube', 'Pytest', 'Vitest',
    'IA', 'NSI', 'SQL', 'API', 'REST', 'JWT', 'CI/CD', 'ETL', 'BDD', 'LAMP',
    // Codes techniques standard qui ressemblent à des matricules mais n'en sont PAS
    'UTF-8', 'ISO-8859-1', 'SHA-256', 'AES-256', 'RSA-2048', 'TLS-1.3', 'HTTP-2',
    'RFC-4180', 'GPT-4', 'GPT-3.5', 'LLaMA-3', 'COVID-19', 'B2B', 'B2C', 'SaaS',
    'LLMs', 'Large Language Models', 'Machine Translation', 'Translation',
    'Natural Language Processing', 'Deep Learning', 'Artificial Intelligence',
  ]),
];

const PIEGES_STRUCTURELS = [
  ...new Set([
    ...NEGATIFS_DURS,
    ...TOUS_LES_MOTS_DE_FORME.map(m => m.toUpperCase()),
    'SOMMAIRE', 'INTRODUCTION', 'CONCLUSION', 'REMERCIEMENTS', 'ANNEXE', 'ANNEXE 2',
    'ANEXO 5', 'ANLAGE 6', 'COORDONNÉES', 'EXPÉRIENCES PROFESSIONNELLES',
    'PERSÖNLICHE DATEN', 'SPRACHEN', 'AUSBILDUNG', 'BERUFSERFAHRUNG',
    'AUTRES CANDIDATS', 'DATOS PERSONALES', 'budget formation',
    'Unternehmen', 'Abteilung', 'Masculin', 'Féminin', 'Sexe', 'NÉANT', 'NONE',
    'RÉPUBLIQUE FRANÇAISE', 'MINISTÈRE DE LA JUSTICE', 'BUT Informatique',
    'Licence Informatique', 'Master 2', 'Baccalauréat Général',
  ]),
];

// Pluriels génériques de métiers / rôles dans de la prose académique ou métier :
// « many translators use LLMs » = 'O', contrairement au poste individuel d'une personne.
const ROLES_GENERIQUES_PLURIEL = {
  fr: ['les traducteurs', 'les professionnels', 'les chercheurs', 'les développeurs', 'les étudiants', 'les ingénieurs', 'les utilisateurs', 'les candidats', 'les médecins', 'les soignants'],
  en: ['translators', 'professionals', 'researchers', 'developers', 'students', 'engineers', 'practitioners', 'participants', 'users', 'clinicians', 'reviewers'],
  es: ['los traductores', 'los profesionales', 'los investigadores', 'los estudiantes', 'los ingenieros', 'los usuarios'],
  de: ['Übersetzer', 'Fachleute', 'Forscher', 'Entwickler', 'Studierende', 'Ingenieure', 'Anwender'],
};

const CIVILITES = {
  fr: ['M.', 'Mme', 'Madame', 'Monsieur', 'Dr', 'Me', 'Pr'],
  en: ['Mr.', 'Mrs.', 'Ms.', 'Dr.', 'Prof.'],
  es: ['Sr.', 'Sra.', 'Dr.', 'Dra.', 'D.', 'Dña.'],
  de: ['Herr', 'Frau', 'Dr.', 'Prof. Dr.'],
};

const PARTICULES = {
  fr: ['de', 'de La', 'du', 'des', 'Le'],
  en: ['van', 'O’', 'Mc'],
  es: ['del', 'de la', 'de los'],
  de: ['von', 'von der', 'zu'],
};

// ── Générateurs compositionnels d'entités (milliers de variantes) ────────────
const POSTE_ROLES = {
  fr: ['aide-soignant', 'aide-soignante', 'infirmier', 'infirmière', 'ingénieur', 'développeur', 'développeuse', 'chef de projet', 'analyste', 'consultant', 'consultante', 'responsable', 'directeur', 'directrice', 'technicien', 'comptable', 'médecin', 'assistant', 'chargé d’études', 'architecte'],
  en: ['nurse', 'registered nurse', 'software engineer', 'data analyst', 'project manager', 'product manager', 'consultant', 'director', 'accountant', 'general practitioner', 'research assistant', 'systems architect', 'operations lead', 'HR specialist'],
  es: ['enfermero', 'enfermera', 'ingeniero', 'desarrollador', 'jefe de proyecto', 'analista', 'consultor', 'director', 'contable', 'médico', 'técnico', 'asistente', 'responsable'],
  de: ['Krankenpfleger', 'Nachtschwester', 'Softwareentwickler', 'Projektleiter', 'Datenanalyst', 'Berater', 'Personalleiter', 'Personalleiterin', 'Buchhalter', 'Allgemeinarzt', 'Systemarchitekt', 'Teamleiter'],
};

const POSTE_QUALIF = {
  fr: ['de nuit', 'senior', 'junior', 'logiciel', 'full-stack', 'data', 'systèmes et réseaux', 'ressources humaines', 'financier', 'logistique', 'R&D', 'aux urgences', 'en alternance', 'principal', 'confirmé'],
  en: ['night shift', 'senior', 'junior', 'full-stack', 'backend', 'cloud', 'human resources', 'financial', 'logistics', 'R&D', 'emergency care', 'staff', 'lead'],
  es: ['de noche', 'sénior', 'júnior', 'de software', 'de datos', 'de recursos humanos', 'financiero', 'de urgencias', 'logístico', 'principal'],
  de: ['im Nachtdienst', 'Senior', 'Junior', 'für Cloud-Systeme', 'im Personalwesen', 'in der Notaufnahme', 'für Finanzen', 'in der Forschung'],
};

const SANTE_BASES = {
  fr: ['diabète', 'suivi', 'hypertension', 'asthme', 'allergie', 'insuffisance', 'trouble', 'syndrome', 'dépression', 'fracture', 'chirurgie', 'traitement', 'sclérose', 'épilepsie', 'endométriose'],
  en: ['diabetes', 'psychological follow-up', 'hypertension', 'asthma', 'allergy', 'renal failure', 'anxiety disorder', 'depressive disorder', 'chronic migraine', 'epilepsy', 'cardiac arrhythmia', 'oncology treatment', 'post-surgical rehabilitation'],
  es: ['diabetes', 'seguimiento', 'hipertensión', 'asma', 'alergia', 'insuficiencia', 'trastorno', 'depresión', 'migraña crónica', 'epilepsia', 'rehabilitación'],
  de: ['Typ-2-Diabetes', 'Typ-1-Diabetes', 'psychologische Betreuung', 'Bluthochdruck', 'schweres Asthma', 'Allergie', 'Niereninsuffizienz', 'Angststörung', 'chronische Depression', 'Epilepsie', 'kardiologische Nachsorge'],
};

const SANTE_QUALIF = {
  fr: {
    diabète: ['de type 2', 'de type 1', 'gestationnel', 'insulinodépendant'],
    suivi: ['psychologique', 'psychiatrique', 'cardiologique', 'oncologique', 'neurologique'],
    hypertension: ['artérielle', 'chronique', 'sévère'],
    asthme: ['sévère', 'chronique', 'allergique'],
    allergie: ['à la pénicilline', 'aux arachides', 'aux sulfamides', 'au latex', 'médicamenteuse'],
    insuffisance: ['rénale chronique', 'cardiaque', 'respiratoire'],
    trouble: ['bipolaire', 'anxieux généralisé', 'du sommeil', 'dépressif récurrent'],
    syndrome: ['du canal carpien', 'd’épuisement professionnel', 'post-traumatique'],
    dépression: ['chronique', 'sévère', 'post-partum'],
    fracture: ['du col du fémur', 'du poignet droit', 'vertébrale'],
    chirurgie: ['orthopédique', 'cardiaque', 'ambulatoire du genou'],
    traitement: ['anticoagulant', 'immunosuppresseur', 'antidépresseur'],
    sclérose: ['en plaques'],
    épilepsie: ['stabilisée', 'partielle'],
    endométriose: ['sévère', 'profonde'],
  },
  es: {
    diabetes: ['tipo 2', 'tipo 1', 'gestacional'],
    seguimiento: ['psicológico', 'psiquiátrico', 'cardiológico', 'oncológico'],
    hipertensión: ['arterial', 'crónica'],
    asma: ['crónica', 'severa', 'alérgica'],
    alergia: ['a la penicilina', 'al látex', 'alimentaria severa'],
    insuficiencia: ['renal crónica', 'cardíaca'],
    trastorno: ['bipolar', 'de ansiedad generalizada', 'depresivo'],
    depresión: ['crónica', 'severa'],
    'migraña crónica': ['con aura'],
    epilepsia: ['controlada'],
    rehabilitación: ['postoperatoria', 'traumatológica'],
  },
};

const NATIONALITES = {
  fr: ['française', 'portugaise', 'espagnole', 'allemande', 'italienne', 'belge', 'suisse', 'marocaine', 'algérienne', 'tunisienne', 'sénégalaise', 'canadienne', 'britannique', 'américaine', 'polonaise', 'roumaine', 'brésilienne', 'japonaise', 'camerounaise', 'ivoirienne'],
  en: ['French', 'Portuguese', 'Spanish', 'German', 'Italian', 'Belgian', 'Swiss', 'British', 'Irish', 'American', 'Canadian', 'Polish', 'Romanian', 'Moroccan', 'Brazilian', 'Nigerian', 'Indian', 'Japanese', 'Australian', 'Dutch'],
  es: ['española', 'portuguesa', 'francesa', 'alemana', 'italiana', 'belga', 'británica', 'mexicana', 'colombiana', 'argentina', 'chilena', 'peruana', 'marroquí', 'brasileña', 'canadiense'],
  de: ['deutsch', 'französisch', 'portugiesisch', 'spanisch', 'italienisch', 'österreichisch', 'schweizerisch', 'polnisch', 'türkisch', 'niederländisch', 'britisch', 'kanadisch', 'brasilianisch', 'griechisch'],
};

const ETAB_PREFIXES = {
  fr: ['Lycée', 'Collège', 'IUT', 'Université', 'École', 'Institut', 'CHU de', 'Hôpital', 'Clinique', 'Groupe scolaire', 'Centre hospitalier de'],
  en: ['University of', 'St', 'Memorial Hospital', 'General Hospital', 'Institute of Technology', 'College of', 'High School'],
  es: ['Universidad de', 'Hospital Clínico de', 'Hospital General', 'IES', 'Clínica', 'Instituto Tecnológico de', 'Colegio'],
  de: ['Universität', 'Technische Universität', 'Universitätsklinikum', 'Klinikum', 'Gymnasium', 'Hochschule', 'Krankenhaus'],
};

const MOIS = {
  fr: ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  es: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'],
  de: ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'],
};

const ORG_SUFFIXES = ['Labs', 'Conseil', 'Consulting', 'Partners', 'Group', 'Tech', 'Systems', 'Logistik GmbH', 'LLP', 'SARL', 'SAS', '& Associés', 'Solutions', 'Analytics', 'BioTech'];

function genPersonne(lang, forme = 'complet') {
  const f = FAKERS[lang];
  let prenom = f.person.firstName();
  let nom = f.person.lastName();
  if (chance(0.15)) nom = `${nom}-${f.person.lastName()}`;
  if (chance(0.12)) nom = `${tirer(PARTICULES[lang])} ${nom}`.replace('’ ', '’');
  if (forme === 'nom_seul') return nom;
  if (forme === 'initiale') return `${prenom[0]}. ${nom}`;
  if (forme === 'nom_prenom') return `${nom.toUpperCase()} ${prenom}`;
  if (forme === 'maj') return `${prenom} ${nom}`.toUpperCase();
  return `${prenom} ${nom}`;
}

function genOrg(lang) {
  const f = FAKERS[lang];
  const r = Math.random();
  if (r < 0.45) return f.company.name();
  if (r < 0.80) return `${f.person.lastName()} ${tirer(ORG_SUFFIXES)}`;
  return `${f.person.lastName().replace(/[^a-zA-ZÀ-ÿ]/g, '')}${tirer(['tech', 'soft', 'match', 'lab', 'sys', 'cloud'])}`;
}

function genLoc(lang) {
  const f = FAKERS[lang];
  if (chance(0.12)) {
    return tirer({
      fr: ['Île-de-France', 'Bretagne', 'Normandie', 'Occitanie', 'Auvergne-Rhône-Alpes', 'Grand Est'],
      en: ['Greater London', 'California', 'New England', 'Midwest', 'Ontario', 'Scotland'],
      es: ['Cataluña', 'Andalucía', 'Comunidad de Madrid', 'Galicia', 'País Vasco'],
      de: ['Bayern', 'Nordrhein-Westfalen', 'Baden-Württemberg', 'Hessen', 'Sachsen'],
    }[lang]);
  }
  return f.location.city();
}

function genDateNaissance(lang) {
  const y = entier(1948, 2006);
  const m = entier(1, 12);
  const d = entier(1, 28);
  const pad = (n) => String(n).padStart(2, '0');
  const r = Math.random();
  if (r < 0.28) return `${y}-${pad(m)}-${pad(d)}`;
  if (r < 0.52) return lang === 'de' ? `${pad(d)}.${pad(m)}.${y}` : `${pad(d)}/${pad(m)}/${y}`;
  const mois = MOIS[lang][m - 1];
  if (lang === 'en') return `${mois} ${d}, ${y}`;
  if (lang === 'es') return `${d} de ${mois} de ${y}`;
  if (lang === 'de') return `${d}. ${mois} ${y}`;
  return `${d} ${mois} ${y}`;
}

function genPoste(lang) {
  const role = tirer(POSTE_ROLES[lang]);
  if (chance(0.25)) return role;
  const q = tirer(POSTE_QUALIF[lang]);
  if (lang === 'en' && ['night shift', 'senior', 'junior', 'full-stack', 'backend', 'cloud', 'human resources', 'financial', 'logistics', 'R&D', 'emergency care', 'staff', 'lead'].includes(q)) {
    return `${q} ${role}`;
  }
  return `${role} ${q}`;
}

function genSante(lang) {
  if (lang === 'fr' || lang === 'es') {
    const base = tirer(SANTE_BASES[lang]);
    const opts = SANTE_QUALIF[lang][base];
    return opts && chance(0.85) ? `${base} ${tirer(opts)}` : base;
  }
  if (lang === 'en') {
    const base = tirer(SANTE_BASES.en);
    if (base === 'diabetes') return `${tirer(['type 1', 'type 2', 'gestational'])} diabetes`;
    if (base === 'allergy') return `${tirer(['penicillin', 'peanut', 'latex', 'sulfonamide'])} allergy`;
    if (base === 'asthma') return `${tirer(['severe', 'chronic', 'allergic'])} asthma`;
    return base;
  }
  const base = tirer(SANTE_BASES.de);
  if (base === 'Allergie') return `${tirer(['Penicillin', 'Erdnuss', 'Latex'])}allergie`;
  return base;
}

function genEtablissement(lang) {
  const f = FAKERS[lang];
  const pref = tirer(ETAB_PREFIXES[lang]);
  if (pref.endsWith('de') || pref.endsWith('of')) return `${pref} ${f.location.city()}`;
  if (pref === 'St') return `St ${f.person.firstName()}’s Hospital`;
  if (pref === 'Memorial Hospital' || pref === 'General Hospital' || pref === 'High School') {
    return `${f.location.city()} ${pref}`;
  }
  const cible = chance(0.55) ? `${f.person.firstName()}-${f.person.lastName()}` : f.location.city();
  return `${pref} ${cible}`;
}

function genPlageDates(lang) {
  const a1 = entier(2016, 2024);
  const a2 = entier(a1 + 1, 2026);
  if (chance(0.5)) return `${a1} – ${a2}`;
  const m1 = MOIS[lang][entier(0, 11)].slice(0, 4);
  const m2 = MOIS[lang][entier(0, 11)].slice(0, 4);
  return `${m1}. ${a1} - ${m2}. ${a2}`;
}

function genReference() {
  const p = tirer(['EMP', 'MAT', 'CUST', 'DOS', 'CTR', 'REF', 'ADH', 'PAT', 'USR', 'CLI', 'BADGE']);
  const n = String(entier(1, 99999)).padStart(entier(4, 6), '0');
  if (chance(0.65)) return `${p}-${n}`;
  if (chance(0.5)) return `${p}-${entier(2018, 2026)}-${n.slice(0, 4)}`;
  return `${p}/${entier(2018, 2026)}/${n.slice(0, 4)}`;
}

// ── Constructeur de flux BIO (zéro désalignement possible) ──────────────────
class ConstructeurBio {
  constructor() {
    this.tokens = [];
    this.tags = [];
  }
  texte(str) {
    for (const tok of decouper(str)) {
      this.tokens.push(tok);
      this.tags.push('O');
    }
    return this;
  }
  entite(type, str) {
    const toks = decouper(str);
    toks.forEach((tok, i) => {
      this.tokens.push(tok);
      this.tags.push(`${i === 0 ? 'B' : 'I'}-${type}`);
    });
    return this;
  }
}

// ── Clauses compositionnelles de prose (positifs & neutres sans latin) ──────
function ajouterPhraseProse(b, lang) {
  const r = Math.random();
  const avecCiv = chance(0.35);
  if (lang === 'fr') {
    if (r < 0.20) {
      b.texte(tirer(['Le dossier a été validé par', 'Réunion animée par', 'Compte rendu transmis à', 'Sous la responsabilité de']));
      if (avecCiv) b.texte(tirer(CIVILITES.fr));
      b.entite('PER', genPersonne('fr')).texte(tirer([', en poste chez', ', consultant pour', ' au sein de']))
        .entite('ORG', genOrg('fr')).texte('à').entite('LOC', genLoc('fr')).texte('.');
    } else if (r < 0.40) {
      b.texte(tirer(['Le patient', 'La salariée', 'L’agent', 'Le dossier médical de']));
      if (avecCiv) b.texte(tirer(CIVILITES.fr));
      b.entite('PER', genPersonne('fr')).texte(', né le').entite('DATE_NAISSANCE', genDateNaissance('fr'))
        .texte(', mentionne un').entite('SANTE', genSante('fr'))
        .texte(tirer(['pris en charge à', 'suivi au sein de'])).entite('ETABLISSEMENT', genEtablissement('fr')).texte('.');
    } else if (r < 0.60) {
      b.entite('PER', genPersonne('fr')).texte(', de nationalité').entite('NATIONALITE', tirer(NATIONALITES.fr))
        .texte(', occupe le poste de').entite('POSTE', genPoste('fr'))
        .texte('chez').entite('ORG', genOrg('fr')).texte('depuis').texte(String(entier(2017, 2025))).texte('.');
    } else if (r < 0.78) {
      b.texte('Salarié').entite('PER', genPersonne('fr')).texte('(matricule').entite('REFERENCE', genReference())
        .texte(') : suite à un').entite('SANTE', genSante('fr')).texte(', aménagement pour le poste de')
        .entite('POSTE', genPoste('fr')).texte('à').entite('LOC', genLoc('fr')).texte('.');
    } else {
      // Phrase neutre riche en rôles génériques pluriels, technos et mots académiques (100 % 'O')
      b.texte(tirer(['Toutefois,', 'Cependant,', 'En pratique,', 'Dans ce domaine,']))
        .texte(tirer(ROLES_GENERIQUES_PLURIEL.fr)).texte('utilisent').texte(tirer(TECH_ET_PUBLIC))
        .texte('et').texte(tirer(TECH_ET_PUBLIC)).texte('pour').texte(tirer(PIEGES_STRUCTURELS))
        .texte('sur la période').texte(genPlageDates('fr')).texte('.');
    }
    return;
  }

  if (lang === 'en') {
    if (r < 0.25) {
      b.texte(tirer(['The review was led by', 'Report submitted to', 'Approved by', 'Coordinated with']));
      if (avecCiv) b.texte(tirer(CIVILITES.en));
      b.entite('PER', genPersonne('en')).texte('(ID').entite('REFERENCE', genReference())
        .texte(') at').entite('ORG', genOrg('en')).texte('in').entite('LOC', genLoc('en')).texte('.');
    } else if (r < 0.50) {
      b.texte(tirer(['Patient', 'Employee', 'Applicant']));
      b.entite('PER', genPersonne('en')).texte('(born').entite('DATE_NAISSANCE', genDateNaissance('en'))
        .texte(',').entite('NATIONALITE', tirer(NATIONALITES.en)).texte('national) was admitted to')
        .entite('ETABLISSEMENT', genEtablissement('en')).texte('for').entite('SANTE', genSante('en')).texte('.');
    } else if (r < 0.72) {
      b.entite('PER', genPersonne('en')).texte('works as a').entite('POSTE', genPoste('en'))
        .texte('for').entite('ORG', genOrg('en')).texte('and requires accommodations due to')
        .entite('SANTE', genSante('en')).texte('.');
    } else {
      b.texte(tirer(['Still,', 'However,', 'Furthermore,', 'In this field,', 'Across the data,']))
        .texte('many').texte(tirer(ROLES_GENERIQUES_PLURIEL.en)).texte('rely on')
        .texte(tirer(TECH_ET_PUBLIC)).texte('or').texte(tirer(TECH_ET_PUBLIC))
        .texte('for translation quality and workflow evaluation during').texte(genPlageDates('en')).texte('.');
    }
    return;
  }

  if (lang === 'es') {
    if (r < 0.35) {
      b.texte(tirer(['El informe fue revisado por', 'Coordinado por', 'Remitido a']));
      if (avecCiv) b.texte(tirer(CIVILITES.es));
      b.entite('PER', genPersonne('es')).texte(', de nacionalidad').entite('NATIONALITE', tirer(NATIONALITES.es))
        .texte(', que trabaja como').entite('POSTE', genPoste('es'))
        .texte('en').entite('ORG', genOrg('es')).texte('(').entite('LOC', genLoc('es')).texte(').');
    } else if (r < 0.75) {
      b.texte('Historial clínico de').entite('PER', genPersonne('es'))
        .texte(', nacido el').entite('DATE_NAISSANCE', genDateNaissance('es'))
        .texte('en').entite('ETABLISSEMENT', genEtablissement('es'))
        .texte(': diagnóstico confirmado de').entite('SANTE', genSante('es')).texte('.');
    } else {
      b.texte('La plataforma utiliza').texte(tirer(TECH_ET_PUBLIC)).texte('y').texte(tirer(TECH_ET_PUBLIC))
        .texte('durante el periodo').texte(genPlageDates('es')).texte('.');
    }
    return;
  }

  // de
  if (r < 0.35) {
    b.texte(tirer(['Der Bericht wurde erstellt von', 'Geprüft durch', 'Zuständig ist']));
    if (avecCiv) b.texte(tirer(CIVILITES.de));
    b.entite('PER', genPersonne('de')).texte('(').entite('NATIONALITE', tirer(NATIONALITES.de))
      .texte('), tätig als').entite('POSTE', genPoste('de'))
      .texte('bei').entite('ORG', genOrg('de')).texte('in').entite('LOC', genLoc('de')).texte('.');
  } else if (r < 0.75) {
    b.texte('Befund für').entite('PER', genPersonne('de'))
      .texte(', geboren am').entite('DATE_NAISSANCE', genDateNaissance('de'))
      .texte(', behandelt am').entite('ETABLISSEMENT', genEtablissement('de'))
      .texte('wegen').entite('SANTE', genSante('de')).texte('.');
  } else {
    b.texte('Die Infrastruktur nutzt').texte(tirer(TECH_ET_PUBLIC)).texte('und').texte(tirer(TECH_ET_PUBLIC))
      .texte('im Zeitraum').texte(genPlageDates('de')).texte('.');
  }
}

// ── Régime 2 : Blocs de CV / listes à puces (non-prose) ─────────────────────
function construireBlocCv(b, lang) {
  const puce = tirer(['•', '·', '-', '|', '▪']);
  const entetes = MOTS_DE_FORME.cv[lang] || MOTS_DE_FORME.cv.en;
  if (chance(0.4)) b.entite('PER', genPersonne(lang, 'maj'));
  b.texte(tirer(entetes).toUpperCase());

  const nLignes = entier(2, 4);
  for (let i = 0; i < nLignes; i++) {
    const r = Math.random();
    if (r < 0.35) {
      b.texte(puce).entite('POSTE', genPoste(lang)).texte('—').entite('ORG', genOrg(lang))
        .texte(',').entite('LOC', genLoc(lang)).texte(`(${genPlageDates(lang)})`);
    } else if (r < 0.60) {
      b.texte(puce).entite('ETABLISSEMENT', genEtablissement(lang)).texte('—')
        .entite('LOC', genLoc(lang)).texte(genPlageDates(lang));
    } else {
      // Ligne purement technique / compétence (100 % 'O')
      b.texte(puce).texte(tirer(PIEGES_STRUCTURELS)).texte(':')
        .texte(tirer(TECH_ET_PUBLIC)).texte(puce).texte(tirer(TECH_ET_PUBLIC)).texte(puce).texte(tirer(TECH_ET_PUBLIC));
    }
  }
}

// ── Régime 3 : Formulaires administratifs / RH / médicaux ───────────────────
const LIBELLES_FORM = {
  fr: {
    PER: ['Nom', 'Nom de naissance', 'Prénom(s)', 'Patient', 'Salarié', 'Titulaire'],
    DATE_NAISSANCE: ['Date de naissance', 'Né(e) le'],
    LOC: ['Lieu de naissance', 'Ville', 'Commune'],
    NATIONALITE: ['Nationalité'],
    POSTE: ['Poste occupé', 'Fonction', 'Emploi'],
    ETABLISSEMENT: ['Établissement', 'Service hospitalier', 'École'],
    SANTE: ['Diagnostic', 'Pathologie', 'Motif médical', 'Allergies connues', 'Suivi médical'],
    PIEGE: [['Sexe', 'Masculin'], ['Sexe', 'Féminin'], ['Mentions', 'NÉANT'], ['Statut', 'Cadre'], ['Langues', 'Anglais C1 · Allemand B2'], ['Outils', 'Docker, PostgreSQL, GitHub']],
  },
  en: {
    PER: ['Full Name', 'Last Name', 'Patient Name', 'Employee'],
    DATE_NAISSANCE: ['Date of Birth', 'DOB'],
    LOC: ['Place of Birth', 'City', 'Location'],
    NATIONALITE: ['Nationality', 'Citizenship'],
    POSTE: ['Job Title', 'Position', 'Role'],
    ETABLISSEMENT: ['Institution', 'Hospital', 'School'],
    SANTE: ['Diagnosis', 'Medical Condition', 'Known Allergies', 'Clinical Follow-up'],
    PIEGE: [['Gender', 'Male'], ['Gender', 'Female'], ['Records', 'NONE'], ['Stack', 'GitHub, Docker, Kubernetes'], ['Department', 'Engineering']],
  },
  es: {
    PER: ['Nombre completo', 'Apellidos', 'Paciente', 'Empleado'],
    DATE_NAISSANCE: ['Fecha de nacimiento'],
    LOC: ['Lugar de nacimiento', 'Ciudad'],
    NATIONALITE: ['Nacionalidad'],
    POSTE: ['Puesto', 'Cargo'],
    ETABLISSEMENT: ['Centro', 'Hospital', 'Universidad'],
    SANTE: ['Diagnóstico', 'Condición médica', 'Alergias'],
    PIEGE: [['Sexo', 'Masculino'], ['Observaciones', 'NINGUNA'], ['Idiomas', 'Inglés C1, Francés B2']],
  },
  de: {
    PER: ['Name', 'Nachname', 'Patient', 'Mitarbeiter'],
    DATE_NAISSANCE: ['Geburtsdatum'],
    LOC: ['Geburtsort', 'Wohnort'],
    NATIONALITE: ['Staatsangehörigkeit'],
    POSTE: ['Beruf', 'Position'],
    ETABLISSEMENT: ['Einrichtung', 'Klinik', 'Hochschule'],
    SANTE: ['Diagnose', 'Befund', 'Bekannte Allergien'],
    PIEGE: [['Geschlecht', 'Männlich'], ['Abteilung', 'IT-Infrastruktur'], ['Sprachen', 'Englisch C1, Französisch B2']],
  },
};

function construireFormulaire(b, lang) {
  const cat = LIBELLES_FORM[lang];
  const sep = tirer([':', ' :', ' = ', '   ', ' — ']);
  const champs = ['PER', 'DATE_NAISSANCE', 'LOC', 'NATIONALITE', 'POSTE', 'ETABLISSEMENT', 'SANTE'];
  const n = entier(2, 5);
  for (let i = 0; i < n; i++) {
    if (chance(0.28)) {
      const [k, v] = tirer(cat.PIEGE);
      b.texte(k).texte(sep).texte(v);
      continue;
    }
    const type = tirer(champs);
    b.texte(tirer(cat[type])).texte(sep);
    if (type === 'PER') b.entite('PER', genPersonne(lang, chance(0.5) ? 'maj' : 'complet'));
    else if (type === 'DATE_NAISSANCE') b.entite('DATE_NAISSANCE', genDateNaissance(lang));
    else if (type === 'LOC') b.entite('LOC', chance(0.4) ? genLoc(lang).toUpperCase() : genLoc(lang));
    else if (type === 'NATIONALITE') b.entite('NATIONALITE', tirer(NATIONALITES[lang]));
    else if (type === 'POSTE') b.entite('POSTE', genPoste(lang));
    else if (type === 'ETABLISSEMENT') b.entite('ETABLISSEMENT', genEtablissement(lang));
    else if (type === 'SANTE') b.entite('SANTE', genSante(lang));
  }
}

// ── Régime 4 : Cellules isolées (CSV / XLSX) ────────────────────────────────
function construireCellule(b, lang) {
  if (chance(0.45)) {
    // Cellule négative dure : techno, en-tête de colonne ou mot de structure
    b.texte(tirer([...TECH_ET_PUBLIC, ...PIEGES_STRUCTURELS]));
    return;
  }
  const type = tirer(['PER', 'PER_SEUL', 'ORG', 'LOC', 'DATE_NAISSANCE', 'POSTE', 'SANTE', 'ETABLISSEMENT', 'NATIONALITE', 'REFERENCE']);
  if (type === 'PER') b.entite('PER', genPersonne(lang, tirer(['complet', 'maj', 'initiale'])));
  else if (type === 'PER_SEUL') b.entite('PER', genPersonne(lang, 'nom_seul'));
  else if (type === 'ORG') b.entite('ORG', genOrg(lang));
  else if (type === 'LOC') b.entite('LOC', genLoc(lang));
  else if (type === 'DATE_NAISSANCE') b.entite('DATE_NAISSANCE', genDateNaissance(lang));
  else if (type === 'POSTE') b.entite('POSTE', genPoste(lang));
  else if (type === 'SANTE') b.entite('SANTE', genSante(lang));
  else if (type === 'ETABLISSEMENT') b.entite('ETABLISSEMENT', genEtablissement(lang));
  else if (type === 'REFERENCE') b.entite('REFERENCE', genReference());
  else b.entite('NATIONALITE', tirer(NATIONALITES[lang]));
}

// ── Régime 5 : Blocs purement négatifs (sommaires, stack tech, prose IA) ────
function construireNegatifPur(b, lang) {
  if (chance(0.45)) {
    // Sommaire à points de suite (piège P2bis / P9)
    const secs = MOTS_DE_FORME.scolaire[lang] || MOTS_DE_FORME.scolaire.fr;
    for (let i = 0; i < entier(2, 4); i++) {
      b.texte(tirer(secs).toUpperCase()).texte('......').texte(String(entier(1, 75)));
    }
  } else {
    b.texte(tirer(PIEGES_STRUCTURELS)).texte('—')
      .texte(tirer(TECH_ET_PUBLIC)).texte(',').texte(tirer(TECH_ET_PUBLIC)).texte(',')
      .texte(tirer(TECH_ET_PUBLIC)).texte('(').texte(genPlageDates(lang)).texte(').')
      .texte(tirer(NEGATIFS_DURS)).texte('.');
  }
}

// ── Perturbations réalistes (sans changer le nombre de tokens) ──────────────
const sansAccents = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

function perturberTokens(tokens) {
  const r = Math.random();
  let bruit = 'normal';
  let fn = (t) => t;
  if (r < 0.13) {
    bruit = 'lower';
    fn = (t) => t.toLowerCase();
  } else if (r < 0.25) {
    bruit = 'upper';
    fn = (t) => t.toUpperCase();
  } else if (r < 0.34) {
    bruit = 'no_accent';
    fn = (t) => sansAccents(t);
  }
  // Sécurité : si une transformation altérait la tokenisation d'un jeton en
  // chaîne vide, on garde le jeton original.
  const out = tokens.map((t) => {
    const p = fn(t);
    return p && p.trim() ? p : t;
  });
  return { tokens: out, bruit };
}

// Validation stricte de la machine à états BIO.
export function verifierExempleBio(ex) {
  if (!Array.isArray(ex.tokens) || !Array.isArray(ex.tags) || ex.tokens.length === 0) {
    throw new Error('Exemple BIO vide ou mal formé');
  }
  if (ex.tokens.length !== ex.tags.length) {
    throw new Error(`Désalignement tokens/tags (${ex.tokens.length} vs ${ex.tags.length})`);
  }
  let prevType = null;
  for (let i = 0; i < ex.tags.length; i++) {
    const tag = ex.tags[i];
    if (!SET_LABELS.has(tag)) throw new Error(`Tag inconnu : ${tag}`);
    if (!ex.tokens[i] || !String(ex.tokens[i]).trim()) throw new Error(`Token vide à l'indice ${i}`);
    if (tag === 'O') {
      prevType = null;
    } else if (tag.startsWith('B-')) {
      prevType = tag.slice(2);
    } else if (tag.startsWith('I-')) {
      const t = tag.slice(2);
      if (prevType !== t) {
        throw new Error(`Transition BIO illégale à ${i} : ${ex.tags[i - 1] || 'START'} -> ${tag}`);
      }
    }
  }
  return true;
}

function choisirRegime() {
  const r = Math.random();
  if (r < 0.35) return 'prose';
  if (r < 0.60) return 'cv';
  if (r < 0.80) return 'formulaire';
  if (r < 0.90) return 'cellule';
  return 'negatif_pur';
}

export function genererExempleBio({
  lang = tirer(['fr', 'fr', 'en', 'en', 'es', 'de']),
  regime = choisirRegime(),
} = {}) {
  const b = new ConstructeurBio();
  if (regime === 'prose') {
    const nPhrases = entier(1, 3);
    for (let i = 0; i < nPhrases; i++) ajouterPhraseProse(b, lang);
  } else if (regime === 'cv') {
    construireBlocCv(b, lang);
  } else if (regime === 'formulaire') {
    construireFormulaire(b, lang);
  } else if (regime === 'cellule') {
    construireCellule(b, lang);
  } else {
    construireNegatifPur(b, lang);
  }

  const { tokens, bruit } = perturberTokens(b.tokens);
  const ex = { tokens, tags: b.tags, lang, regime, bruit };
  verifierExempleBio(ex);
  return ex;
}

const { pathToFileURL } = await import('node:url');
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const n = Number(process.argv[2]) || 5000;
  const counts = Object.fromEntries(LABELS_BIO.map(l => [l, 0]));
  const parRegime = Object.fromEntries(REGIMES.map(r => [r, 0]));
  const parLang = Object.fromEntries(LANGUES_CIBLES.map(l => [l, 0]));
  const distincts = {};
  for (const l of LABELS_BIO) if (l.startsWith('B-')) distincts[l.slice(2)] = new Set();

  for (let i = 0; i < n; i++) {
    const ex = genererExempleBio();
    parRegime[ex.regime]++;
    parLang[ex.lang]++;
    for (let j = 0; j < ex.tags.length; j++) {
      const t = ex.tags[j];
      counts[t]++;
      if (t.startsWith('B-')) {
        const type = t.slice(2);
        let k = j + 1;
        while (k < ex.tags.length && ex.tags[k] === `I-${type}`) k++;
        distincts[type].add(ex.tokens.slice(j, k).join(' ').toLowerCase());
      }
    }
    process.stdout.write(JSON.stringify({ tokens: ex.tokens, tags: ex.tags, lang: ex.lang, regime: ex.regime }) + '\n');
  }

  console.error(`${n} exemples BIO générés.`);
  console.error('Régimes    :', Object.entries(parRegime).map(([k, v]) => `${k}=${v}`).join(' · '));
  console.error('Langues    :', Object.entries(parLang).map(([k, v]) => `${k}=${v}`).join(' · '));
  console.error('Spans B-*  :', Object.entries(counts).filter(([k]) => k.startsWith('B-')).map(([k, v]) => `${k.slice(2)}=${v}`).join(' · '));
  console.error('DISTINCTS  :', Object.entries(distincts).map(([k, s]) => `${k}=${s.size}`).join(' · '));
}
