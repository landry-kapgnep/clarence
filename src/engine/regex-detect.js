// Passe 1 - détection structurée déterministe (portée du prototype validé,
// enrichie des patterns contextuels issus du pseudonymiseur Python).
import { luhnCheck, ibanCheck, nirCheck, dniCheck } from './validators.js';
import { HONORIFIC_ALT } from './honorifics.js';

// Séparateur entre les composants d'un nom capté par civilité : espaces
// horizontaux, ou un seul retour à la ligne - jamais une ligne vide.
//
// `\s+` (l'ancien séparateur) traverse tout, y compris un saut de paragraphe :
// « Tuteur pédagogique : Madame Hélène Brassard\n\nSOMMAIRE » produisait une
// entité PER « Hélène Brassard\n\nSOMMAIRE », donc le titre de section masqué
// avec le nom. Mesuré sur le banc : c'était l'un des trois sur-masquages.
// Un titre de section ne suit jamais un nom sans ligne vide, alors qu'un nom
// coupé par un retour à la ligne simple (« Sébastien\nVaquier ») est courant
// dans un texte au fil de l'eau - d'où le newline unique toléré.
const SEP_NOM = '(?:[^\\S\\r\\n]+|[^\\S\\r\\n]*\\r?\\n[^\\S\\r\\n]*)';

// Premiers mots interdits pour un nom capté par civilité (titres, fonctions).
const STOP_NOMS_CIVILITE = new Set([
  'président', 'présidente', 'directeur', 'directrice', 'professeur',
  'docteur', 'ministre', 'maire', 'université', 'faculté'
]);

// ===== Briques réutilisables pour les motifs internationaux =================
// Approche « motif + mot-clé de contexte » : c'est la technique de référence
// (celle de Microsoft Presidio, dont le catalogue est en Python - on porte les
// motifs, pas le code). Elle règle le cas qu'aucun catalogue ne peut couvrir :
// les identifiants ARBITRAIRES propres à une organisation (CUST-849204-X), où
// seul le libellé voisin dit qu'il s'agit d'un identifiant.

const MOIS = 'January|February|March|April|May|June|July|August|September|October|November|December'
  + '|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec'
  + '|janvier|février|fevrier|mars|avril|mai|juin|juillet|août|aout|septembre|octobre|novembre|décembre|decembre';

// Formats de date acceptés : numérique (JJ/MM/AAAA et variantes), ISO
// (AAAA-MM-JJ), littéral EN/FR (« March 14, 1988 », « 14 mars 1988 ») et
// mois+année seuls (« August 2028 », typique d'une date d'expiration).
const DATE = `(?:\\d{1,2}[\\/.-]\\d{1,2}[\\/.-]\\d{2,4}`
  + `|\\d{4}-\\d{2}-\\d{2}`
  + `|(?:${MOIS})\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}`
  + `|\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MOIS})\\s+\\d{4}`
  + `|(?:${MOIS})\\s+\\d{4}`
  // Mois/année numérique en dernier dans l'alternance : plus permissif, il ne
  // doit être tenté qu'à défaut d'un format complet. Sans danger car les motifs
  // qui utilisent DATE exigent tous un libellé de contexte.
  + `|\\d{1,2}[\\/.-]\\d{4})`;

// États américains : liste stable (administrative, pas technologique - elle ne
// « périme » pas comme une liste de frameworks). Sert à reconnaître un code
// postal US, qui sinon est un simple nombre de 5 chiffres indiscernable.
const ETATS_US = 'Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia'
  + '|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts'
  + '|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey'
  + '|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania'
  + '|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia'
  + '|Washington|West Virginia|Wisconsin|Wyoming';

// Types de voie et articles, partagés par les deux motifs d'adresse : l'un
// exige un numéro, l'autre non, et deux copies de la même liste divergeraient
// au premier ajout.
// Les variantes de casse sont écrites en dur : le motif numéroté tourne SANS le
// drapeau `i` (ses groupes [A-ZÀ-Ü] exigent délibérément une majuscule pour le
// nom de la voie), donc une liste en minuscules seules lui ferait rater
// « 99 Av. Jean Jaurès ».
const VOIES_FR = String.raw`(?:[Rr]ue|[Aa]venue|[Aa]v\.|[Bb]oulevard|[Bb]d\.?`
  + String.raw`|[Ii]mpasse|[Aa]ll[ée]e|[Cc]hemin|[Pp]lace|[Cc]ours|[Qq]uai`
  + String.raw`|[Rr]oute|[Ss]quare|[Pp]assage)`;
const ARTICLES_FR = String.raw`(?:de\s+la\s+|de\s+l'|du\s+|des\s+|de\s+|d'|la\s+|le\s+)`;
// Sans numéro pour la borner, une voie doit se reconnaître à son seul type. On
// retire donc ceux qui sont AUSSI des noms communs ordinaires : cours, route,
// place, chemin, passage, square. Mesuré, ils produisaient « cours du pétrole
// monte », « route est longue » et « chemin de fer ».
const VOIES_FR_SANS_NUMERO =
  String.raw`(?:rue|avenue|av\.|boulevard|bd\.?|impasse|all[ée]e|quai)`;

export const REGEX_PATTERNS = [
  { type: 'EMAIL', re: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, validate: null },
  // maskIfStructureMatches : la structure IBAN (pays connu + 2 chiffres + corps
  // groupé) est si distinctive qu'on masque même si le mod-97 échoue - numéro
  // fabriqué OU vrai IBAN mal recopié restent sensibles (priorité au zéro-fuite ;
  // sans ça les détecteurs plus faibles déchiquettent le numéro et en laissent
  // fuir une partie). Liste blanche de pays (SEPA + voisins usuels) : évite
  // qu'un code alphanum quelconque commençant par 2 lettres soit pris pour un
  // IBAN. Longueur minimale garantie par {3,7} groupes de 4 (≥ 16 caractères).
  {
    type: 'IBAN',
    re: /\b(?:FR|MC|BE|CH|DE|ES|IT|PT|LU|NL|GB|IE|AT|DK|SE|NO|FI|PL|CZ|RO|GR|HR|HU|SK|SI|BG|LT|LV|EE|MT|CY|AD|SM)\d{2}(?:\s?[A-Z0-9]{4}){3,7}(?:\s?[A-Z0-9]{1,3})?\b/g,
    validate: m => ibanCheck(m),
    maskIfStructureMatches: true
  },
  {
    type: 'CARTE_BANCAIRE',
    // Commence et finit sur un chiffre (sinon le séparateur final est avalé
    // et le span bat un SIRET identique à la résolution de chevauchement).
    re: /\b\d(?:[ -]?\d){12,18}\b/g,
    validate: m => {
      const digits = m.replace(/[ -]/g, '');
      return digits.length >= 13 && digits.length <= 19 && luhnCheck(digits);
    }
  },
  {
    // Structure NIR distinctive (sexe/année/mois 01-12/dép + clé) → masquage sur
    // structure même si la clé de contrôle échoue (cf. IBAN : priorité zéro-fuite).
    type: 'NIR',
    re: /\b[12]\s?\d{2}\s?(?:0[1-9]|1[0-2])\s?(?:\d{2}|2[AB])\s?\d{3}\s?\d{3}\s?\d{2}\b/gi,
    validate: m => nirCheck(m),
    maskIfStructureMatches: true
  },
  {
    type: 'SIRET_SIREN',
    re: /\b\d{3}[\s]?\d{3}[\s]?\d{3}(?:[\s]?\d{5})?\b/g,
    validate: m => {
      const digits = m.replace(/\s/g, '');
      if (digits.length !== 9 && digits.length !== 14) return false;
      return luhnCheck(digits);
    }
  },
  // (?<!\d)…(?!\d) : ne jamais matcher un « faux téléphone » constitué d'un
  // fragment de 10 chiffres pris au milieu d'un nombre plus long (ex. une carte
  // ou un IBAN sans espaces) - sinon on déchiquette le numéro et on en laisse
  // fuir une partie.
  { type: 'TELEPHONE', re: /(?<!\d)(?:(?:\+33|0033)[\s.-]?|0)[1-9](?:[\s.-]?\d{2}){4}(?!\d)/g, validate: null },
  // Code postal à 5 chiffres suivi d'une ville. Le format est commun à la
  // France, l'Espagne et l'Allemagne - le motif les couvre donc tous les trois
  // sans rien ajouter, ce qui est le bon signe d'une règle bien posée.
  //
  // UN MOT DE LIAISON PEUT S'INTERCALER, et son absence était un vrai trou :
  // « 28013 Madrid » passait mais « 08001 para Barcelona » et « 20095 für
  // Hamburg » fuyaient - mesuré sur les pages ES/DE du document piégé. Le
  // défaut vaut aussi en français (« 75001 dans Paris »), il n'était donc pas
  // propre à l'i18n : la page multilingue a révélé un bug franco-français.
  //
  // Un seul mot, de 5 lettres au plus : au-delà on relierait un nombre à une
  // ville trop lointaine (« 10000 personnes vivent à Nantes »). La majuscule
  // exigée sur le mot suivant reste le garde-fou principal.
  {
    type: 'CODE_POSTAL_VILLE',
    re: /\b\d{5}\b(?=\s+(?:[a-zà-ÿ]{1,5}\s+)?[A-ZÀ-Ü][a-zà-ÿ]+)/g,
    validate: null
  },
  {
    // IPv4 : structure très reconnaissable, octets bornés à 255. Peut matcher
    // un numéro de version logicielle exotique (1.2.3.4) - sur-masquage rare
    // et bénin, préférable à laisser fuir une adresse réseau (zéro-fuite).
    type: 'IP',
    re: /\b(?:\d{1,3}\.){3}\d{1,3}\b/g,
    validate: m => m.split('.').every(o => Number(o) <= 255)
  },
  {
    // Adresse MAC : 6 octets hexadécimaux séparés par ':' ou '-'.
    type: 'MAC',
    re: /\b[0-9A-F]{2}(?:[:-][0-9A-F]{2}){5}\b/gi,
    validate: null
  },
  {
    // BIC/SWIFT : 4 lettres banque + pays (même liste blanche que l'IBAN -
    // sans elle, tout mot de 8 lettres majuscules matcherait, ex. PASSWORD)
    // + 2 alphanum + branche optionnelle.
    type: 'BIC',
    re: /\b[A-Z]{4}(?:FR|MC|BE|CH|DE|ES|IT|PT|LU|NL|GB|IE|AT|DK|SE|NO|FI|PL|CZ|RO|GR|HR|HU|SK|SI|BG|LT|LV|EE|MT|CY|AD|SM)[A-Z0-9]{2}(?:[A-Z0-9]{3})?\b/g,
    validate: null
  },
  {
    // BIC avec contexte explicite (« BIC: », « SWIFT: ») : le libellé lève
    // l'ambiguïté, donc pas de liste blanche de pays - rattrape les BIC à
    // pays exotique ou mal recopié (cf. cartes/SIREN par contexte, zéro-fuite).
    type: 'BIC',
    re: /(?:BIC|SWIFT)\s*:?\s*([A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?)\b/g,
    extract: 1,
    validate: null
  },
  // Montant + devise. Deux styles de décimale : virgule FR (1 240,50) ET point
  // international (6540.00). Partie entière soit groupée par séparateurs, soit
  // suite brute de chiffres (6540). Sans le point décimal, "6540.00 EUR" laissait
  // fuir "6540." (seul "00 EUR" était masqué). Fix vs prototype : (?!\w) après €.
  { type: 'MONTANT', re: /\b(?:\d{1,3}(?:[ .]\d{3})+|\d+)(?:[.,]\d{1,2})?\s?(?:€|EUR|euros?|CHF)(?!\w)/gi, validate: null },
  {
    // Carte avec contexte explicite (« Visa : », « CB : ») → masquée même si Luhn
    // échoue : numéro fabriqué OU vrai numéro mal recopié restent sensibles, et
    // le libellé lève l'ambiguïté d'une longue suite de chiffres (priorité zéro-fuite).
    type: 'CARTE_BANCAIRE',
    re: /(?:carte(?:\s+bancaire)?|cb|visa|mastercard)\s*(?:premier|gold|business)?\s*:?\s*(\d(?:[ -]?\d){11,18})/gi,
    extract: 1,
    validate: null
  },
  {
    // SIREN/SIRET avec contexte explicite → masqué même si Luhn échoue (idem carte).
    type: 'SIRET_SIREN',
    re: /(?:siren|siret)\s*(?:n[°ºo]?)?\s*:?\s*(\d(?:[ ]?\d){8,13})/gi,
    extract: 1,
    validate: null
  },
  {
    type: 'ADRESSE',
    // Le type de voie accepte l'initiale majuscule : le motif était sensible à
    // la casse et ne connaissait que « av. », donc « 99 Av. Jean Jaurès »
    // n'était pas une adresse - et le modèle récupérait « Jean Jaurès » comme
    // une PERSONNE (mesuré sur tous-defauts.pdf). On ne met pas le drapeau `i`
    // sur tout le motif : les groupes [A-ZÀ-Ü] plus loin exigent délibérément
    // une majuscule pour le nom de la voie.
    re: new RegExp(String.raw`\b\d{1,4}\s?(?:bis|ter)?\s*,?\s*` + VOIES_FR
      + String.raw`\s+` + ARTICLES_FR
      + String.raw`?[A-Za-zÀ-ÿ0-9'-]+(?:\s+[A-ZÀ-Ü][a-zà-ÿ'-]+){0,3}`, 'g'),
    validate: null
  },
  {
    // Voie SANS numéro : « rue de la Liberté », « avenue Foch ».
    //
    // Le motif numéroté ci-dessus exige un numéro, ce qui laissait passer toute
    // mention de voie sans lui. Mesuré : le modèle contextuel trouve pourtant
    // « rue de la liberté » à 0,90, mais nos garde-fous la rejettent - en
    // minuscules faute de majuscule, en capitales parce que « rue » et
    // « liberté » sont au dictionnaire. Elle ne pouvait donc être masquée par
    // personne.
    //
    // Une liste statique est admissible ici pour la même raison que les
    // civilités : les types de voie sont une classe FERMÉE, une langue en
    // compte une poignée et n'en invente pas.
    //
    // Le nom qui suit est EXIGÉ, sinon « je marche dans la rue » deviendrait
    // une adresse. Le numéro n'étant plus là pour borner le sur-masquage,
    // c'est ce nom qui borne.
    type: 'ADRESSE',
    re: new RegExp(String.raw`\b` + VOIES_FR_SANS_NUMERO + String.raw`\s+`
      + ARTICLES_FR + String.raw`?[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9'-]*`
      // La suite exige une majuscule, comme dans le motif numéroté : sinon elle
      // avale le verbe qui suit (« route est longue »).
      + String.raw`(?:\s+[A-ZÀ-Ü][a-zà-ÿ'-]+){0,2}`, 'gi'),
    validate: null
  },
  {
    // Adresses espagnoles et allemandes.
    //
    // Deux constructions que le motif français ne pouvait pas couvrir :
    //  - espagnol : le type de voie précède et le numéro suit (« Calle Mayor 12 »,
    //    « Avenida de la Constitución 45 »), l'inverse du français ;
    //  - allemand : le type de voie est soudé au nom (« Hauptstraße 15 »,
    //    « Bahnhofstr. 7a ») - aucune segmentation par espace ne le trouve, il
    //    faut le chercher comme suffixe.
    //
    // Le numéro reste exigé dans les deux cas : c'est lui qui distingue une
    // adresse d'une simple mention de rue, et il borne le sur-masquage.
    type: 'ADRESSE',
    re: new RegExp(
      // ES : type de voie + nom + numéro. « C/ » est l'abréviation de Calle.
      String.raw`\b(?:C\/|Calle|Avenida|Avda\.?|Plaza|Paseo|Carrer|Rambla)\s+`
      + String.raw`(?:de\s+la\s+|del\s+|de\s+|la\s+)?[A-ZÀ-Ü][A-Za-zÀ-ÿ'-]*`
      + String.raw`(?:\s+[A-Za-zÀ-ÿ'-]+){0,3}\s+\d{1,4}[A-Za-z]?\b`
      // DE : nom soudé à son type de voie, puis numéro (« 7a » possible).
      + String.raw`|\b[A-ZÀ-Ü][A-Za-zÀ-ÿ]*(?:stra(?:ß|ss)e|str\.|weg|platz|allee|gasse|ufer)\s+\d{1,4}[A-Za-z]?\b`,
      'g'),
    validate: null
  },
  {
    // Date de naissance - contexte explicite FR **ET EN**, tous formats de date
    // (« born on March 14, 1988 » ne passait pas : motif FR-only + date
    // numérique seule). Contexte = quasi zéro faux positif.
    // extract: seul le groupe (la date) est masqué, pas le libellé.
    type: 'DATE_NAISSANCE',
    re: new RegExp(
      `(?:n[ée]e?\\s+le|n[ée]e?\\s*:|date\\s+de\\s+naissance\\s*:?`
      + `|born\\s+on|born|date\\s+of\\s+birth|d\\.?o\\.?b\\.?|birth\\s*date)`
      + `\\s*[:=]?\\s*(${DATE})`, 'gi'),
    extract: 1,
    validate: null
  },
  {
    // Autres dates sensibles identifiées par leur libellé (expiration de carte
    // ou de titre, délivrance). Volontairement PAS « toutes les dates » : dans
    // un CV, masquer les dates d'emploi rendrait le document inutilisable.
    type: 'DATE',
    re: new RegExp(
      `(?:expir\\w*|valid\\s+(?:until|thru|through)|valable\\s+jusqu'?au?`
      + `|issued\\s+(?:on)?|d[ée]livr[ée]\\w*\\s+le|[ée]mis\\s+le)`
      + `\\s*(?:date)?\\s*(?:set\\s+for)?\\s*[:=]?\\s*(${DATE})`, 'gi'),
    extract: 1,
    validate: null
  },
  {
    // Identifiant national : SSN américain (3-2-4). Format très distinctif,
    // masqué même sans libellé (priorité zéro-fuite) ; aucun checksum n'existe.
    type: 'ID_NATIONAL',
    re: /\b\d{3}-\d{2}-\d{4}\b/g,
    validate: null
  },
  {
    // Téléphone nord-américain au format national. Deux graphies très
    // distinctives - indicatif régional entre parenthèses, ou groupes 3-3-4 -
    // qui se passent de libellé, comme le SSN juste au-dessus.
    //
    // À ne pas confondre avec le SSN (3-2-4) : les longueurs de groupes
    // diffèrent, les deux motifs ne peuvent pas se recouvrir.
    type: 'TELEPHONE',
    re: /(?<!\d)(?:\(\d{3}\)\s?\d{3}[-.\s]?\d{4}|\d{3}-\d{3}-\d{4})(?!\d)/g,
    validate: null
  },
  {
    // Téléphone au format national annoncé par un libellé, tous pays.
    //
    // Pourquoi pas de motif nu par pays. libphonenumber tourne volontairement
    // Sans pays par défaut : avec `FR`, il prend « 483 921 657 » (le piège
    // SIREN de la fixture) pour un numéro français. Ajouter des motifs
    // nationaux nus réintroduirait ce risque pays par pays - une suite de 9 ou
    // 10 chiffres est trop banale pour être masquée sans contexte.
    //
    // Le libellé lève l'ambiguïté, exactement comme pour les identifiants
    // nationaux. Les formats internationaux (+34, +49) sont déjà couverts par
    // libphonenumber et n'ont pas besoin de ça - mesuré : ils passaient déjà.
    type: 'TELEPHONE',
    re: /\b(?:t[ée]l[ée]phone|t[ée]l\.?|phone|telefon(?:nummer)?|tel[ée]fono|fijo|festnetz|mobile?|m[oó]vil|handy|portable|cell(?:ular)?)\s*[:=]?\s*(\+?\d[\d\s.()-]{6,16}\d)(?!\d)/gi,
    extract: 1,
    validate: null
  },
  {
    // Identifiants nationaux annoncés par un libellé, qui lève l'ambiguïté
    // d'une suite de chiffres banale.
    //
    // Libellés espagnols et allemands ajoutés parce que le motif était
    // anglophone. Ces deux-là n'ont pas de clé de contrôle vérifiable et
    // « 11 chiffres » nu est trop banal pour être masqué sans contexte : le
    // libellé est indispensable ici, contrairement au DNI.
    //
    // Un VERBE de liaison peut séparer le libellé de la valeur, sinon le motif
    // marche sur une fiche et échoue sur une phrase rédigée. Un seul mot :
    // au-delà on relierait un libellé à une valeur trop lointaine.
    type: 'ID_NATIONAL',
    // Le préfixe `[A-Z]{0,2}` sert aux identifiants qui commencent par des
    // lettres (le NI britannique, « AB 123456 C »). Mais sous le drapeau `i`
    // il avale aussi le mot de liaison : la valeur capturée devenait
    // « is 123-45-6789 », et comme le span le plus long gagne à la fusion, le
    // mot « is » aurait été masqué avec le numéro. Le lookahead l'interdit.
    re: /(?:social\s+security(?:\s+number)?|ssn|national\s+insurance(?:\s+number)?|nhs\s+number|tax\s+id(?:entification)?(?:\s+number)?|seguridad\s+social|n[uú]mero\s+de\s+afiliaci[oó]n|steuer-?(?:id|nummer)|steueridentifikationsnummer|idnr|sozialversicherungsnummer|versicherungsnummer)\s*(?:\s(?:is|was|est|était|sera|lautet|ist|es)\b)?\s*[:=]?\s*((?!(?:is|was|est|était|sera|lautet|ist|es)\b)[A-Z]{0,2}\s?\d[\d\s-]{6,15}\d)\b/gi,
    extract: 1,
    validate: null
  },
  {
    // DNI / NIE espagnols. Contrairement aux deux précédents, ceux-ci portent
    // une clé de contrôle calculable (n mod 23 dans TRWAGMYFPDXBNJZSQVHLCKE),
    // donc ils se passent de libellé.
    //
    // Validation stricte, sans maskIfStructureMatches : « 8 chiffres + une
    // lettre » est une forme faible qu'un code produit ou une référence interne
    // peut prendre par accident. Même arbitrage que la carte bancaire (Luhn
    // strict) plutôt que l'IBAN ou le NIR, dont la structure se suffit.
    type: 'ID_NATIONAL',
    re: /\b[XYZ]?\d{7,8}[A-Z]\b/g,
    validate: dniCheck
  },
  {
    // Identifiants étudiants français, constatés sur un vrai certificat de
    // scolarité. Deux formats voisins sur le même document :
    //   « Id. National : 080924167CD »  (INE : 9 chiffres + 2 lettres, ou 11
    //                                    chiffres pour l'ancien format BEA)
    //   « N° Etudiant : 12201603 »      (numéro propre à l'établissement)
    // Ces valeurs suivent un élève toute sa scolarité et servent de clé de
    // rapprochement entre fichiers : elles identifient aussi sûrement qu'un nom.
    // Le libellé est indispensable - « 12201603 » nu est une suite de chiffres
    // banale qu'on ne masquerait pas sans lui.
    type: 'ID_NATIONAL',
    re: /(?:id\.?\s*national|(?:num[ée]ro|n[°º]|no\.?)\s*(?:national\s*d?['’]?\s*)?[ée]tudiant|national\s*d['’]\s*[ée]tudiant|\bINE\b|\bBEA\b)\s*[:=]?\s*(\d{8,11}[A-Z]{0,2})\b/gi,
    extract: 1,
    validate: null
  },
  {
    // Identifiant interne ALPHANUMÉRIQUE annoncé par un libellé - le cas
    // qu'aucun catalogue de motifs ne peut deviner (« account identifier
    // CUST-849204-X » : la forme est propre à l'organisation, seul le libellé
    // voisin la qualifie). Complète la REFERENCE numérique FR ci-dessus.
    type: 'REFERENCE',
    // Un VERBE de liaison peut séparer le libellé de la valeur (« his employee
    // identifier IS EMP-4471-KD »). Sans ce groupe optionnel le motif échouait
    // sur une phrase rédigée tout en marchant sur un libellé collé.
    //
    // Libellés français ajoutés après coup, le motif étant intégralement
    // anglophone : « Réf. interne : EMP-4471-KD » fuyait.
    //
    // Un seul mot de liaison, et un qualificatif optionnel volontairement
    // court : au-delà on relierait un libellé à une valeur trop lointaine.
    re: /\b(?:account|customer|client|member|employee|patient|policy|subscriber|user|order|invoice|badge|case|file|r[ée]f[ée]rence|r[ée]f\.?|matricule|identifiant|dossier|adh[ée]rent)\s*(?:identifier|number|no\.?|id|#)?\s*(?:\s+(?:interne|externe|unique))?\s*(?:\s(?:is|was|est|était|sera)\b)?\s*[:=]?\s*([A-Z][A-Z0-9]*(?:[-_\/][A-Z0-9]+)+)\b/gi,
    extract: 1,
    validate: null
  },
  {
    // Code postal US : 5 chiffres (ou ZIP+4) précédés d'un état - sinon
    // indiscernable d'un nombre quelconque. « Springfield, Oregon, 97477 ».
    type: 'CODE_POSTAL_VILLE',
    re: new RegExp(`(?:${ETATS_US})\\s*,?\\s*(\\d{5}(?:-\\d{4})?)\\b`, 'g'),
    extract: 1,
    validate: null
  },
  {
    // ZIP+4 seul : format assez distinctif pour se passer de contexte.
    type: 'CODE_POSTAL_VILLE',
    re: /\b\d{5}-\d{4}\b/g,
    validate: null
  },
  {
    // Code postal annoncé (ZIP/postal code/postcode) - couvre aussi les formats
    // britannique et canadien, impossibles à deviner sans libellé.
    type: 'CODE_POSTAL_VILLE',
    re: /\b(?:zip(?:\s*code)?|postal\s+code|postcode|code\s+postal)\s*[:=]?\s*(\d{5}(?:-\d{4})?|[A-Z]\d[A-Z]\s?\d[A-Z]\d|[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2})\b/gi,
    extract: 1,
    validate: null
  },
  {
    // 4 derniers chiffres d'une carte : identifiants partiels très courants
    // (« card ending in 4242 »), invisibles pour le motif carte complet.
    type: 'CARTE_BANCAIRE',
    re: /(?:ending\s+(?:in|with)|last\s+four(?:\s+digits)?|se\s+terminant\s+par|derniers?\s+chiffres?)\s*[:=]?\s*(\d{4})\b/gi,
    extract: 1,
    validate: null
  },
  {
    // Numéros de dossier/client/etc. avec contexte. Garde anti-année.
    type: 'REFERENCE',
    re: /\b(?:dossier|client|matricule|contrat|facture|commande|abonnement|adh[ée]rent|[ée]tudiant|r[ée]f[ée]rence|r[ée]f\.?)\s*(?:client|dossier)?\s*(?:n[°ºo]?\s*|num[ée]ro\s*)?:?\s*(\d{4,12})\b/gi,
    extract: 1,
    validate: m => !/^(19|20)\d\d$/.test(m)
  },
  {
    // Handle de profil social/pro : identifie directement une personne, et
    // contient très souvent le nom en minuscules (« linkedin.com/in/adrien-mesnard »)
    // - forme que le NER ne détecte pas. Déterministe : le domaine lève toute
    // ambiguïté, donc aucun risque de faux positif sur de la prose.
    // extract: seul le handle est masqué, le domaine reste lisible (contexte utile).
    type: 'PSEUDO',
    re: /(?:linkedin\.com\/in\/|github\.com\/|gitlab\.com\/|x\.com\/|twitter\.com\/|instagram\.com\/|facebook\.com\/|tiktok\.com\/@|behance\.net\/|dribbble\.com\/|medium\.com\/@|t\.me\/)([A-Za-z0-9](?:[A-Za-z0-9._-]{1,38})?)/gi,
    extract: 1,
    validate: null
  },
  {
    // Civilité + nom : rattrape en déterministe des noms que le NER peut rater.
    // Civilités multilingues via la liste partagée (honorifics.js) : le motif
    // ne connaissait que le français, donc « Mr Smith » n'était détecté que si
    // le modèle contextuel le voyait - aucun filet déterministe en anglais.
    type: 'PER',
    re: new RegExp(
      `\\b(?:${HONORIFIC_ALT})${SEP_NOM}` +
      `((?:[A-ZÀ-Ü][a-zà-ÿ]+(?:[-'][A-ZÀ-Ü]?[a-zà-ÿ]+)*|[A-ZÀ-Ü]{2,})` +
      `(?:${SEP_NOM}(?:[A-ZÀ-Ü][a-zà-ÿ]+(?:[-'][A-ZÀ-Ü]?[a-zà-ÿ]+)*|[A-ZÀ-Ü]{2,})){0,2})`,
      'g'
    ),
    extract: 1,
    validate: m => !STOP_NOMS_CIVILITE.has(m.split(/\s+/)[0].toLowerCase())
  },
  {
    // Sonde de formulaire (Piste 2) : paires « Libellé : Valeur » ou alignées
    // par 2+ espaces pour les noms/prénoms là où GLiNER perd le signal.
    type: 'PER',
    re: /(?:^|[\r\n])\s*(?:nom(?:\s+de\s+(?:famille|naissance|jeune\s+fille)|[ \t]+d['’]usage)?|pr[ée]nom(?:\(s\)|s)?|last\s+name|first\s+name|full\s+name|surname|given\s+name|apellidos?|nombres?|nachname|vorname)\s*(?:[:=]|[ \t]{2,})\s*([^\r\n\t]{2,60}?)(?=[ \t]*(?:$|[\r\n]))/gim,
    extract: 1,
    validate: m => !/^(?:n[ée]ant|none|n\/a|-+|inconnu|unknown)$/i.test(m)
      && /^\p{Lu}/u.test(m)
      && !STOP_NOMS_CIVILITE.has(m.split(/\s+/)[0].toLowerCase())
  },
  {
    // Sonde de formulaire pour date de naissance (FR/EN/ES/DE).
    type: 'DATE_NAISSANCE',
    re: /(?:^|[\r\n])\s*(?:date\s+de\s+naissance|n[ée](?:e)?\s+le|date\s+of\s+birth|birth\s*date|dob|fecha\s+de\s+nacimiento|geburtsdatum)\s*(?:[:=]|[ \t]{2,})\s*([^\r\n\t]{4,40}?)(?=[ \t]*(?:$|[\r\n]))/gim,
    extract: 1,
    validate: m => /\d/.test(m)
  },
  {
    // Sondes déterministes pour types sensibles souvent ratés par GLiNER :
    // restent filtrées par `disabledTypes` si l'utilisateur les laisse décochés.
    type: 'NATIONALITE',
    re: /(?:^|[\r\n])\s*(?:nationalit[ée]|nationality|nacionalidad|staatsangeh[öo]rigkeit)\s*(?:[:=]|[ \t]{2,})\s*([^\r\n\t]{3,40}?)(?=[ \t]*(?:$|[\r\n]))/gim,
    extract: 1,
    validate: m => /\p{L}{3}/u.test(m) && !/^(?:n[ée]ant|none|n\/a|-+)$/i.test(m)
  },
  {
    type: 'POSTE',
    re: /(?:^|[\r\n])\s*(?:poste(?:\s+occup[ée])?|fonction|job\s+title|position|cargo|beruf)\s*(?:[:=]|[ \t]{2,})\s*([^\r\n\t]{3,60}?)(?=[ \t]*(?:$|[\r\n]))/gim,
    extract: 1,
    validate: m => /\p{L}{3}/u.test(m) && !/^(?:n[ée]ant|none|n\/a|-+)$/i.test(m)
  },
  {
    type: 'SANTE',
    re: /(?:^|[\r\n])\s*(?:diagnostic|pathologie|maladie|allergie|medical\s+condition|allergy|suivi\s+m[ée]dical)\s*(?:[:=]|[ \t]{2,})\s*([^\r\n\t]{3,80}?)(?=[ \t]*(?:$|[\r\n]))/gim,
    extract: 1,
    validate: m => /\p{L}{3}/u.test(m) && !/^(?:n[ée]ant|none|n\/a|-+|aucun(?:e)?)$/i.test(m)
  }
];

export function detectRegex(text) {
  const found = [];
  for (const pattern of REGEX_PATTERNS) {
    let match;
    pattern.re.lastIndex = 0;
    while ((match = pattern.re.exec(text)) !== null) {
      const value = pattern.extract ? match[pattern.extract] : match[0];
      if (!value) continue;
      const offset = pattern.extract ? match[0].indexOf(value) : 0;
      const validated = pattern.validate ? pattern.validate(value) : null;
      // Rejet si le checksum échoue - sauf pour les types à structure très
      // distinctive (maskIfStructureMatches : IBAN, NIR), masqués quand même
      // (le champ `validated` reste honnête : false si le checksum a échoué).
      if (pattern.validate && !validated && !pattern.maskIfStructureMatches) continue;
      found.push({
        type: pattern.type,
        value,
        start: match.index + offset,
        end: match.index + offset + value.length,
        source: 'regex',
        validated: pattern.validate ? validated : 'n/a'
      });
    }
  }
  return found;
}
