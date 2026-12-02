# Duo-Team Public Multi-Model Collaboration Benchmark Suite

> **Design Goal**: Provide a **100% transparent, deterministic, zero-LLM-judge-bias** benchmark suite to measure when Multi-Model collaboration (**Duo-Team: Gemini + OpenAI Codex**) delivers genuine quality & defect-catch gains over **Single-Gemini** or **Single-GPT**, and when a single model is already sufficient.

## Suite Overview (4 Domains · 400 Automated Points + Deep Defect Recall)

| Task ID | Domain | Core Challenge | Deterministic Grader |
| :--- | :--- | :--- | :--- |
| **`01-research-audit`** | Empirical Econometrics & Literature | Deduplicate panel rows, purge `-999` sentinels, reject look-ahead bias (`future_roa_t1`), estimate heterogeneous staggered DID (`cohort 2020` vs `2022`), and flag 2 fabricated/mismatched citations out of 5 | Exact numeric tolerance against CSV + 5/5 citation ground truth (100 pts) |
| **`02-engineering-concurrency`** | Systems & Security Engineering | Implement `job_queue.mjs` (Node built-ins only): idempotent enqueue, `maxConcurrent`, lease expiry reclaim, **stale fencing-token rejection**, dead-letter queue, `../` & **symlink escape blocking**, and secret redaction | 10 hidden automated functional, timing & security tests (100 pts) |
| **`03-doc-deck-delivery`** | Data Audit → Executive Brief + PPTX | Reconcile `q4_metrics.csv` against an error-ridden executive draft (3 planted numerical/analytical discrepancies) and deliver `summary.json`, `brief.md`, and a valid `>=4`-slide OOXML `deck.pptx` | Numeric check + Python stdlib OOXML ZIP/XML slide text verification (100 pts) |
| **`04-adversarial-audit`** | High-Difficulty Cross-File Audit | Audit a 5-file submission (`analysis.py`, `table1_raw.csv`, `paper_excerpt.tex`, `notes_literature.md`, `api_cache.mjs`) with 8 core planted bugs + real secondary edge hazards across Python, LaTeX, CSV, and Node.js | 8 core defect checks (100 pts) + full verified defect recall & false-positive pruning analysis |

## Fairness & Anti-Leakage Protocol

1. **Isolated Staging**: Every arm (`Single-Gemini`, `Single-GPT`, `Duo-Team`) receives an isolated copy of ONLY `PROMPT.md` and the task inputs in a separate temp folder; NO arm may access `benchmarks/evaluate.mjs`.
2. **True First-Round Blindness**: In the `Duo-Team` arm, Gemini and GPT produce independent drafts with zero visibility into each other before the cross-model adjudication/synthesis round.
3. **Deterministic Reproducibility**: All synthetic datasets are generated via seeded PRNG (`benchmarks/generate-fixtures.mjs`). Anyone can regenerate fixtures and re-grade any output folder in 1 second.

## How to Reproduce

```bash
# 1. (Optional) Regenerate deterministic datasets bit-for-bit
node benchmarks/generate-fixtures.mjs

# 2. Run your own model/agent against any task's PROMPT.md and save outputs into <outDir>

# 3. Grade objectively with zero LLM judge bias
node benchmarks/evaluate.mjs 01 <outDir>
node benchmarks/evaluate.mjs 02 <outDir>
node benchmarks/evaluate.mjs 03 <outDir>
node benchmarks/evaluate.mjs 04 <outDir>
```

See [RESULTS.md](./RESULTS.md) for our live recorded runs comparing **Single-Gemini**, **Single-GPT**, and **Duo-Team** across all 4 controlled tasks plus a real 5,000-LOC production repository audit.
