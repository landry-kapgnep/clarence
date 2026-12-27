# Clarence — Architecture complète, historique et décisions techniques

> Document de synthèse de bout en bout (de la conception initiale à la v0.1.4 / Piste 3).
> Chaque chiffre et chaque choix ci-dessous est issu des mesures et du code du dépôt.

---

## 1. Le problème et la contrainte fondatrice

**Problème :** Les utilisateurs collent des contrats, CV, dossiers RH, relevés bancaires et extraits médicaux dans ChatGPT, Claude ou Gemini. Une fois envoyée, la donnée quitte leur contrôle.

**Contrainte non négociable (`docs/notes-techniques.md`) :**
- **Aucune donnée utilisateur ne quitte jamais le navigateur** — zéro backend, zéro télémétrie, zéro log serveur.
- **Preuve vérifiable par l'utilisateur et par Google :**
  1. `manifest.json` (Manifest V3) déclare des `host_permissions` strictement limitées aux **5 domaines Hugging Face** (téléchargement unique des poids `.onnx` en cache local). Chrome bloque toute requête vers un autre domaine.
  2. La CSP interdit tout code distant (`script-src 'self' 'wasm-unsafe-eval'; object-src 'self'`). Tous les bundles JS (`esbuild`) et binaires `.wasm` sont embarqués dans `extension/vendor/`.
  3. Un `grep fetch(` dans `src/` ne renvoie que le téléchargement du modèle. Une fois le modèle en cache, l'onglet Network des DevTools reste à **0 requête** pendant l'anonymisation.

---

## 2. Architecture générale (Extension Chrome MV3)

```
extension/
├── manifest.json          # MV3, default_locale: "en", locales Store: en, fr, de, es, it, nl, pt
├── background.js          # Service worker minimal : badge "ON" + ouverture panneau/onglet
├── content/content.js     # Shadow DOM fermé sur chatgpt/claude/gemini + injection fichier (DataTransfer)
└── popup/                 # UI HTML/CSS/JS sans framework + 2 Web Workers isolés
      ├── popup.js         # UI + état en mémoire + chrome.storage.session (table mapping éphémère)
      ├── ner-worker.js    # Détection PII : GLiNER (ORT 1.19 WebGPU/WASM) + repli BERT (ORT 1.14)
      └── compression-worker.js  # LLMLingua-2 int8 ONNX (Transformers.js / ORT 1.14 WASM)
```

### Décisions d'architecture clés
1. **Pourquoi 2 Web Workers séparés (`ner-worker.js` et `compression-worker.js`) :**
   - `gliner@0.0.19` embarque **ONNX Runtime 1.19** (nécessaire pour JSEP / WebGPU), tandis que `@xenova/transformers@2.17.2` embarque **ORT 1.14**.
   - Les deux versions dans le même graphe de modules font échouer silencieusement l'initialisation du second. Les isoler dans deux workers distincts résout le conflit.
2. **Pourquoi `default_popup` a été retiré (`background.js`) :**
   - La popup native Chrome est plafonnée à `600px` de hauteur. Utiliser un panneau `iframe` injecté (via Shadow DOM fermé) sur les sites d'IA, et un onglet `?panel=1` en repli ailleurs, garantit une interface unique.
3. **Pourquoi la table de correspondance vit en `chrome.storage.session` :**
   - Jamais sur disque (`storage.local`) ni synchronisée (`storage.sync`) pour le mapping sensible ; elle survit à la fermeture du panneau pendant la session et est effacée à la fermeture du navigateur.

---

## 3. Pipeline de détection (3 couches)

### Couche 1 — Déterministe (`src/engine/regex-detect.js`, `validators.js`, `phone-intl.js`)
**Objectif : 100 % de rappel sur les identifiants structurés (zéro compromis).**

- **Validation mathématique (`validators.js`) :**
  - **Luhn** : cartes bancaires (13–19 chiffres) et SIREN/SIRET (9/14 chiffres).
  - **Mod-97** : IBAN (32 pays européens/SEPA).
  - **Clé NIR** : numéro de sécurité sociale français (`97 - (base % 97)`, Corse `2A`/`2B` gérée).
  - **Clé mod-23** : DNI/NIE espagnols (`TRWAGMYFPDXBNJZSQVHLCKE`).
- **`maskIfStructureMatches` (IBAN, NIR) :** si la structure est très distinctive, on masque même si la clé échoue (ex. faute de frappe ou numéro de test) pour éviter qu'un détecteur faible ne découpe le numéro et en laisse fuir une partie. À l'inverse, carte/SIRET/DNI exigent la clé stricte pour éviter les faux positifs sur des codes produits.
- **Piège `libphonenumber-js` (`phone-intl.js`) :** utilisé **sans `defaultCountry`**. Avec `defaultCountry: 'FR'`, le SIREN `483 921 657` était pris pour un téléphone français.
- **Motifs contextuels multilingues (FR/EN/ES/DE) :** SSN US, Steuer-ID DE, Seguridad Social ES, INE/BEA étudiants, références alphanumériques (`EMP-0012` via verbe de liaison `is/est/lautet` sans avaler le mot de liaison grâce au lookahead).
- **Sondes de formulaires (`regex-detect.js`, Piste 2) :** paires `Libellé : Valeur` ou alignement tabulaire par 2+ espaces pour `PER`, `DATE_NAISSANCE`, `NATIONALITE`, `POSTE`, `SANTE` (+4 pts de rappel contextuel à **0 faux positif**).

### Couche 2 — Contextuelle zero-shot (`src/engine/gliner.js`)
**Pourquoi GLiNER (`onnx-community/gliner_small-v2`) plutôt que BERT seul :**
- Un NER BERT figé (`PER/ORG/LOC/MISC`) échoue sur les **valeurs isolées sans phrase** (cellules CSV, en-têtes de CV). GLiNER est zero-shot : il qualifie `Kowalski` seul (`0.93`) ou `1988-03-14` seul (`0.59`).
- Le modèle BERT (`Xenova/bert-base-multilingual-cased-ner-hrl`, 178 Mo) est conservé en **repli silencieux** si GLiNER échoue à charger.

**Découvertes contre-intuitives mesurées :**
1. **Groupes de labels disjoints (`GROUPES`) :** passer 10 labels en une passe fait chuter les scores (`Semantikmatch`: `0.85 → 0.45`, `Rose Fontaine`: `0.61 → 0.25`) par compétition entre labels. Il faut 3 petits groupes disjoints.
2. **Types peu fiables décochés par défaut (`TYPES_PEU_FIABLES`) :** `POSTE`, `NATIONALITE`, `ETABLISSEMENT`, `SANTE` sortent entre `0.02` et `0.31` dans `gliner_small-v2` et confondent poste/santé en français. Les laisser actifs donnerait une fausse confiance RGPD.
3. **Passes de casse et d'accents (`P10`, `P12`) :** GLiNER rate les noms TOUT-MAJUSCULES accentués (`ÉLÉONORE VASSEUR`). Solution : seconde passe sur copie désaccentuée (`desaccentuer`) et à casse adoucie (`adoucirCasse`), déclenchée **uniquement** si le chunk contient des accents/capitales de suite.
4. **Fenêtrage court `320` c. (`P18`, `GLINER_CHUNK_SIZE = 320`, `overlap = 60`) :**
   - Dans `P17/P18`, la longueur du texte dilue le signal (`Semantikmatch`: `0.531` à 48 c. vs `0.453` à 340 c.).
   - Passer de `1000` à `320` c. fait monter le rappel contextuel seul de **86 % → 91 %** (et **95 %** avec les sondes formulaires), tout en **accélérant le traitement de 37 à 42 %** grâce à l'attention quadratique et au batching sur des tenseurs plus courts.

### Couche 3 — Post-traitement, fusion et filtrage (`merge.js`, `selection.js`, `vocabulaire.js`, `precision.js`)
1. **Fusion (`merge.js`) :** priorité aux types structurés (NIR > ID_NATIONAL > IBAN > SIRET > CARTE > ...), puis au span le plus long.
2. **Protection anti-re-masquage (`estPlaceholder`) :** reconnaît `[PERSONNE_1]` et `[PERSON_1]` pour éviter les `[[PERSONNE_1]]` si un utilisateur repasse un texte déjà anonymisé.
3. **Pourquoi le score ne sépare pas le vrai du faux (`P14`) :** sur un CV réel, moyenne des vrais `0.738`, moyenne des faux `0.648`, et le plus haut score (`0.83`) était un faux positif (`SafePrompt`). Le balayage `0.46 → 0.55` à `320` c. confirme qu'aucun seuil ne sépare `GitHub`/`Faker` sans perdre d'abord de vraies entités (`Camille-Claudel`).
4. **Lexique + suffixes (`vocabulaire.js`) :** lexique de 37k mots entièrement minuscules extraits du vocabulaire mBERT (où les noms propres portent une majuscule). Appliqué **uniquement** à `ORG`/`LOC` (jamais `PER`, car « Blanc », « Petit », « Roux » sont des patronymes). 5 suffixes (`-elle`, `-ance`, `-ence`, `-ique`, `-aire`) ont été retirés après mesure car ils faisaient fuir « Sarcelles », « France », « Provence ».
5. **Filtre de précision appris (`precision.js`, `poids-precision.js`) :** régression logistique entraînée sur corpus synthétique (`tools/filtre/entrainer.mjs`) avec **5 garde-fous** (ne touche ni le déterministe, ni `PER`, exige ≥ 2 mots, pas la forme d'un nom propre). Retire **36/56** faux positifs sans perte de rappel sur son jeu d'évaluation.

---

## 4. Optimisation des performances : de 5m45s à 1m02s (75 pages)

Mesures réelles dans Chrome sur un mémoire de 75 pages (`docs/verification-chrome.md §A0`) :
1. **`int8` + WASM (baseline) :** `5 min 45`
2. **`int8` + WebGPU :** `5 min 36` — quasi aucun gain car ORT WebGPU supporte mal `int8` et retombe sur CPU.
3. **`fp16` + WebGPU (JSEP `ort-wasm-simd-threaded.jsep.wasm`) :** `2 min 01` (**×2,8**). Surcoût de poids (`292 Mo` vs `175 Mo`) payé une seule fois au téléchargement.
4. **Pré-filtre `pertinent` (`/\d/.test(t)` sur `date of birth`) :** élimine 65 % des unités (54 % du texte) sur ce groupe.
5. **Batching par vagues (`src/engine/batch.js` + `anonymize-units.js`) :**
   - **Limite structurelle d'ORT :** WebGPU pose un marqueur global et n'exécute qu'**une inférence à la fois** (un pool de workers ne parallélise pas).
   - Solution : `anonymizeUnits` lance des vagues de 24 unités, `batch.js` sérialise la file et regroupe les appels concurrents par **lots de 8** triés par longueur voisine (pour minimiser le padding) → **`1 min 02`** (**×5,6**).

---

## 5. Anonymisation de fichiers, pseudonymes et i18n

- **Cohérence globale (`src/files/anonymize-units.js`) :**
  - Détection contextuelle **unité par unité** (sur un CV combiné, GLiNER rate les noms), mais **masquage sur le document combiné** séparé par `UNIT_SEP` (`\n\uE000\uE004\uE000\n`, zone privée Unicode) pour garantir qu'une même entité ait le même `[PERSONNE_1]` de la page 1 à la page 75, avec propagation inter-unités.
  - **Cache `entitesConnues` :** quand l'utilisateur retire un faux positif depuis la table de correspondance, le fichier est régénéré en **~1 s** sans relancer les 45 s d'inférence.
- **Adaptateurs fichiers (`src/files/`) :**
  - **CSV / XLSX :** en-têtes marqués `structurel` (épargnés du NER), métadonnées OOXML nettoyées (`docProps`, commentaires).
  - **DOCX :** `distributeEntitiesOverRuns` (`text-units.js`) redistribue les entités à cheval sur plusieurs `<w:r>` sans casser le style Word.
  - **PDF :** 2 modes — extraction Markdown (`pdf-adapter.js`, calibration dynamique de l'interligne pour les mémoires en interligne 1,5, détection de colonnes) et **reconstruction PDF** (`pdf-reconstruct.js`, pages neuves sans texte caché dessous + images conservées + `tailleQuiTient` pour éviter les débordements de placeholders).
  - **Images (JPG/PNG) :** ré-encodage Canvas pour purger les métadonnées EXIF/GPS (`image-adapter.js`).
- **Pseudonymes (`pseudonyms.js`) :** génération déterministe locale (`fr`/`en`), sensible au genre/composants, avec anti-collision sur le texte source.
- **i18n (`i18n.js`, `masking.js`) :** UI et placeholders localisés (`[PERSONNE_1]` en FR, `[PERSON_1]` en EN), `default_locale: "en"`, fiches Store en 7 langues.

---

## 6. Compression de prompt (LLMLingua-2)

- **Pourquoi un modèle extractif :** la réduction heuristique (Markdown, suppression d'en-têtes) ne gagnait que ~1 %. Un modèle extractif supprime des mots sans jamais halluciner.
- **Trois problèmes résolus (`src/engine/compression.js`, `docs/spike-llmlingua2.md`) :**
  1. **Décision au niveau MOT (et non token) :** évite de transformer `[PERSONNE_1]` en `[ PERSONNE _ 1 ]`.
  2. **Inversion de sens (négations) :** « n'est pas allergique » devenait « allergique ». Parade : classe fermée `OPERATEURS_LOGIQUES` en 4 langues (FR/EN/ES/DE) forcée intouchable (coût +13 % de tokens).
  3. **Conversion maison sous licence Apache-2.0 (`clarenceorg/llmlingua-2-onnx`) :** export ONNX + quantification **int8 par canal** (`per_channel=True`, car `per_tensor` dégradait 2,4× plus et `reduce_range=True` dégradait). Réduction **710 Mo → 179 Mo**, parité fp32 `0.00000` vs PyTorch, compression **×1,6 à ×2,9** avec 100 % des placeholders intacts.

---

## 7. Qualité, tests et R&D future (Piste 3)

- **4 niveaux de vérification :**
  1. `npm test` : **525 tests unitaires** (`node:test`, CI GitHub Actions verte).
  2. `npm run bench` : **9 documents synthétiques + document piégé adversarial** (borne basse). État actuel : **100 % structuré (20/20)**, **95 % contextuel (42/44)**, **89 % préservé (51/57)**.
  3. `npm run regression` : stabilité sur de vrais documents via empreintes SHA-256 (jamais de PII réelles committées).
  4. `npm run injection` : rappel sur prose réelle avec PII synthétiques injectées en 4 langues.
- **Chantier R&D ouvert — Piste 3 (`tools/ner-train/`) :**
  - Remplacer `gliner_small-v2` (292 Mo, 3 passes, aveugle sur `SANTE`/`POSTE`) par un encodeur BIO fine-tuné sur corpus synthétique multilingue (1 seule passe, ~140 Mo int8).
  - Modèle choisi : `distilbert/distilbert-base-multilingual-cased` (135 M params → ~135 Mo en `int8`, 6 couches donc 2× plus rapide qu'un `base` 12 couches, nativement supporté par `@xenova/transformers@2.17.2` et ORT 1.14), avec `microsoft/mdeberta-v3-base` (278 M params) en alternative plus lourde.
