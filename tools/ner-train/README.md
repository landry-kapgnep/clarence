# Piste 3 — Classifieur BIO multilingue unifié (prose + non-prose)

Objectif : remplacer `gliner_small-v2` (292 Mo en `fp16`, 3 passes par unité, aveugle sur `SANTE`/`POSTE`/`NATIONALITE`/`ETABLISSEMENT` en prose) par **un seul** encodeur `TokenClassification` BIO (~135–140 Mo en ONNX `int8`, 1 seule passe), entraîné simultanément sur la prose et le non-prose.

## 1. Générer le corpus synthétique (local)

```bash
node tools/ner-train/generer-bio.mjs 60000 > corpus-bio.jsonl
```

Le générateur est **compositionnel** (anti-*template overfitting*) et couvre :
- **5 régimes :** `prose` (35 %), `cv` à puces (25 %), `formulaire` tabulaire (20 %), `cellule` isolée CSV/XLSX (10 %), `negatif_pur` sans PII (10 %).
- **4 langues :** `fr`, `en`, `es`, `de`.
- **8 classes PII :** `PER`, `ORG`, `LOC`, `DATE_NAISSANCE`, `POSTE`, `NATIONALITE`, `ETABLISSEMENT`, `SANTE` + négatifs durs (`Docker`, `GitHub`, `Faker`, `PostgreSQL`, intitulés de rubrique, plages de dates).
- **4 profils de bruit :** casse normale, tout-minuscules, tout-majuscules, désaccentué.

## 2. Entraîner sur GPU (Colab / Kaggle T4, ~20–30 min)

```bash
pip install transformers datasets accelerate sentencepiece protobuf onnx onnxruntime
python tools/ner-train/entrainer.py --corpus corpus-bio.jsonl --model distilbert/distilbert-base-multilingual-cased --out ./modele-ner
```

*(Alternative plus lourde 278M params : `--model microsoft/mdeberta-v3-base`.)*

## 3. Exporter en ONNX `int8` par canal et vérifier la parité PyTorch

```bash
python tools/ner-train/exporter-onnx.py --model ./modele-ner --out ./modele-ner-onnx
```

## 4. Duel A/B direct contre `gliner_small-v2` sur le banc de Clarence

```bash
node tools/ner-train/evaluer-banc.mjs ./modele-ner-onnx
```

Gère nativement les sous-tokens SentencePiece (`▁`) et WordPiece (`##`), et affiche directement l'écart face à la référence `gliner_small-v2` (`100 % / 95 % / 89 %`).

---

## 5. Résultats mesurés (R&D, `distilbert-base-multilingual-cased` `int8` ONNX)

| Version | Poids | Durée banc (9 docs) | Structuré | Contextuel | Préservé | Mémoire réel 21 p. |
|---|---|---|---|---|---|---|
| `gliner_small-v2` (`fp16`, réf.) | `292 Mo` | `41,0 s` | `100 % (20/20)` | `95 % (42/44)` | `89 % (51/57)` | ~28 s · `76` masques |
| **BIO v1** (60k synth., 3 ép.) | `135,4 Mo` | `1,7 s` | `95 % (19/20)` | `100 % (44/44)` | `93 % (53/57)` | `2,21 s` · `204` masques *(sur-masquage)* |
| **BIO v2** (+20k Wiki `O`, embeddings gelés, seuil `0,45` + `P10/P12`) | **`135,4 Mo`** | **`2,9 s` (×14)** | **`100 % (20/20)`** | **`95 % (42/44)`** | **`95 % (54/57)`** | **`2,16 s` · `46` masques** *(8/8 injection)* |

**Ce que l'itération v1 → v2 a démontré :**
- **Oubli catastrophique corrigé :** sur la prose inédite de 21 pages (`memoire-en.pdf`), l'entraînement pur synthétique (v1) sur-masquait 204 valeurs (`the`, `Translation`, `field`). Le streaming de 20 000 phrases `wikimedia/wikipedia` garanties `'O'` + le gel des embeddings WordPiece (v2) ramènent les masques à `46` (plus propre que GLiNER à `76`) tout en gardant **8/8 (100 %)** au test d'injection multilingue + médical (`SANTE`).
- **Limite restante avant remplacement en prod :** sur un CV anglais inédit à en-têtes sans verbe, BIO v2 rate encore certains noms d'entreprises/écoles en début de ligne que `gliner_small-v2` détecte ; GLiNER reste donc le moteur par défaut en production en attendant une v3 enrichie sur ces en-têtes.
