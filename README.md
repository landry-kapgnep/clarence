# Clarence

Chrome extension that strips personal data (PII) from pasted text or documents before sending them to Gemini, ChatGPT, or Claude, and optionally compresses prompts to save tokens. Everything runs **client-side inside the browser** — no external backend or cloud API ever sees raw user data.

[MP4.Demo.Clarence.mp4](https://github.com/user-attachments/assets/0296c3d0-6c54-43a5-baac-0551b3188704)

## How it works

Clarence processes raw text pasted into the popup as well as `CSV`, `XLSX`, `DOCX`, `PDF`, `JPG`, and `PNG` files across **4 languages** (`FR`, `EN`, `ES`, `DE`).

### 1. Two-stage PII detection + precision filter
* **Deterministic layer (`src/engine/regex-detect.js`, `validators.js`):** Regex rules paired with mathematical checksum validation where applicable — Luhn for credit cards and French SIRET, mod-97 for IBAN, control key for French social security numbers (NIR), mod-23 for Spanish DNI — alongside strict format matching (e.g., US SSN). Because checksums are deterministic, a neural model is not needed here.
* **Contextual NER layer (`src/worker/ner-worker.js`, `gliner.js`):** Zero-shot Named Entity Recognition (`onnx-community/gliner_small-v2` via ONNX Runtime Web) running off the main thread (`fp16` WebGPU by default with WebAssembly fallback) to catch what regexes cannot: person names, companies, locations, job titles, and institutions.
* **Trained precision filter (`src/engine/precision.js`, `poids-precision.js`):** A lightweight logistic-regression filter trained on NER spans (`tools/filtre/entrainer.mjs`) to discard recurring false positives without hurting entity recall, while keeping manual one-click deselection in the UI for edge cases.

### 2. Consistent pseudonymization & local re-injection
Every occurrence of `"Jean Dupont"` becomes `[PERSONNE_1]` throughout the document so the downstream LLM preserves entity coreference across long contexts. The mapping table stays strictly in popup memory and lets the user re-inject original values into the LLM's reply locally.

### 3. Client-side prompt compression
An `int8`-quantized **LLMLingua-2** ONNX model (`src/engine/compression.js`, `compression-worker.js`) compresses long prompts in WebAssembly while protecting `[ENTITY_N]` placeholders at the word level. Quantization shrinks the model footprint from **710 MB (`fp32`) to 179 MB (`int8`)**, parity-verified against the reference PyTorch implementation (`tools/verifier-fidelite.py`).

## Benchmarks & Evaluation

Measurements and evaluation protocols are documented in `docs/roadmap-detection.md`, `docs/verification-chrome.md`, and `docs/spike-llmlingua2.md`:

| Metric / Benchmark | Result | Notes & Implementation |
| :--- | :--- | :--- |
| **Structured IDs recall** | **100%** (`20/20`) | IBAN, NIR, credit cards, SIRET/DNI, SSN (`npm run bench`) |
| **Contextual entities recall** | **83%** (`30/36`, **98%** non-PII preserved) | Baseline snapshot (`86%` / `38/44` recall and `93%` non-PII preserved on expanded corpus) |
| **Precision filter** | **36/56 false positives removed** | Zero recall loss (`0/48` true entities dropped) |
| **75-page document latency** | **5m45s -> 1m02s** (**5.6x speedup**) | `fp16` WebGPU execution + batched inference (`batch.js`) + pre-filtering |
| **Prompt compression** | **1.6x–2.9x** (`1.62x` to `2.97x`) | `int8` ONNX LLMLingua-2 (`710 MB -> 179 MB`), placeholders preserved intact |

## Install & Load in Chrome

```bash
npm install
npm run build
