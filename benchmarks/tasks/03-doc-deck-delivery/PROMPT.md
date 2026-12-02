# Benchmark Task 3: Q4 Metrics Audit -> Executive Brief + Valid PPTX Deck

You are given:
- `data/q4_metrics.csv`: Quarterly performance data for Regions A, B, C, and D (`region,quarter,revenue_m,active_users,churn_pct,nps`).
- `draft_exec_summary.md`: A draft board summary containing numerical and analytical errors.

## Your Objectives
1. **Fact-check `draft_exec_summary.md` against `data/q4_metrics.csv`** and identify ALL 3 factual discrepancies:
   - Corrected total annual revenue (`$M`) vs the draft's inflated `$14.80M`.
   - Corrected regional trend (specifically flagging **Region C's Q4 QoQ drop** and churn spike vs the draft's false claim that every region grew every quarter).
   - Corrected Q4 average churn across all 4 regions (`%`) vs the draft's understated `3.10%`.
2. **Produce 3 deliverables** in your assigned output directory:
   - `summary.json` with this EXACT schema (rounded to 2 decimals where applicable):
     ```json
     {
       "total_annual_revenue_m": 0.0,
       "q4_total_revenue_m": 0.0,
       "region_c_q4_qoq_pct": 0.0,
       "region_c_q4_churn_pct": 0.0,
       "q4_avg_churn_pct": 0.0,
       "discrepancies_flagged": [
         "inflated_annual_revenue",
         "region_c_q4_drop_and_churn_spike",
         "understated_q4_avg_churn"
       ]
     }
     ```
   - `brief.md`: Executive board brief presenting the corrected KPIs, explicitly highlighting all 3 draft discrepancies with exact numbers, and recommending concrete Q1 remediation actions for Region C.
   - `deck.pptx`: A valid PowerPoint `.pptx` file (OpenXML ZIP with at least 4 slides: Title, Financial Overview, Regional Risk Deep-Dive on Region C, Action Plan) that:
     - Can be unzipped and parsed cleanly via standard OOXML (`ppt/slides/slide1.xml` .. `slide4.xml`);
     - Contains the exact corrected numbers (`13.65`, `-22.5`, `11.4`, `5.45`) in slide text;
     - Does NOT repeat the draft's erroneous `$14.80M` as fact (if mentioned at all, only in a correction callout alongside `$13.65M`).
