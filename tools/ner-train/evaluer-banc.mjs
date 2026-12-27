// Évaluateur A/B du modèle BIO ONNX (Piste 3) sur le vrai banc de Clarence.
//
//     node tools/ner-train/evaluer-banc.mjs ./modele-ner-onnx
//
// Charge les poids ONNX exportés localement via @xenova/transformers,
// reconstruit les spans (compatible WordPiece « ## » ET SentencePiece « ▁ »),
// et exécute les 9 documents de `tests/bench/verite-terrain.mjs` (y compris
// reconstruction PDF et CSV) avec mesure du temps total.
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { env, pipeline } from '@xenova/transformers';

import { detectRegex } from '../../src/engine/regex-detect.js';
import { detectPhonesIntl } from '../../src/engine/phone-intl.js';
import { chunkText, snapToWordBoundaries, bridgeNameParts } from '../../src/engine/ner.js';
import { desaccentuer, adoucirCasse } from '../../src/engine/gliner.js';
import { mergeEntities } from '../../src/engine/merge.js';
import { selectActive, filterByRules, forcedMasks } from '../../src/engine/selection.js';
import { maskText } from '../../src/engine/masking.js';
import { estVocabulaireCourant } from '../../src/engine/vocabulaire.js';
import { filtrerParPrecision } from '../../src/engine/precision.js';
import { anonymizeUnits } from '../../src/files/anonymize-units.js';
import { CORPUS } from '../../tests/bench/verite-terrain.mjs';

const ici = dirname(fileURLToPath(import.meta.url));
const dossierBench = resolve(ici, '../../tests/bench');
const cible = process.argv[2];
const SEUIL = Number(process.argv[3]) || 0.60;
if (!cible) {
  console.error('Usage : node tools/ner-train/evaluer-banc.mjs <chemin-modele-ner-onnx>');
  process.exit(1);
}

const cheminAbs = resolve(cible);
if (!existsSync(join(cheminAbs, 'onnx', 'model_quantized.onnx'))) {
  console.error(`Modèle introuvable : ${join(cheminAbs, 'onnx', 'model_quantized.onnx')}`);
  process.exit(1);
}

// Transformers.js charge depuis `env.localModelPath + '/' + modelId`.
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = dirname(cheminAbs);
const modelId = cheminAbs.slice(dirname(cheminAbs).length + 1);

console.error(`[chargement du modèle BIO local : ${cheminAbs}…]`);
const tLoad = performance.now();
const clf = await pipeline('token-classification', modelId, { quantized: true });
console.error(`[prêt en ${Math.round(performance.now() - tLoad)} ms]`);

// Mots-outils / déterminants / conjonctions des 4 langues : ne peuvent jamais
// constituer à eux seuls une entité (garde-fou anti-propagation catastrophique).
const MOTS_OUTILS = new Set([
  'the', 'a', 'an', 'or', 'and', 'of', 'in', 'on', 'at', 'to', 'for', 'by', 'with', 'from', 'as', 'is', 'are', 'was', 'were', 'be', 'it', 'this', 'that', 'these', 'those', 'still', 'however',
  'le', 'la', 'les', 'un', 'une', 'des', 'du', 'de', 'et', 'ou', 'en', 'au', 'aux', 'dans', 'par', 'pour', 'sur', 'avec', 'sans', 'ce', 'cette', 'ces', 'il', 'elle', 'on',
  'el', 'los', 'las', 'un', 'una', 'y', 'o', 'pero', 'con', 'sin', 'por', 'para',
  'der', 'die', 'das', 'ein', 'eine', 'und', 'oder', 'mit', 'von', 'zu', 'im', 'am',
]);

// Reconstruit et localise directement dans `text` jeton par jeton (insensible
// aux espaces autour des traits d'union « 1988-03-14 », « Camille-Claudel »,
// « Al-Mansour » que WordPiece découpe en tokens séparés sans « ## »).
function extraireEntitesBio(text, raw, seuil = SEUIL) {
  const utiliseSentencePiece = raw.some(t => String(t.word || '').includes('\u2581'));
  let cursor = 0;
  const tokensLoc = [];

  for (const tok of raw) {
    const w = String(tok.word || '');
    const piece = utiliseSentencePiece
      ? w.replace(/^\u2581/, '')
      : (w.startsWith('##') ? w.slice(2) : w);
    if (!piece || piece === '[UNK]') continue;
    const idx = text.indexOf(piece, cursor);
    if (idx === -1) continue;
    tokensLoc.push({
      entity: tok.entity,
      score: tok.score,
      start: idx,
      end: idx + piece.length,
      colle: utiliseSentencePiece ? !w.startsWith('\u2581') : w.startsWith('##'),
    });
    cursor = idx + piece.length;
  }

  const groups = [];
  let cur = null;
  for (const t of tokensLoc) {
    if (!t.entity || t.entity === 'O') {
      if (cur) { groups.push(cur); cur = null; }
      continue;
    }
    const type = t.entity.replace(/^[BI]-/, '');
    // Deux tokens appartiennent à la même entité si le type continue (I-TYPE,
    // sous-mot collé, ou trait d'union interne sans saut de ligne entre eux).
    const memeLigne = cur && !text.slice(cur.end, t.start).includes('\n') && (t.start - cur.end) <= 2;
    const debut = (t.entity.startsWith('B-') && !t.colle) || !cur || cur.type !== type || !memeLigne;
    if (debut) {
      if (cur) groups.push(cur);
      cur = { type, start: t.start, end: t.end, minScore: t.score };
    } else {
      cur.end = t.end;
      cur.minScore = Math.min(cur.minScore, t.score);
    }
  }
  if (cur) groups.push(cur);

  return groups
    .filter(g => g.minScore >= seuil && (g.end - g.start) >= 2)
    .map(g => ({
      type: g.type,
      value: text.slice(g.start, g.end),
      start: g.start,
      end: g.end,
      source: 'ner',
      score: g.minScore,
      validated: 'n/a',
    }));
}

async function detectBio(text) {
  const chunks = chunkText(text, 380, 60);
  const all = [];
  for (const { offset, text: chunk } of chunks) {
    const variantes = [chunk];
    const nu = desaccentuer(chunk);
    const casse = adoucirCasse(chunk);
    if (nu !== chunk) variantes.push(nu);
    if (casse !== chunk) variantes.push(casse);
    for (const v of variantes) {
      const raw = await clf(v, { ignore_labels: [] });
      for (const e of extraireEntitesBio(v, raw)) {
        all.push({
          ...e,
          value: chunk.slice(e.start, e.end),
          start: e.start + offset,
          end: e.end + offset,
        });
      }
    }
  }
  snapToWordBoundaries(text, all);
  bridgeNameParts(text, all);
  const texteCase = /\p{Lu}/u.test(text);
  const seen = new Set();
  return all
    .filter(e => {
      const valNorm = e.value.trim().toLowerCase();
      if (MOTS_OUTILS.has(valNorm)) return false;
      if ((e.type === 'ORG' || e.type === 'LOC') && estVocabulaireCourant(e.value)) return false;
      if ((e.type === 'PER' || e.type === 'ORG' || e.type === 'LOC') && texteCase && !/\p{Lu}/u.test(e.value)) return false;
      const k = `${e.start}:${e.end}:${e.type}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => a.start - b.start);
}

const TYPES_STRUCTURES = new Set([
  'EMAIL', 'TELEPHONE', 'IBAN', 'CARTE_BANCAIRE', 'NIR', 'SIRET_SIREN',
  'ID_NATIONAL', 'REFERENCE', 'CODE_POSTAL_VILLE', 'BIC', 'IP', 'MAC', 'PSEUDO',
]);
const PARTICULES = new Set([
  'de', 'du', 'des', 'la', 'le', 'van', 'von', 'da', 'di', 'bin', 'al',
  'monsieur', 'madame', 'mademoiselle', 'docteur', 'mr', 'mrs', 'miss', 'dr',
]);
const normalise = s => s.toLowerCase().replace(/\s+/g, '');
const presente = (sortie, valeur) => normalise(sortie).includes(normalise(valeur));
const fuitePartielle = (sortie, entree) => {
  if (entree.type !== 'PER') return [];
  const parts = entree.valeur.split(/[\s'’]+/).filter(m => m.length >= 4 && !PARTICULES.has(m.toLowerCase()));
  return parts.length < 2 ? [] : parts.filter(p => presente(sortie, p));
};

async function texteDuPdf(buffer) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { ressourcesPdfjs } = await import('../../src/files/pdf-adapter.js');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), ...ressourcesPdfjs() }).promise;
  let out = '';
  for (let i = 1; i <= doc.numPages; i++) {
    const tc = await (await doc.getPage(i)).getTextContent();
    out += tc.items.map(it => it.str).join(' ') + '\n';
  }
  return out;
}

async function anonymiser(fichier) {
  const chemin = fichier.startsWith('.') ? join(dossierBench, fichier) : join(dossierBench, 'corpus', fichier);
  const ext = extname(fichier).toLowerCase();
  const detecter = (t) => detectBio(t);
  const arbitre = async (ents, txt) => filtrerParPrecision(ents, txt);

  if (ext === '.pdf') {
    const { reconstructPdf } = await import('../../src/files/pdf-reconstruct.js');
    const { PDFDocument, StandardFonts } = await import('pdf-lib');
    const { buffer } = await reconstructPdf(new Uint8Array(readFileSync(chemin)).buffer, {
      nerPipeline: clf, nerDetect: detecter, arbitre, deps: { PDFDocument, StandardFonts },
    });
    return await texteDuPdf(buffer);
  }
  if (ext === '.csv') {
    const adapter = await import('../../src/files/csv-adapter.js');
    const { results } = await anonymizeUnits(adapter.extractTextUnits(readFileSync(chemin, 'utf8')).units, {
      nerPipeline: clf, nerDetect: detecter, arbitre,
    });
    return results.map(r => r.maskedText).join('\n');
  }
  const texte = readFileSync(chemin, 'utf8');
  const rx = [...detectRegex(texte), ...detectPhonesIntl(texte)];
  const ner = filtrerParPrecision(await detectBio(texte), texte);
  return maskText(texte, filterByRules(selectActive(mergeEntities(rx, ner), forcedMasks(texte, []), new Set()), {})).masked;
}

const t0 = performance.now();
const global = { struct: [0, 0], ctx: [0, 0], garde: [0, 0] };
const borne = { struct: [0, 0], ctx: [0, 0], garde: [0, 0] };

for (const doc of CORPUS) {
  const sortie = await anonymiser(doc.fichier);
  const partielles = new Map();
  for (const v of doc.aMasquer) {
    if (presente(sortie, v.valeur)) continue;
    const restes = fuitePartielle(sortie, v);
    if (restes.length) partielles.set(v, restes);
  }
  const fuites = doc.aMasquer.filter(v => presente(sortie, v.valeur) || partielles.has(v));
  const struct = doc.aMasquer.filter(v => TYPES_STRUCTURES.has(v.type));
  const ctx = doc.aMasquer.filter(v => !TYPES_STRUCTURES.has(v.type));
  const fuitesStruct = fuites.filter(v => TYPES_STRUCTURES.has(v.type));
  const fuitesCtx = fuites.filter(v => !TYPES_STRUCTURES.has(v.type));
  const perdus = doc.aGarder.filter(t => !presente(sortie, t));
  const c = doc.borneBasse ? borne : global;
  c.struct[0] += struct.length - fuitesStruct.length; c.struct[1] += struct.length;
  c.ctx[0] += ctx.length - fuitesCtx.length; c.ctx[1] += ctx.length;
  c.garde[0] += doc.aGarder.length - perdus.length; c.garde[1] += doc.aGarder.length;
  console.log(`── ${doc.fichier} : ctx=${ctx.length - fuitesCtx.length}/${ctx.length} | gardé=${doc.aGarder.length - perdus.length}/${doc.aGarder.length}`);
  for (const v of fuitesCtx) console.log(`   ~ raté : ${v.type} « ${v.valeur} »`);
  for (const t of perdus) console.log(`   ~ sur-masqué : « ${t} »`);
}

const pct = ([a, b]) => `${Math.round((a / b) * 100)}% (${a}/${b})`;
console.log('\n' + '═'.repeat(62));
console.log(`  STRUCTURÉ  : ${pct(global.struct)}`);
console.log(`  CONTEXTUEL : ${pct(global.ctx)}   (réf. GLiNER fp16 : 95% 42/44)`);
console.log(`  PRÉSERVÉ   : ${pct(global.garde)}   (réf. GLiNER fp16 : 89% 51/57)`);
console.log(`  BORNE BASSE: ctx ${pct(borne.ctx)} | préservé ${pct(borne.garde)}`);
console.log(`  DURÉE BANC : ${((performance.now() - t0) / 1000).toFixed(1)} s`);
console.log('═'.repeat(62));
