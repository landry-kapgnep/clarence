"""
Fine-tuning d'un classifieur de tokens BIO multilingue pour Clarence (Piste 3).

Usage (recommandé sur GPU Colab/Kaggle) :
    python tools/ner-train/entrainer.py --corpus corpus-bio.jsonl --out ./modele-ner
"""
import argparse
import json
from pathlib import Path

import numpy as np
import torch
from datasets import Dataset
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
]
LABEL2ID = {label: idx for idx, label in enumerate(LABELS)}
ID2LABEL = {idx: label for idx, label in enumerate(LABELS)}


def load_jsonl(path: Path) -> list[dict]:
    rows = []
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            row = json.loads(line)
            rows.append({
                "tokens": row["tokens"],
                "ner_tags": [LABEL2ID[t] for t in row["tags"]],
            })
    return rows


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
                # Sous-token suivant d'un même mot : O reste O, B-X / I-X devient
                # I-X pour que pipeline('token-classification') reconstruise le
                # mot complet à l'inférence sans coupure au premier sous-mot.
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


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--corpus", type=Path, required=True)
    parser.add_argument("--model", default="distilbert/distilbert-base-multilingual-cased")
    parser.add_argument("--out", type=Path, default=Path("./modele-ner"))
    parser.add_argument("--epochs", type=int, default=3)
    parser.add_argument("--batch-size", type=int, default=16)
    parser.add_argument("--lr", type=float, default=3e-5)
    args = parser.parse_args()

    rows = load_jsonl(args.corpus)
    split = int(len(rows) * 0.9)
    train_ds = Dataset.from_list(rows[:split])
    eval_ds = Dataset.from_list(rows[split:])

    tokenizer = AutoTokenizer.from_pretrained(args.model)
    train_tok = train_ds.map(lambda ex: tokenize_and_align(ex, tokenizer), batched=True)
    eval_tok = eval_ds.map(lambda ex: tokenize_and_align(ex, tokenizer), batched=True)

    model = AutoModelForTokenClassification.from_pretrained(
        args.model,
        num_labels=len(LABELS),
        id2label=ID2LABEL,
        label2id=LABEL2ID,
    )

    training_args = TrainingArguments(
        output_dir=str(args.out),
        eval_strategy="epoch",
        save_strategy="epoch",
        learning_rate=args.lr,
        per_device_train_batch_size=args.batch_size,
        per_device_eval_batch_size=args.batch_size,
        num_train_epochs=args.epochs,
        weight_decay=0.01,
        load_best_model_at_end=True,
        metric_for_best_model="f1",
        fp16=torch.cuda.is_available(),
        logging_steps=50,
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
    print(f"Modèle sauvegardé dans {args.out}")


if __name__ == "__main__":
    main()
