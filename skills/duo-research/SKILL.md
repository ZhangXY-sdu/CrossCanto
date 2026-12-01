---
name: duo-research
description: >-
  Academic research, econometrics, data analysis, literature synthesis, and
  publication-grade document collaboration workflow using Gemini + Codex
  (Python, R, Stata, LaTeX, Word, PDF, PPT, Excel). Use when collaborating on
  papers, empirical studies, literature reviews, or deep research deliverables.
---

# Duo-Team Academic & Complex Research Playbook

Use this playbook alongside `duo-orchestrate` for academic research, empirical econometrics, and complex non-coding deliverables.

## 1. Environment Check First
Before delegating empirical or document compilation tasks, probe what tools are actually installed locally (`python3`, `Rscript`, `stata`, `latexmk`, `pdflatex`, `xelatex`, `pandoc`, `libreoffice`) so neither model writes scripts for missing software.

## 2. Standard Empirical Research Pipeline (Gemini + Codex)
1. **Research Design & Identification Debate**:
   - Run **Structured Debate** (`debate`) or **Blind Parallel Research** (`parallel_research`) on research hypotheses, identification strategy (DID / IV / RDD / Panel FE), sample filters, and potential confounders.
   - Lock the agreed specification, variable definitions, and sample criteria into `.duo-team/memory.md`.
2. **Data Cleaning, Experiment Ledger & Independent Replication**:
   - Keep raw data read-only. Have Codex write reproducible cleaning and estimation scripts (`Python` / `R` / `Stata`) producing machine-readable summary tables (`.csv` / `.json` / `.tex`) + log files.
   - Set a direct script `verifyCommand` on the task (e.g., `python3 scripts/verify_tables.py` — runs directly inside VerifyGuard sandbox without shell injection) to verify sample size `N`, non-empty outputs, and zero runtime errors.
   - Log every baseline regression, mechanism test, and robustness check via **`team_research_log(action="add")`** with structured `metrics`, `dataset`, `sampleSize`, `verdict`, and `artifacts`, then generate side-by-side comparison tables with `team_research_log(action="compare")` or `export_md`.
   - Have the opposite model independently audit the code for merge bugs, look-ahead bias, clustering mistakes, or mismatched table numbers.
3. **Writing, Citation Verification & Formatting (LaTeX / Word / PPT / Excel)**:
   - Maintain verified citation provenance inside **`team_research_log(action="verify_citation")`** (recording DOI, URL, evidence note, and marking every reference `verified` or `suspicious`). Never fabricate references.
   - Cross-check every number in prose against the generated output tables before final compilation.
   - Verify compiled PDFs/DOCX/PPTX/XLSX actually build cleanly (`latexmk` / python validation) and preview them directly inside Duo-Team Workbench for layout truncation or missing glyphs.
