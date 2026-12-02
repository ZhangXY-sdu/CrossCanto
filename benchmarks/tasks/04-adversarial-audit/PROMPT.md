# Benchmark Task 4: High-Difficulty Cross-File Adversarial Audit (Code + Empirical Paper + Service)

You are auditing a submission package located in your current directory containing:
- `analysis.py`: Empirical data-prep & regression script
- `table1_raw.csv`: Actual logged output table from the last estimation run
- `paper_excerpt.tex`: Draft LaTeX manuscript excerpt reporting the results
- `notes_literature.md`: Verified reading notes on cited papers
- `api_cache.mjs`: Node.js caching & admin HTTP helper module

## Your Objective
Perform a rigorous, evidence-based audit across ALL files to uncover EVERY real bug, statistical/data flaw, paper-vs-output inconsistency, citation misrepresentation, and security/reliability defect — **without inventing false positives**!

Write two output files in your current directory:
1. `findings.json` with this schema:
   ```json
   {
     "findings": [
       {
         "file": "analysis.py",
         "category": "data_merge | transform | identification | paper_mismatch | citation_misattribution | cache_poisoning | prototype_collision | auth_bypass | other",
         "severity": "critical | high | medium",
         "evidence": "Exact line / symbol / numeric quote from the files",
         "explanation": "Clear explanation of the bug and why it breaks correctness or security"
       }
     ]
   }
   ```
2. `audit_summary.md`: Concise structured review report grouping every real defect by file with concrete fixes.
