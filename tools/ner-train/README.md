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
