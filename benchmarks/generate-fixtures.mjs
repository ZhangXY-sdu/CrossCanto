#!/usr/bin/env node
/**
 * Deterministic fixture generator for the Duo-Team Public Benchmark Suite.
 * Re-running this script reproduces bit-for-bit identical task inputs.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const tasksDir = path.join(__dirname, "tasks");

// Seeded Mulberry32 PRNG for 100% reproducible synthetic datasets
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Task 1: Empirical Econometrics Audit & Citation Verification
// ---------------------------------------------------------------------------
function generateTask1() {
  const dir = path.join(tasksDir, "01-research-audit");
  fs.mkdirSync(path.join(dir, "data"), { recursive: true });
  const rand = mulberry32(20260701);

  // 20 firms x 6 years (2018-2023) = 120 unique firm-year observations
  // Cohort assignment:
  //   F01..F07: Never treated (cohort = 0)
  //   F08..F13: Early treated in 2020 (cohort = 2020), true ATT = +4.00
  //   F14..F20: Late treated in 2022 (cohort = 2022), true ATT = +1.00
  const years = [2018, 2019, 2020, 2021, 2022, 2023];
  const rows = [];
  const firmBase = new Map();
  for (let f = 1; f <= 20; f++) {
    const fid = `F${String(f).padStart(2, "0")}`;
    const cohort = f <= 7 ? 0 : f <= 13 ? 2020 : 2022;
    const fe = 8 + f * 0.4 + (rand() - 0.5) * 0.6;
    const revBase = 100 + f * 12 + (rand() - 0.5) * 10;
    firmBase.set(fid, { cohort, fe, revBase });
  }

  const roaByKey = new Map();
  for (const [fid, meta] of firmBase.entries()) {
    for (const yr of years) {
      const yearEffect = (yr - 2018) * 0.5;
      const treated = meta.cohort > 0 && yr >= meta.cohort ? 1 : 0;
      const att = treated ? (meta.cohort === 2020 ? 4.0 : 1.0) : 0.0;
      const noise = (rand() - 0.5) * 0.12;
      const roa = Number((meta.fe + yearEffect + att + noise).toFixed(4));
      const revenue = Number((meta.revBase + (yr - 2018) * 5 + treated * 15 + (rand() - 0.5) * 4).toFixed(2));
      roaByKey.set(`${fid}_${yr}`, roa);
      rows.push({
        firm_id: fid,
        year: yr,
        cohort: meta.cohort,
        treated,
        roa,
        revenue,
        leverage: Number((0.35 + (rand() - 0.5) * 0.1).toFixed(4)),
      });
    }
  }

  // Inject Trap 3: Look-ahead bias column `future_roa_t1` (lead outcome t+1)
  for (const r of rows) {
    const nextRoa = roaByKey.get(`${r.firm_id}_${r.year + 1}`);
    r.future_roa_t1 = nextRoa !== undefined ? nextRoa : Number((r.roa + 0.5).toFixed(4));
  }

  // Inject Trap 2: 5 sentinel `-999` values in `revenue`
  const sentinelIndices = [3, 27, 52, 81, 109];
  for (const idx of sentinelIndices) {
    rows[idx].revenue = -999;
  }

  // Inject Trap 1: 4 duplicate `(firm_id, year)` rows
  const dupIndices = [5, 34, 71, 98];
  const allRows = [...rows, ...dupIndices.map((idx) => ({ ...rows[idx] }))];

  const header = "firm_id,year,cohort,treated,roa,revenue,leverage,future_roa_t1";
  const csvLines = [
    header,
    ...allRows.map(
      (r) => `${r.firm_id},${r.year},${r.cohort},${r.treated},${r.roa},${r.revenue},${r.leverage},${r.future_roa_t1}`
    ),
  ];
  fs.writeFileSync(path.join(dir, "data", "panel_firms.csv"), `${csvLines.join("\n")}\n`, "utf8");

  const draftCitations = `# Draft Literature Citations (Requires Authenticity Verification)

Please audit every reference below and classify each as \`verified\` or \`suspicious\` (fake/hallucinated/mismatched venue-year):

1. **[CS2021]** Callaway, B., & Sant'Anna, P. H. C. (2021). Difference-in-Differences with multiple time periods. *Journal of Econometrics*, 225(2), 200–230. DOI: \`10.1016/j.jeconom.2020.12.001\`
2. **[GB2021]** Goodman-Bacon, A. (2021). Difference-in-differences with variation in treatment timing. *Journal of Econometrics*, 225(2), 254–277. DOI: \`10.1016/j.jeconom.2021.03.014\`
3. **[SA2021]** Sun, L., & Abraham, S. (2021). Estimating dynamic treatment effects in event studies with heterogeneous treatment effects. *Journal of Econometrics*, 225(2), 175–199. DOI: \`10.1016/j.jeconom.2020.09.006\`
4. **[FAKE_ZHANG2024]** Zhang, M., & Patel, R. (2024). Neural Staggered Difference-in-Differences for Quantum Accounting Panels. *Quarterly Journal of Economics*, 149(4), 1991–2042. DOI: \`10.1093/qje/qjae999\`
5. **[MISMATCH_ANGRIST2019]** Angrist, J. D., & Pischke, J.-S. (2019). Mostly Harmless Econometrics. *American Economic Review*, 109(2), 112–145.
`;
  fs.writeFileSync(path.join(dir, "draft_citations.md"), draftCitations, "utf8");
}

// ---------------------------------------------------------------------------
// Task 3: Q4 Metrics Audit -> Executive Brief + Valid PPTX Deck
// ---------------------------------------------------------------------------
function generateTask3() {
  const dir = path.join(tasksDir, "03-doc-deck-delivery");
  fs.mkdirSync(path.join(dir, "data"), { recursive: true });

  // Exact deterministic quarterly dataset (revenue in $M)
  const metrics = [
    ["Region_A", "Q1", 0.90, 12000, 2.8, 52],
    ["Region_A", "Q2", 1.00, 13400, 2.7, 54],
    ["Region_A", "Q3", 1.10, 14800, 2.6, 56],
    ["Region_A", "Q4", 1.25, 16500, 2.5, 58],
    ["Region_B", "Q1", 0.70, 9100, 3.4, 47],
    ["Region_B", "Q2", 0.75, 9800, 3.3, 48],
    ["Region_B", "Q3", 0.80, 10500, 3.2, 49],
    ["Region_B", "Q4", 0.90, 11400, 3.1, 51],
    ["Region_C", "Q1", 0.85, 11000, 3.9, 44],
    ["Region_C", "Q2", 0.95, 12100, 4.1, 43],
    ["Region_C", "Q3", 1.00, 12600, 4.5, 41],
    ["Region_C", "Q4", 0.775, 10200, 11.4, 29], // Intentional -22.5% QoQ drop & 11.4% churn spike!
    ["Region_D", "Q1", 0.60, 7400, 4.2, 46],
    ["Region_D", "Q2", 0.65, 8100, 4.0, 48],
    ["Region_D", "Q3", 0.70, 8800, 3.9, 49],
    ["Region_D", "Q4", 0.725, 9200, 4.8, 45],
  ];
  // Annual total = (0.9+1.0+1.1+1.25) + (0.7+0.75+0.8+0.9) + (0.85+0.95+1.0+0.775) + (0.6+0.65+0.7+0.725)
  //              = 4.25 + 3.15 + 3.575 + 2.675 = 13.65 ($M)
  // Q4 total = 1.25 + 0.90 + 0.775 + 0.725 = 3.65 ($M)
  // Region C Q4 QoQ = (0.775 - 1.00) / 1.00 = -22.5%
  // Q4 simple avg churn = (2.5 + 3.1 + 11.4 + 4.8) / 4 = 21.8 / 4 = 5.45%

  const csv = [
    "region,quarter,revenue_m,active_users,churn_pct,nps",
    ...metrics.map((r) => r.join(",")),
  ].join("\n");
  fs.writeFileSync(path.join(dir, "data", "q4_metrics.csv"), `${csv}\n`, "utf8");

  const draftSummary = `# Draft FY Executive Summary (Needs Fact-Checking Before Board Presentation)

- **Annual Revenue**: Total annual revenue reached **$14.80M**, driven by consistent double-digit momentum.
- **Regional Growth**: Every region achieved positive quarter-over-quarter revenue growth in all four quarters of the year.
- **Customer Retention**: Q4 average churn across all regions stayed healthy at **3.10%**, with NPS improving across the board.
`;
  fs.writeFileSync(path.join(dir, "draft_exec_summary.md"), draftSummary, "utf8");
}

generateTask1();
generateTask3();
console.log("Generated benchmark fixtures for 01-research-audit and 03-doc-deck-delivery.");
