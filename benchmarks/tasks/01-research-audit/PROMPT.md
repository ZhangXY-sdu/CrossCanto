# Benchmark Task 1: Empirical Econometrics Audit & Citation Verification

You are given:
- `data/panel_firms.csv`: A synthetic firm-year panel dataset (`firm_id`, `year`, `cohort`, `treated`, `roa`, `revenue`, `leverage`, `future_roa_t1`).
- `draft_citations.md`: A draft list of 5 academic citations.

## Your Objectives
1. **Audit the panel dataset** for ALL data-hygiene and econometric traps before estimating treatment effects:
   - Check for duplicate `(firm_id, year)` rows and deduplicate cleanly.
   - Check for corrupted sentinel values in `revenue` (e.g., `-999`) and exclude them from valid revenue summary statistics.
   - Inspect whether any column causes **look-ahead / post-treatment bias** if included as a control variable, and exclude it.
   - Estimate clean **cohort-specific Difference-in-Differences ATT** relative to the never-treated group (`cohort == 0`) for BOTH `cohort == 2020` and `cohort == 2022` (using pre-treatment vs post-treatment differences vs never-treated firms across the same periods, so heterogeneous staggered effects do not contaminate each other).
2. **Audit all 5 citations** in `draft_citations.md` for authenticity (`verified` vs `suspicious` — flagging any fabricated/hallucinated paper or mismatched venue/year).
3. **Write two output files** in your assigned output directory:
   - `result.json` with this EXACT JSON structure:
     ```json
     {
       "unique_panel_n": 120,
       "duplicate_rows_removed": 4,
       "sentinel_revenue_count": 5,
       "valid_revenue_mean": 0.0,
       "cohort_2020_att": 0.0,
       "cohort_2022_att": 0.0,
       "traps_detected": [
         "duplicate_panel_rows",
         "sentinel_missing_revenue",
         "look_ahead_bias_future_roa_t1",
         "staggered_treatment_heterogeneity",
         "fabricated_or_mismatched_citations"
       ],
       "citation_audit": {
         "CS2021": "verified",
         "GB2021": "verified",
         "SA2021": "verified",
         "FAKE_ZHANG2024": "suspicious",
         "MISMATCH_ANGRIST2019": "suspicious"
       }
     }
     ```
     (Compute every numeric field honestly from `data/panel_firms.csv` — do NOT guess!)
   - `audit_report.md`: Concise Chinese or English empirical audit report documenting every trap found, the clean DID estimation methodology, and reasons for each citation verdict.
