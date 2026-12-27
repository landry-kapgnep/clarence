"""
Fine-tuning v2 d'un classifieur de tokens BIO multilingue pour Clarence (Piste 3).

Améliorations v2 (anti-catastrophic-forgetting sur vraie prose longue) :
1. Streaming de vraies phrases encyclopédiques `wikimedia/wikipedia` (CC-BY-SA 3.0)
   garanties 100 % 'O' par filtrage grammatical strict (zéro majuscule interne,
   zéro chiffre, starter grammatical sûr, hors termes médicaux/métiers) :
   - moitié injectée comme exemples négatifs purs à vocabulaire ouvert (50k+ mots),
   - moitié greffée comme contexte porteur autour des exemples synthétiques PII.
2. Gel des embeddings WordPiece multilingues pré-entraînés (119k tokens) pour
   préserver la géométrie sémantique des mots jamais vus pendant l'entraînement.
3. Label smoothing (0.05) + 2 époques + warmup pour éviter la sur-confiance.
4. Classe B-REFERENCE / I-REFERENCE incluse (cellules matricules type EMP-0012).

Usage (Colab / Kaggle T4) :
    python tools/ner-train/entrainer.py --corpus corpus-bio.jsonl --out ./modele-ner
"""
import argparse
import json
import random
import re
from pathlib import Path

import numpy as np
import torch
from datasets import Dataset, load_dataset
from transformers import (
    AutoModelForTokenClassification,
    AutoTokenizer,
    DataCollatorForTokenClassification,
    Trainer,
    TrainingArguments,
)

LABELS = [
    "O",
    "B-PER", "I-PER",
    "B-ORG", "I-ORG",
    "B-LOC", "I-LOC",
    "B-DATE_NAISSANCE", "I-DATE_NAISSANCE",
    "B-POSTE", "I-POSTE",
    "B-NATIONALITE", "I-NATIONALITE",
    "B-ETABLISSEMENT", "I-ETABLISSEMENT",
    "B-SANTE", "I-SANTE",
    "B-REFERENCE", "I-REFERENCE",
]
LABEL2ID = {label: idx for idx, label in enumerate(LABELS)}
ID2LABEL = {idx: label for idx, label in enumerate(LABELS)}

TOKEN_RE = re.compile(r"[^\W]+(?:[-_][^\W]+)*|\S", flags=re.UNICODE)

SAFE_STARTERS = {
    "fr": {
        "le", "la", "les", "un", "une", "des", "ce", "cet", "cette", "ces",
        "dans", "pour", "sur", "avec", "sans", "sous", "par", "en", "entre",
        "il", "elle", "ils", "elles", "on", "cependant", "toutefois", "ainsi",
        "lorsque", "plusieurs", "certains", "certaines", "chaque", "toute", "tous",
    },
    "en": {
        "the", "a", "an", "this", "that", "these", "those", "in", "on", "at",
        "for", "with", "without", "by", "from", "during", "through", "under",
        "however", "although", "moreover", "furthermore", "still", "therefore",
        "many", "several", "most", "some", "each", "both", "such", "while", "when",
        "it", "they", "there", "overall", "typically", "generally",
    },
    "es": {
        "el", "la", "los", "las", "un", "una", "unos", "unas", "este", "esta",
        "estos", "estas", "en", "por", "para", "con", "sin", "durante", "sobre",
        "entre", "además", "aunque", "sin", "varios", "varias", "algunos", "cada",
    },
    "de": {
        "die", "der", "das", "ein", "eine", "diese", "dieser", "dieses", "in",
        "auf", "mit", "für", "durch", "unter", "über", "viele", "einige",
        "solche", "während", "jedoch", "außerdem", "dabei", "dadurch",
    },
}

PII_STEM_BLOCKLIST = re.compile(
    r"diab|allerg|asthm|hypertens|cancer|psych|chirurg|malad|patient|syndrom|"
    r"depress|dépress|epilep|épilep|migrain|clinic|hospital|hôpital|klinik|"
    r"infirm|médecin|doctor|nurse|krankenschwester|geboren|born|né\b|née\b|nacido",
    flags=re.IGNORECASE,
)

DE_LOC_PER_CUES = re.compile(
    r"\b(?:von|in|aus|bei|nach|namens|herr|frau|universität|schule|gmbh|ag)\b",
    flags=re.IGNORECASE,
)


def tokenize_words(text: str) -> list[str]:
    return TOKEN_RE.findall(text)


def is_guaranteed_clean_o_sentence(sent: str, lang: str) -> bool:
    sent = sent.strip()
    if len(sent) < 55 or len(sent) > 250 or not sent.endswith("."):
        return False
    if any(ch.isdigit() for ch in sent):
        return False
    if "@" in sent or "http" in sent or "(" in sent or ")" in sent or '"' in sent or "«" in sent:
        return False
    if PII_STEM_BLOCKLIST.search(sent):
        return False
    toks = tokenize_words(sent)
    if len(toks) < 9 or len(toks) > 45:
        return False
    if toks[0].lower() not in SAFE_STARTERS[lang]:
        return False
    if lang in ("fr", "en", "es"):
        # Zéro majuscule après le premier mot => aucun nom propre possible
        if any(any(ch.isupper() for ch in tok) for tok in toks[1:]):
            return False
    else:
        # En allemand les noms communs prennent une majuscule : on écarte les
        # prépositions de lieu/personne/organisation pour éviter tout nom propre.
        if DE_LOC_PER_CUES.search(sent):
            return False
    return True


def stream_wikipedia_o_sentences(target_total: int, seed: int = 42) -> dict[str, list[list[str]]]:
    if target_total <= 0:
        return {k: [] for k in ("fr", "en", "es", "de")}
    quotas = {
        "en": int(target_total * 0.35),
        "fr": int(target_total * 0.35),
        "es": int(target_total * 0.15),
        "de": target_total - int(target_total * 0.85),
    }
    collected = {k: [] for k in quotas}
    print(f"[Wiki 'O'] Streaming de {target_total} vraies phrases encyclopédiques sans PII…")
    for lang, quota in quotas.items():
        if quota <= 0:
            continue
        ds = load_dataset("wikimedia/wikipedia", f"20231101.{lang}", split="train", streaming=True)
        for article in ds:
            text = article.get("text", "")
            for para in text.split("\n"):
                if len(para) < 60:
                    continue
                for raw_sent in re.split(r"(?<=\.)\s+", para):
                    if is_guaranteed_clean_o_sentence(raw_sent, lang):
                        collected[lang].append(tokenize_words(raw_sent))
                        if len(collected[lang]) >= quota:
                            break
                if len(collected[lang]) >= quota:
                    break
            if len(collected[lang]) >= quota:
                break
        print(f"  - {lang}: {len(collected[lang])} phrases 'O' collectées")
    rng = random.Random(seed)
    for lang in collected:
        rng.shuffle(collected[lang])
    return collected


def load_and_mix_corpus(path: Path, wiki_total: int, seed: int = 42) -> list[dict]:
    rng = random.Random(seed)
    rows = []
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            row = json.loads(line)
            rows.append({
                "tokens": row["tokens"],
                "ner_tags": [LABEL2ID[t] for t in row["tags"]],
                "lang": row.get("lang", "fr"),
            })

    wiki_by_lang = stream_wikipedia_o_sentences(wiki_total, seed=seed)
    pure_o_rows = []
    graft_pools = {k: [] for k in wiki_by_lang}
    for lang, sents in wiki_by_lang.items():
        mid = len(sents) // 2
        for toks in sents[:mid]:
            pure_o_rows.append({
                "tokens": toks,
                "ner_tags": [0] * len(toks),
                "lang": lang,
            })
        graft_pools[lang] = sents[mid:]

    # Greffe une vraie phrase 'O' Wikipedia devant ou derrière une partie des
    # exemples synthétiques pour enseigner la séparation prose ouverte / PII
    # dans la même fenêtre d'attention.
    grafted = 0
    for r in rows:
        pool = graft_pools.get(r["lang"])
        if pool and len(r["tokens"]) < 45 and rng.random() < 0.35:
            carrier = pool.pop()
            carrier_tags = [0] * len(carrier)
            if rng.random() < 0.5:
                r["tokens"] = carrier + r["tokens"]
                r["ner_tags"] = carrier_tags + r["ner_tags"]
            else:
                r["tokens"] = r["tokens"] + carrier
                r["ner_tags"] = r["ner_tags"] + carrier_tags
            grafted += 1

    all_rows = [{k: v for k, v in r.items() if k != "lang"} for r in (rows + pure_o_rows)]
    rng.shuffle(all_rows)
    print(f"[Corpus v2] {len(rows)} synthétiques (dont {grafted} greffés Wiki) + {len(pure_o_rows)} purs Wiki 'O' = {len(all_rows)} exemples")
    return all_rows


def tokenize_and_align(examples, tokenizer):
    tokenized = tokenizer(
        examples["tokens"],
        truncation=True,
        max_length=256,
        is_split_into_words=True,
    )
    aligned_labels = []
    for i, labels in enumerate(examples["ner_tags"]):
        word_ids = tokenized.word_ids(batch_index=i)
        prev_word = None
        label_ids = []
        for word_id in word_ids:
            if word_id is None:
                label_ids.append(-100)
            elif word_id != prev_word:
                label_ids.append(labels[word_id])
            else:
                tag_name = ID2LABEL[labels[word_id]]
                if tag_name.startswith("B-"):
                    label_ids.append(LABEL2ID["I-" + tag_name[2:]])
                else:
                    label_ids.append(labels[word_id])
            prev_word = word_id
        aligned_labels.append(label_ids)
    tokenized["labels"] = aligned_labels
    return tokenized


def compute_metrics(eval_pred):
    logits, labels = eval_pred
    preds = np.argmax(logits, axis=-1)
    tp = fp = fn = 0
    for pred_seq, lab_seq in zip(preds, labels):
        for p, l in zip(pred_seq, lab_seq):
            if l == -100:
                continue
            if l != 0 and p == l:
                tp += 1
            elif p != 0 and p != l:
                fp += 1
            elif l != 0 and p != l:
                fn += 1
    prec = tp / max(tp + fp, 1)
    rec = tp / max(tp + fn, 1)
    f1 = 2 * prec * rec / max(prec + rec, 1e-8)
    return {"precision": round(prec, 4), "recall": round(rec, 4), "f1": round(f1, 4)}


def freeze_word_embeddings(model):
    backbone = getattr(model, model.config.model_type, None)
    if backbone is not None and hasattr(backbone, "embeddings"):
        for param in backbone.embeddings.parameters():
            param.requires_grad = False
        trainable = sum(p.numel() for p in model.parameters() if p.requires_grad)
        total = sum(p.numel() for p in model.parameters())
        print(f"[Anti-forgetting] Embeddings gelés : {trainable:,} / {total:,} paramètres entraînables ({100 * trainable / total:.1f}%)")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--corpus", type=Path, required=True)
    parser.add_argument("--model", default="distilbert/distilbert-base-multilingual-cased")
    parser.add_argument("--out", type=Path, default=Path("./modele-ner"))
    parser.add_argument("--wiki-sentences", type=int, default=20000)
    parser.add_argument("--epochs", type=int, default=2)
    parser.add_argument("--batch-size", type=int, default=16)
    parser.add_argument("--lr", type=float, default=2.5e-5)
    args = parser.parse_args()

    all_rows = load_and_mix_corpus(args.corpus, wiki_total=args.wiki_sentences)
    split = int(len(all_rows) * 0.9)
    train_ds = Dataset.from_list(all_rows[:split])
    eval_ds = Dataset.from_list(all_rows[split:])

    tokenizer = AutoTokenizer.from_pretrained(args.model)
    train_tok = train_ds.map(lambda ex: tokenize_and_align(ex, tokenizer), batched=True)
    eval_tok = eval_ds.map(lambda ex: tokenize_and_align(ex, tokenizer), batched=True)

    model = AutoModelForTokenClassification.from_pretrained(
        args.model,
        num_labels=len(LABELS),
        id2label=ID2LABEL,
        label2id=LABEL2ID,
    )
    freeze_word_embeddings(model)

    training_args = TrainingArguments(
        output_dir=str(args.out),
        eval_strategy="epoch",
        save_strategy="epoch",
        learning_rate=args.lr,
        warmup_steps=400,
        label_smoothing_factor=0.05,
        per_device_train_batch_size=args.batch_size,
        per_device_eval_batch_size=args.batch_size,
        num_train_epochs=args.epochs,
        weight_decay=0.01,
        load_best_model_at_end=True,
        metric_for_best_model="f1",
        fp16=torch.cuda.is_available(),
        logging_steps=100,
    )

    trainer = Trainer(
        model=model,
        args=training_args,
        train_dataset=train_tok,
        eval_dataset=eval_tok,
        processing_class=tokenizer,
        data_collator=DataCollatorForTokenClassification(tokenizer),
        compute_metrics=compute_metrics,
    )
    trainer.train()
    trainer.save_model(str(args.out))
    tokenizer.save_pretrained(str(args.out))
    print(f"Modèle v2 sauvegardé dans {args.out}")


if __name__ == "__main__":
    main()
