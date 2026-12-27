import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  genererExempleBio,
  verifierExempleBio,
  LABELS_BIO,
  REGIMES,
  LANGUES_CIBLES,
} from '../../tools/ner-train/generer-bio.mjs';

test('chaque régime et chaque langue produit des séquences BIO strictement valides', () => {
  for (const lang of LANGUES_CIBLES) {
    for (const regime of REGIMES) {
      for (let i = 0; i < 15; i++) {
        const ex = genererExempleBio({ lang, regime });
        assert.equal(verifierExempleBio(ex), true);
        if (regime === 'negatif_pur') {
          assert.ok(ex.tags.every(t => t === 'O'), 'negatif_pur ne doit contenir aucune entité');
        }
      }
    }
  }
});

test('couverture des 8 classes PII et variété élevée sur un tirage de 600 exemples', () => {
  const vus = new Set();
  const personnes = new Set();
  const santes = new Set();
  const bruits = new Set();

  for (let i = 0; i < 600; i++) {
    const ex = genererExempleBio();
    bruits.add(ex.bruit);
    for (let j = 0; j < ex.tags.length; j++) {
      const t = ex.tags[j];
      vus.add(t);
      if (t === 'B-PER' || t === 'B-SANTE') {
        const type = t.slice(2);
        let k = j + 1;
        while (k < ex.tags.length && ex.tags[k] === `I-${type}`) k++;
        const span = ex.tokens.slice(j, k).join(' ').toLowerCase();
        if (type === 'PER') personnes.add(span);
        if (type === 'SANTE') santes.add(span);
      }
    }
  }

  for (const label of LABELS_BIO.filter(l => l.startsWith('B-'))) {
    assert.ok(vus.has(label), `Classe manquante dans l'échantillon : ${label}`);
  }
  assert.ok(personnes.size > 150, `Variété PER insuffisante : ${personnes.size}`);
  assert.ok(santes.size > 35, `Variété SANTE insuffisante : ${santes.size}`);
  for (const b of ['normal', 'lower', 'upper', 'no_accent']) {
    assert.ok(bruits.has(b), `Perturbation manquante : ${b}`);
  }
});

test('verifierExempleBio rejette une transition I-* orpheline', () => {
  assert.throws(
    () => verifierExempleBio({ tokens: ['Jean', 'Dupont'], tags: ['O', 'I-PER'] }),
    /Transition BIO illégale/
  );
});
