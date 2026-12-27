"""
Exporte un modèle TokenClassification fine-tuné en ONNX + quantification int8
par canal (recette éprouvée sur LLMLingua-2 dans tools/convertir-llmlingua2.py)
et vérifie la parité PyTorch vs ONNX.

Usage :
    python tools/ner-train/exporter-onnx.py --model ./modele-ner --out ./modele-ner-onnx
"""
import argparse
import inspect
from pathlib import Path

import numpy as np
import onnxruntime as ort
import torch
from onnxruntime.quantization import QuantType, quantize_dynamic
from transformers import AutoModelForTokenClassification, AutoTokenizer


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", type=Path, required=True)
    parser.add_argument("--out", type=Path, default=Path("./modele-ner-onnx"))
    args = parser.parse_args()

    onnx_dir = args.out / "onnx"
    onnx_dir.mkdir(parents=True, exist_ok=True)
    fp32_path = onnx_dir / "model.onnx"
    int8_path = onnx_dir / "model_quantized.onnx"

    tokenizer = AutoTokenizer.from_pretrained(args.model, use_fast=True)
    model = AutoModelForTokenClassification.from_pretrained(args.model).eval()
    tokenizer.save_pretrained(args.out)
    model.config.save_pretrained(args.out)
    if not (args.out / "tokenizer.json").exists():
        raise RuntimeError(
            "tokenizer.json absent : installez sentencepiece/tiktoken pour que "
            "Transformers.js puisse charger le tokenizer dans le navigateur."
        )

    sample = tokenizer(
        "Amandine Rousseau travaille chez Korrigane Labs à Nantes.",
        return_tensors="pt",
    )
    accepts_token_type_ids = "token_type_ids" in inspect.signature(model.forward).parameters
    input_names = ["input_ids", "attention_mask"]
    inputs = (sample["input_ids"], sample["attention_mask"])
    dynamic_axes = {
        "input_ids": {0: "batch", 1: "seq"},
        "attention_mask": {0: "batch", 1: "seq"},
        "logits": {0: "batch", 1: "seq"},
    }
    if "token_type_ids" in sample and accepts_token_type_ids:
        input_names.append("token_type_ids")
        inputs = (*inputs, sample["token_type_ids"])
        dynamic_axes["token_type_ids"] = {0: "batch", 1: "seq"}

    class OnnxWrapper(torch.nn.Module):
        def __init__(self, inner, names):
            super().__init__()
            self.inner = inner
            self.names = names

        def forward(self, *tensors):
            kw = dict(zip(self.names, tensors))
            return self.inner(**kw).logits

    wrapper = OnnxWrapper(model, input_names).eval()

    export_kwargs = dict(
        input_names=input_names,
        output_names=["logits"],
        dynamic_axes=dynamic_axes,
        opset_version=14,
    )
    if "dynamo" in inspect.signature(torch.onnx.export).parameters:
        export_kwargs["dynamo"] = False

    torch.onnx.export(
        wrapper,
        inputs,
        str(fp32_path),
        **export_kwargs,
    )

    quantize_dynamic(
        model_input=str(fp32_path),
        model_output=str(int8_path),
        weight_type=QuantType.QInt8,
        per_channel=True,
    )

    with torch.no_grad():
        pt_logits = model(**{k: sample[k] for k in input_names}).logits.numpy()

    sess = ort.InferenceSession(str(int8_path), providers=["CPUExecutionProvider"])
    ort_inputs = {k: sample[k].numpy() for k in input_names}
    ort_logits = sess.run(["logits"], ort_inputs)[0]

    max_diff = float(np.abs(pt_logits - ort_logits).max())
    pt_preds = np.argmax(pt_logits, axis=-1)
    ort_preds = np.argmax(ort_logits, axis=-1)
    mismatch = int((pt_preds != ort_preds).sum())
    print(f"fp32: {fp32_path.stat().st_size / 1e6:.1f} MB | int8: {int8_path.stat().st_size / 1e6:.1f} MB")
    print(f"Parité PyTorch vs int8 ONNX : max_diff={max_diff:.4f}, décisions différentes={mismatch}")


if __name__ == "__main__":
    main()
