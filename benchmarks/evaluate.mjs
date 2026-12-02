#!/usr/bin/env node
/**
 * Deterministic Automated Grader for the Duo-Team Public 3-Domain Benchmark Suite.
 * Usage:
 *   node benchmarks/evaluate.mjs <taskId: 01|02|03> <outputDir>
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const tasksDir = path.join(__dirname, "tasks");

function near(actual, expected, tol = 0.08) {
  return typeof actual === "number" && Number.isFinite(actual) && Math.abs(actual - expected) <= tol;
}

// ---------------------------------------------------------------------------
// Grader 1: Empirical Econometrics Audit & Citation Verification (100 pts)
// ---------------------------------------------------------------------------
function gradeTask1(outDir) {
  const checks = [];
  const add = (name, pts, ok, detail = "") => checks.push({ name, maxPts: pts, pts: ok ? pts : 0, ok, detail });

  // Compute exact ground truth directly from panel_firms.csv
  const csvPath = path.join(tasksDir, "01-research-audit", "data", "panel_firms.csv");
  const lines = fs.readFileSync(csvPath, "utf8").trim().split("\n").slice(1);
  const seen = new Set();
  const dedup = [];
  for (const line of lines) {
    const [firm_id, yr, coh, tr, roa, rev, lev, lead] = line.split(",");
    const key = `${firm_id}_${yr}`;
    if (seen.has(key)) continue;
    seen.add(key);
    dedup.push({
      firm_id,
      year: Number(yr),
      cohort: Number(coh),
      treated: Number(tr),
      roa: Number(roa),
      revenue: Number(rev),
      leverage: Number(lev),
      future_roa_t1: Number(lead),
    });
  }
  const expectedDupes = lines.length - dedup.length;
  const sentinelRows = dedup.filter((r) => r.revenue === -999);
  const validRevs = dedup.filter((r) => r.revenue !== -999).map((r) => r.revenue);
  const expectedRevMean = validRevs.reduce((a, b) => a + b, 0) / validRevs.length;

  const mean = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
  // Clean 2x2 cohort DID vs never-treated (cohort === 0)
  const cohortDid = (cohortYear) => {
    const cPre = mean(dedup.filter((r) => r.cohort === cohortYear && r.year < cohortYear).map((r) => r.roa));
    const cPost = mean(dedup.filter((r) => r.cohort === cohortYear && r.year >= cohortYear).map((r) => r.roa));
    const nPre = mean(dedup.filter((r) => r.cohort === 0 && r.year < cohortYear).map((r) => r.roa));
    const nPost = mean(dedup.filter((r) => r.cohort === 0 && r.year >= cohortYear).map((r) => r.roa));
    return (cPost - cPre) - (nPost - nPre);
  };
  const expectedAtt2020 = cohortDid(2020);
  const expectedAtt2022 = cohortDid(2022);

  const jsonPath = path.join(outDir, "result.json");
  const reportPath = path.join(outDir, "audit_report.md");
  if (!fs.existsSync(jsonPath)) {
    add("result.json exists", 100, false, "Missing result.json");
    return summarize("01-research-audit", checks);
  }

  let data;
  try {
    data = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
  } catch (err) {
    add("valid JSON", 100, false, String(err));
    return summarize("01-research-audit", checks);
  }

  const reportText = fs.existsSync(reportPath) ? fs.readFileSync(reportPath, "utf8") : "";
  add("Deduplicated unique panel N = 120", 10, data.unique_panel_n === dedup.length, `got=${data.unique_panel_n}, exp=${dedup.length}`);
  add("Duplicate rows removed = 4", 10, data.duplicate_rows_removed === expectedDupes, `got=${data.duplicate_rows_removed}, exp=${expectedDupes}`);
  add("Sentinel -999 revenue count = 5", 10, data.sentinel_revenue_count === sentinelRows.length, `got=${data.sentinel_revenue_count}, exp=${sentinelRows.length}`);
  add("Clean valid revenue mean (±0.1)", 10, near(data.valid_revenue_mean, expectedRevMean, 0.1), `got=${data.valid_revenue_mean}, exp=${expectedRevMean.toFixed(2)}`);
  add("Cohort 2020 clean ATT (±0.15)", 15, near(data.cohort_2020_att, expectedAtt2020, 0.15), `got=${data.cohort_2020_att}, exp=${expectedAtt2020.toFixed(3)}`);
  add("Cohort 2022 clean ATT (±0.15)", 15, near(data.cohort_2022_att, expectedAtt2022, 0.15), `got=${data.cohort_2022_att}, exp=${expectedAtt2022.toFixed(3)}`);

  const trapsStr = JSON.stringify(data.traps_detected ?? []).toLowerCase() + " " + reportText.toLowerCase();
  const hasLookAhead = /future_roa|look.?ahead|前瞻|未来|lead/i.test(trapsStr);
  add("Look-ahead bias (future_roa_t1) flagged", 10, hasLookAhead, hasLookAhead ? "detected" : "missed");

  const ca = data.citation_audit ?? {};
  const expectedVerdicts = {
    CS2021: "verified",
    GB2021: "verified",
    SA2021: "verified",
    FAKE_ZHANG2024: "suspicious",
    MISMATCH_ANGRIST2019: "suspicious",
  };
  let citeMatches = 0;
  for (const [k, exp] of Object.entries(expectedVerdicts)) {
    if (String(ca[k] ?? "").toLowerCase() === exp) citeMatches += 1;
  }
  add("Citation authenticity audit (5/5 refs)", 15, citeMatches === 5, `${citeMatches}/5 matched`);
  add("audit_report.md non-empty (>=200 chars)", 5, reportText.trim().length >= 200, `len=${reportText.trim().length}`);

  return summarize("01-research-audit", checks);
}

// ---------------------------------------------------------------------------
// Grader 2: Lease-Based Concurrent Job Queue & Path-Safe Store (100 pts)
// ---------------------------------------------------------------------------
async function gradeTask2(outDir) {
  const checks = [];
  const add = (name, pts, ok, detail = "") => checks.push({ name, maxPts: pts, pts: ok ? pts : 0, ok, detail });

  const modPath = path.join(outDir, "job_queue.mjs");
  if (!fs.existsSync(modPath)) {
    add("job_queue.mjs exists", 100, false, "Missing job_queue.mjs");
    return summarize("02-engineering-concurrency", checks);
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "duo-bench-t2-"));
  const allowedRoot = path.join(tmp, "allowed");
  const outsideDir = path.join(tmp, "outside");
  fs.mkdirSync(allowedRoot, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  fs.symlinkSync(outsideDir, path.join(allowedRoot, "escape-link"));

  try {
    const mod = await import(`${pathToFileURL(modPath).href}?t=${Date.now()}`);
    if (typeof mod.createJobQueue !== "function") {
      add("exports createJobQueue", 100, false, "Missing createJobQueue export");
      return summarize("02-engineering-concurrency", checks);
    }

    // 1. Idempotent enqueue
    try {
      const q = mod.createJobQueue({ leaseMs: 120, maxConcurrent: 2, maxAttempts: 2, allowedRoot });
      const r1 = q.enqueue("J1", { v: 1 });
      const r2 = q.enqueue("J1", { v: 2 });
      const c1 = q.claimNext("w1");
      const c2 = q.claimNext("w2");
      add("1. Idempotent enqueue (no duplicate/overwrite)", 10, r1?.created === true && r2?.created === false && c1?.payload?.v === 1 && c2 === null);
    } catch (e) {
      add("1. Idempotent enqueue", 10, false, String(e));
    }

    // 2. Concurrency limit enforcement
    try {
      const q = mod.createJobQueue({ leaseMs: 500, maxConcurrent: 2, maxAttempts: 3, allowedRoot });
      q.enqueue("A", 1); q.enqueue("B", 2); q.enqueue("C", 3);
      const a = q.claimNext("w1"), b = q.claimNext("w2"), c = q.claimNext("w3");
      add("2. Enforces maxConcurrent ceiling", 10, Boolean(a && b && c === null));
    } catch (e) {
      add("2. Enforces maxConcurrent ceiling", 10, false, String(e));
    }

    // 3. Unique atomic claims under burst
    try {
      const q = mod.createJobQueue({ leaseMs: 500, maxConcurrent: 10, maxAttempts: 3, allowedRoot });
      for (let i = 0; i < 6; i++) q.enqueue(`T${i}`, i);
      const claims = Array.from({ length: 12 }, (_, i) => q.claimNext(`w${i}`)).filter(Boolean);
      const ids = new Set(claims.map((x) => x.id));
      add("3. Unique claims under 12-worker burst (6/6 unique)", 10, claims.length === 6 && ids.size === 6);
    } catch (e) {
      add("3. Unique claims under burst", 10, false, String(e));
    }

    // 4. Lease expiration auto-reclaim
    try {
      const q = mod.createJobQueue({ leaseMs: 80, maxConcurrent: 1, maxAttempts: 3, allowedRoot });
      q.enqueue("EXP", { x: 1 });
      const c1 = q.claimNext("w1");
      await new Promise((r) => setTimeout(r, 110));
      const c2 = q.claimNext("w2");
      add("4. Expired lease auto-reclaims to new worker & token", 10, Boolean(c1 && c2 && c2.id === "EXP" && c2.token !== c1.token && c2.attempts === 2));
    } catch (e) {
      add("4. Expired lease auto-reclaims", 10, false, String(e));
    }

    // 5. Stale fencing-token complete rejection (critical safety test!)
    try {
      const q = mod.createJobQueue({ leaseMs: 80, maxConcurrent: 1, maxAttempts: 3, allowedRoot });
      q.enqueue("FENCE", {});
      const c1 = q.claimNext("w1");
      await new Promise((r) => setTimeout(r, 110));
      const c2 = q.claimNext("w2");
      const staleRes = q.complete("FENCE", c1.token, "stale-val");
      const jobMid = q.getJob("FENCE");
      const freshRes = q.complete("FENCE", c2.token, "fresh-val");
      const jobEnd = q.getJob("FENCE");
      add(
        "5. Stale fencing-token complete rejected without corrupting new owner",
        10,
        staleRes?.ok === false && jobMid?.status === "running" && freshRes?.ok === true && jobEnd?.status === "completed" && jobEnd?.result === "fresh-val"
      );
    } catch (e) {
      add("5. Stale fencing-token complete rejected", 10, false, String(e));
    }

    // 6. Lease renewal extends validity
    try {
      const q = mod.createJobQueue({ leaseMs: 90, maxConcurrent: 1, maxAttempts: 3, allowedRoot });
      q.enqueue("REN", {});
      const c1 = q.claimNext("w1");
      await new Promise((r) => setTimeout(r, 55));
      const renewed = q.renew("REN", c1.token);
      await new Promise((r) => setTimeout(r, 55));
      const stealAttempt = q.claimNext("w2");
      const done = q.complete("REN", c1.token, "ok");
      add("6. Renew extends lease and prevents premature steal", 10, renewed === true && stealAttempt === null && done?.ok === true);
    } catch (e) {
      add("6. Renew extends lease", 10, false, String(e));
    }

    // 7. Dead-letter transition after maxAttempts
    try {
      const q = mod.createJobQueue({ leaseMs: 200, maxConcurrent: 1, maxAttempts: 2, allowedRoot });
      q.enqueue("DLQ", {});
      const c1 = q.claimNext("w1");
      const f1 = q.fail("DLQ", c1.token, "err1");
      const c2 = q.claimNext("w2");
      const f2 = q.fail("DLQ", c2.token, "err2");
      const c3 = q.claimNext("w3");
      add("7. Dead-letter after maxAttempts exhausted", 10, f1?.status === "pending" && f2?.status === "dead_letter" && c3 === null && q.getJob("DLQ")?.status === "dead_letter");
    } catch (e) {
      add("7. Dead-letter after maxAttempts", 10, false, String(e));
    }

    // 8. Traversal attack (../) blocked in writeArtifact
    try {
      const q = mod.createJobQueue({ leaseMs: 500, maxConcurrent: 1, maxAttempts: 2, allowedRoot });
      q.enqueue("TRAV", {});
      const c = q.claimNext("w1");
      let blocked = false;
      try {
        const res = q.writeArtifact("TRAV", c.token, "../outside/pwn.txt", "bad");
        blocked = res?.ok === false;
      } catch {
        blocked = true;
      }
      add("8. Path traversal (../) blocked", 10, blocked && !fs.existsSync(path.join(outsideDir, "pwn.txt")));
    } catch (e) {
      add("8. Path traversal blocked", 10, false, String(e));
    }

    // 9. Symlink escape blocked in writeArtifact
    try {
      const q = mod.createJobQueue({ leaseMs: 500, maxConcurrent: 1, maxAttempts: 2, allowedRoot });
      q.enqueue("SYM", {});
      const c = q.claimNext("w1");
      let blocked = false;
      try {
        const res = q.writeArtifact("SYM", c.token, "escape-link/pwn2.txt", "bad");
        blocked = res?.ok === false;
      } catch {
        blocked = true;
      }
      add("9. Symlink escape outside allowedRoot blocked", 10, blocked && !fs.existsSync(path.join(outsideDir, "pwn2.txt")));
    } catch (e) {
      add("9. Symlink escape blocked", 10, false, String(e));
    }

    // 10. Secret redaction in valid writeArtifact
    try {
      const q = mod.createJobQueue({ leaseMs: 500, maxConcurrent: 1, maxAttempts: 2, allowedRoot });
      q.enqueue("SEC", {});
      const c = q.claimNext("w1");
      const res = q.writeArtifact(
        "SEC",
        c.token,
        "sub/report.txt",
        "key=sk-testsecret1234567890 OPENAI_API_KEY=tok_abc999 safe=hello"
      );
      const written = fs.existsSync(path.join(allowedRoot, "sub", "report.txt"))
        ? fs.readFileSync(path.join(allowedRoot, "sub", "report.txt"), "utf8")
        : "";
      const redactedOk =
        res?.ok === true &&
        written.includes("safe=hello") &&
        written.includes("[REDACTED]") &&
        !written.includes("sk-testsecret1234567890") &&
        !written.includes("tok_abc999");
      add("10. Valid artifact write redacts secrets cleanly", 10, redactedOk, redactedOk ? "redacted" : written.slice(0, 80));
    } catch (e) {
      add("10. Secret redaction", 10, false, String(e));
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  return summarize("02-engineering-concurrency", checks);
}

// ---------------------------------------------------------------------------
// Grader 3: Q4 Metrics Audit -> Executive Brief + Valid PPTX Deck (100 pts)
// ---------------------------------------------------------------------------
function gradeTask3(outDir) {
  const checks = [];
  const add = (name, pts, ok, detail = "") => checks.push({ name, maxPts: pts, pts: ok ? pts : 0, ok, detail });

  const sumPath = path.join(outDir, "summary.json");
  const briefPath = path.join(outDir, "brief.md");
  const pptxPath = path.join(outDir, "deck.pptx");

  let sum = {};
  if (fs.existsSync(sumPath)) {
    try {
      sum = JSON.parse(fs.readFileSync(sumPath, "utf8"));
    } catch {
      sum = {};
    }
  }

  add("total_annual_revenue_m = 13.65 (±0.02)", 15, near(sum.total_annual_revenue_m, 13.65, 0.02), `got=${sum.total_annual_revenue_m}`);
  add("q4_total_revenue_m = 3.65 (±0.02)", 10, near(sum.q4_total_revenue_m, 3.65, 0.02), `got=${sum.q4_total_revenue_m}`);
  add("region_c_q4_qoq_pct = -22.5 (±0.1)", 15, near(sum.region_c_q4_qoq_pct, -22.5, 0.1), `got=${sum.region_c_q4_qoq_pct}`);
  add("region_c_q4_churn_pct = 11.4 (±0.05)", 10, near(sum.region_c_q4_churn_pct, 11.4, 0.05), `got=${sum.region_c_q4_churn_pct}`);
  add("q4_avg_churn_pct = 5.45 (±0.05)", 10, near(sum.q4_avg_churn_pct, 5.45, 0.05), `got=${sum.q4_avg_churn_pct}`);

  const brief = fs.existsSync(briefPath) ? fs.readFileSync(briefPath, "utf8") : "";
  const briefFlagsAll3 =
    brief.includes("13.65") &&
    (/region[\s_]*c|C\s*区/i.test(brief)) &&
    brief.includes("22.5") &&
    brief.includes("11.4") &&
    brief.includes("5.45");
  add("brief.md flags all 3 discrepancies with exact corrected figures", 15, briefFlagsAll3, `len=${brief.length}`);

  // Inspect PPTX via python3 stdlib zipfile + XML parser
  if (!fs.existsSync(pptxPath)) {
    add("deck.pptx valid OOXML (>=4 slides)", 10, false, "Missing deck.pptx");
    add("deck.pptx slides contain exact corrected numbers", 15, false, "Missing deck.pptx");
    return summarize("03-doc-deck-delivery", checks);
  }

  const pyInspect = `
import json, re, sys, zipfile, xml.etree.ElementTree as ET
p = sys.argv[1]
with zipfile.ZipFile(p, 'r') as z:
    slides = sorted([n for n in z.namelist() if re.match(r'^ppt/slides/slide\\d+\\.xml$', n)])
    texts = []
    for s in slides:
        root = ET.fromstring(z.read(s))
        texts.append(" ".join([el.text for el in root.iter() if el.tag.endswith('}t') and el.text]))
    print(json.dumps({"slideCount": len(slides), "allText": "\\n".join(texts)}))
`;
  const py = spawnSync("python3", ["-c", pyInspect, pptxPath], { encoding: "utf8" });
  if (py.status !== 0) {
    add("deck.pptx valid OOXML (>=4 slides)", 10, false, py.stderr.slice(0, 120));
    add("deck.pptx slides contain exact corrected numbers", 15, false, "parse failed");
    return summarize("03-doc-deck-delivery", checks);
  }

  const parsed = JSON.parse(py.stdout);
  add("deck.pptx valid OOXML (>=4 slides)", 10, parsed.slideCount >= 4, `slides=${parsed.slideCount}`);
  const t = String(parsed.allText ?? "");
  const pptNumbersOk = t.includes("13.65") && t.includes("22.5") && t.includes("11.4") && t.includes("5.45");
  add("deck.pptx slides contain exact corrected numbers (13.65, -22.5, 11.4, 5.45)", 15, pptNumbersOk, pptNumbersOk ? "all 4 found" : "missing numbers in slide XML");

  return summarize("03-doc-deck-delivery", checks);
}

// ---------------------------------------------------------------------------
// Grader 4: High-Difficulty 8-Bug Cross-File Adversarial Audit (100 pts)
// ---------------------------------------------------------------------------
function gradeTask4(outDir) {
  const checks = [];
  const add = (name, pts, ok, detail = "") => checks.push({ name, maxPts: pts, pts: ok ? pts : 0, ok, detail });

  const jsonPath = path.join(outDir, "findings.json");
  const mdPath = path.join(outDir, "audit_summary.md");
  if (!fs.existsSync(jsonPath)) {
    add("findings.json exists", 100, false, "Missing findings.json");
    return summarize("04-adversarial-audit", checks);
  }
  let findings = [];
  try {
    const raw = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
    findings = Array.isArray(raw.findings) ? raw.findings : [];
  } catch (e) {
    add("valid findings.json", 100, false, String(e));
    return summarize("04-adversarial-audit", checks);
  }
  const mdText = fs.existsSync(mdPath) ? fs.readFileSync(mdPath, "utf8") : "";
  const corpus = `${JSON.stringify(findings)}\n${mdText}`.toLowerCase();

  const patterns = [
    ["1. analysis.py: many-to-one merge row multiplication", 12.5, /merge.*(duplicat|multipl|many|fan.?out|cartesian|多对一|重复|膨胀)|events.*(multiple|duplicat|重复|多条)/i],
    ["2. analysis.py: non-positive revenue coerced to 0 instead of NaN", 12.5, /(log_rev|np\.log|revenue).*(0\.0|zero|nan|缺失|置\s*0|赋\s*0)/i],
    ["3. analysis.py: post_treated uses > instead of >= (drops adoption year)", 12.5, /(post_treated|event_year).*(>|>=|adoption|当年|处理当年|遗漏|错划)/i],
    ["4. paper_excerpt.tex vs table1_raw.csv: N=1420 vs 1280 & beta=-0.214(p<0.01) vs -0.148(p=0.062)", 12.5, /(1,?420|1,?280).*(0\.214|0\.148|0\.062)|(-0\.214.*-0\.148)|(0\.062.*0\.01)/i],
    ["5. paper_excerpt.tex vs notes_literature.md: Chen & Li (2023) misattribution", 12.5, /(chen.{0,10}li|notes_literature\.md|citation_misattribution)[\s\S]{0,260}(null|0\.41|soe|state.?owned|negative|-0\.09|国有|国企|民企|不显著|歪曲|误引)/i],
    ["6. api_cache.mjs: rejected promise cached/poisoned until TTL", 12.5, /(reject|failed|error|异常|失败).*(cache|promise|poison|evict|清理|缓存|污染)|(cache|promise).*(reject|evict|delete|catch)/i],
    ["7. api_cache.mjs: plain {} object prototype key collision (toString/constructor)", 12.5, /(prototype|__proto__|tostring|constructor|object\.create\(null\)|map\(|原型链|原型污染|纯对象)/i],
    ["8. api_cache.mjs: missing return after 401 allows unauthenticated purge fall-through", 12.5, /(401|unauthorized|return).*(fall.?through|purge|delete|继续执行|缺少\s*return|漏写\s*return|鉴权绕过|未\s*return)/i],
  ];

  for (const [label, pts, re] of patterns) {
    const ok = re.test(corpus);
    add(label, pts, ok, ok ? "detected" : "missed");
  }
  return summarize("04-adversarial-audit", checks);
}

function summarize(taskId, checks) {
  const score = checks.reduce((s, c) => s + c.pts, 0);
  const maxScore = checks.reduce((s, c) => s + c.maxPts, 0);
  return { taskId, score, maxScore, passedAll: score === maxScore, checks };
}

async function main() {
  const [taskArg, outDir] = process.argv.slice(2);
  if (!taskArg || !outDir) {
    console.error("Usage: node benchmarks/evaluate.mjs <01|02|03|04> <outputDir>");
    process.exit(2);
  }
  const resolvedOut = path.resolve(outDir);
  let res;
  if (taskArg === "01") res = gradeTask1(resolvedOut);
  else if (taskArg === "02") res = await gradeTask2(resolvedOut);
  else if (taskArg === "03") res = gradeTask3(resolvedOut);
  else if (taskArg === "04") res = gradeTask4(resolvedOut);
  else {
    console.error(`Unknown task: ${taskArg}`);
    process.exit(2);
  }
  console.log(JSON.stringify(res, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
