import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { CodexAppServerBridge } from "../codex/client.js";
import { createDuoTeamServer } from "../index.js";

function createRichMockCodexScript(dir: string, imgPath: string, pptPath: string): string {
  const scriptPath = path.join(dir, "mock-codex-rich.mjs");
  const script = `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let threadSeq = 0;
let turnSeq = 0;
const IMG = ${JSON.stringify(imgPath)};
const PPT = ${JSON.stringify(pptPath)};
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");

rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({ id: msg.id, result: { userAgent: "mock-codex-rich/0.172.0" } });
    return;
  }
  if (msg.method === "account/read") {
    send({ id: msg.id, result: { account: { type: "chatgpt", planType: "pro" } } });
    return;
  }
  if (msg.method === "account/rateLimits/read") {
    send({ id: msg.id, result: { ordinaryUsageAllowed: true, rateLimits: { planType: "pro", primary: { usedPercent: 12, windowDurationMins: 10080 } } } });
    return;
  }
  if (msg.method === "model/list") {
    send({ id: msg.id, result: { data: [{ id: "gpt-6.2-sol", displayName: "GPT-6.2-Sol", supportedReasoningEfforts: [{ reasoningEffort: "high" }] }] } });
    return;
  }
  if (msg.method === "thread/start") {
    const tid = "thr-rich-" + (++threadSeq);
    send({ id: msg.id, result: { thread: { id: tid }, model: msg.params?.model || "gpt-6.2-sol", cwd: msg.params?.cwd } });
    return;
  }
  if (msg.method === "turn/start") {
    const turnId = "turn-rich-" + (++turnSeq);
    const tid = msg.params.threadId;
    send({ id: msg.id, result: { turn: { id: turnId, status: "inProgress" } } });
    setTimeout(() => {
      send({ method: "turn/started", params: { threadId: tid, turn: { id: turnId } } });
      send({ method: "item/reasoning/summaryTextDelta", params: { threadId: tid, itemId: "rs-1", delta: "正在检查图表清晰度并构建 PPT 幻灯片..." } });
      send({ method: "item/completed", params: { threadId: tid, item: { type: "imageView", id: "img-1", path: IMG } } });
      send({ method: "item/started", params: { threadId: tid, item: { type: "commandExecution", id: "cmd-1", command: "python3 build_deck.py", cwd: process.cwd(), status: "inProgress", commandActions: [] } } });
      send({ method: "item/commandExecution/outputDelta", params: { threadId: tid, itemId: "cmd-1", delta: "Rendered 2 slides -> " + PPT + "\\n" } });
      send({ method: "item/completed", params: { threadId: tid, item: { type: "commandExecution", id: "cmd-1", command: "python3 build_deck.py", cwd: process.cwd(), status: "completed", commandActions: [], aggregatedOutput: "Rendered 2 slides -> " + PPT, exitCode: 0, durationMs: 420 } } });
      send({ method: "item/completed", params: { threadId: tid, item: { type: "fileChange", id: "fc-1", status: "completed", changes: [{ path: PPT, kind: { type: "add" }, diff: "+ binary pptx generated" }] } } });
      send({ method: "item/agentMessage/delta", params: { threadId: tid, delta: "已生成提案 PPT：" + PPT } });
      send({ method: "turn/completed", params: { threadId: tid, turn: { id: turnId, status: "completed" } } });
    }, 20);
    return;
  }
  if (msg.id !== undefined) send({ id: msg.id, result: {} });
});
`;
  fs.writeFileSync(scriptPath, script, "utf8");
  return scriptPath;
}

function createSampleOfficeFiles(ws: string) {
  // 1x1 valid PNG
  const pngPath = path.join(ws, "chart.png");
  const pngBytes = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64"
  );
  fs.writeFileSync(pngPath, pngBytes);

  // Sample LaTeX referencing chart.png
  const texPath = path.join(ws, "paper.tex");
  fs.writeFileSync(
    texPath,
    `\\title{Multi-Agent Empirical Study}\n\\section{Introduction}\nHello\n\\includegraphics{chart.png}\n\\subsection{Data}\nDone.\n`,
    "utf8"
  );

  // Sample CSV
  const csvPath = path.join(ws, "results.csv");
  fs.writeFileSync(csvPath, "model,coef,pval\nDID,-0.142,0.003\nTWFE,-0.138,0.005\n", "utf8");

  // Sensitive file that MUST be blocked by previewer
  fs.writeFileSync(path.join(ws, ".env"), "SECRET_TOKEN=supersecret\n", "utf8");

  // Minimal valid PPTX and DOCX generated cleanly via python3 stdlib zipfile
  const pptxPath = path.join(ws, "proposal.pptx");
  const docxPath = path.join(ws, "report.docx");
  const pyGen = `
import sys, zipfile
pptx_path, docx_path = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(pptx_path, 'w') as z:
    z.writestr('ppt/slides/slide1.xml', '''<?xml version="1.0" encoding="UTF-8"?>
    <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <p:cSld><p:spTree>
        <p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>提案大赛核心方案</a:t></a:r></a:p></p:txBody></p:sp>
        <p:sp><p:txBody><a:p><a:r><a:t>第一点：双模型协同架构</a:t></a:r></a:p></p:txBody></p:sp>
      </p:spTree></p:cSld>
    </p:sld>''')
with zipfile.ZipFile(docx_path, 'w') as z:
    z.writestr('word/document.xml', '''<?xml version="1.0" encoding="UTF-8"?>
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>
        <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>研究结论摘要</w:t></w:r></w:p>
        <w:p><w:r><w:t>基准回归在 1% 水平上显著。</w:t></w:r></w:p>
      </w:body>
    </w:document>''')
`;
  execFileSync("python3", ["-c", pyGen, pptxPath, docxPath]);
  return { pngPath, texPath, csvPath, pptxPath, docxPath };
}

test("Swarm Bridge, Codex Rich Trace, Multi-Format Previewer Security & P0 Regressions", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "duo-team-swp-"));
  const ws = path.join(dir, "workspace");
  const outsideFile = path.join(dir, "outside.txt");
  fs.mkdirSync(ws, { recursive: true });
  fs.writeFileSync(outsideFile, "outside secret", "utf8");
  const files = createSampleOfficeFiles(ws);

  const mockScript = createRichMockCodexScript(dir, files.pngPath, files.pptxPath);
  const bridge = new CodexAppServerBridge({
    command: process.execPath,
    args: [mockScript],
    rpcTimeoutMs: 5000,
  });
  const duo = createDuoTeamServer({ dataDir: path.join(dir, "data"), bridge });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "swarm-preview-test", version: "0.4.0" }, { capabilities: {} });

  const prevBrainRoot = process.env.DUO_TEAM_SWARM_BRAIN_ROOT;
  process.env.DUO_TEAM_SWARM_BRAIN_ROOT = dir;

  try {
    await Promise.all([duo.server.connect(serverTransport), client.connect(clientTransport)]);

    const initRes = await client.callTool({
      name: "team_project_init",
      arguments: { rootPath: ws, name: "Swarm 联合演示" },
    });
    const pid = (initRes.structuredContent as { project: { id: string } }).project.id;

    // 1. Register Antigravity Swarm session & verify cross-model atomic file locks
    const planPath = path.join(dir, "conv-test-01", ".system_generated", "swarm", "plan.json");
    await client.callTool({
      name: "team_swarm_sync",
      arguments: {
        project: pid,
        action: "register",
        title: "Multi-Gemini × Multi-GPT",
        goal: "Build empirical report & slides together",
        coordinatorName: "coordinator",
        planPath,
        members: [
          { name: "gemini-writer", engine: "gemini", role: "Paper Writer", status: "working", focus: "Writing section 1" },
        ],
      },
    });
    assert.ok(fs.existsSync(planPath), "Swarm overview plan.json should be synced");

    const claim1 = (
      await client.callTool({
        name: "team_swarm_sync",
        arguments: { project: pid, action: "claim_files", memberName: "gemini-writer", engine: "gemini", paths: ["paper.tex"] },
      })
    ).structuredContent as { ok: boolean; conflicts: unknown[] };
    assert.equal(claim1.ok, true);

    const claimConflict = (
      await client.callTool({
        name: "team_swarm_sync",
        arguments: { project: pid, action: "claim_files", memberName: "gpt-coder", engine: "codex", paths: ["paper.tex"] },
      })
    ).structuredContent as { ok: boolean; conflicts: Array<{ ownerName: string }> };
    assert.equal(claimConflict.ok, false, "Second agent claiming locked file must be blocked");
    assert.equal(claimConflict.conflicts[0].ownerName, "gemini-writer");

    // 2. Relay from Gemini Swarm -> GPT, verify Codex captures imageView + command output + fileChange + PPTX artifact
    const toGpt = (
      await client.callTool({
        name: "team_swarm_relay",
        arguments: {
          project: pid,
          action: "to_gpt",
          fromMember: "@gemini-writer",
          role: "PPT 制作与视觉核验",
          prompt: "检查 chart.png 并生成 proposal.pptx",
          async: false,
        },
      })
    ).structuredContent as {
      thread: {
        threadId: string;
        inspectedImages: string[];
        producedArtifacts: Array<{ path: string; category: string }>;
        activities: Array<{ id: string; type: string; hasDetail?: boolean }>;
      };
    };

    assert.ok(toGpt.thread.inspectedImages.includes(files.pngPath), "Must record Codex imageView path");
    assert.ok(
      toGpt.thread.producedArtifacts.some((a) => a.path === files.pptxPath && a.category === "pptx"),
      "Must record generated PPTX artifact"
    );
    const cmdStep = toGpt.thread.activities.find((a) => a.id === "cmd-1");
    assert.ok(cmdStep && cmdStep.hasDetail, "Command step must be tracked with detail");

    // Fetch on-demand step detail
    const detailRes = (
      await client.callTool({
        name: "ui_thread_activity_detail",
        arguments: { threadId: toGpt.thread.threadId, activityId: "cmd-1" },
      })
    ).structuredContent as { found: boolean; detail: { command: string; output: string; exitCode: number } };
    assert.equal(detailRes.found, true);
    assert.equal(detailRes.detail.exitCode, 0);
    assert.match(detailRes.detail.output, /Rendered 2 slides/);

    // 3. Pull GPT digest back for Antigravity Swarm board
    const toSwarm = (
      await client.callTool({
        name: "team_swarm_relay",
        arguments: { project: pid, action: "to_swarm", mentionTarget: "@coordinator" },
      })
    ).structuredContent as { digest: string; eventCount: number };
    assert.equal(toSwarm.eventCount, 1);
    assert.match(toSwarm.digest, /@coordinator/);
    assert.match(toSwarm.digest, /proposal\.pptx/);
    assert.match(toSwarm.digest, /Screenshot:/);

    // 4. Multi-Format Previewer: PNG, PPTX, DOCX, LaTeX, CSV + Security Blocks
    const pImg = (
      await client.callTool({ name: "ui_preview_artifact", arguments: { projectId: pid, filePath: "chart.png" } })
    ).structuredContent as { category: string; imageDataUrl?: string };
    assert.equal(pImg.category, "image");
    assert.ok(pImg.imageDataUrl?.startsWith("data:image/png;base64,"));

    const pPptx = (
      await client.callTool({ name: "ui_preview_artifact", arguments: { projectId: pid, filePath: "proposal.pptx" } })
    ).structuredContent as { category: string; slides?: Array<{ title: string; bullets: string[] }> };
    assert.equal(pPptx.category, "pptx");
    assert.equal(pPptx.slides?.[0]?.title, "提案大赛核心方案");

    const pDocx = (
      await client.callTool({ name: "ui_preview_artifact", arguments: { projectId: pid, filePath: "report.docx" } })
    ).structuredContent as { category: string; docBlocks?: Array<{ kind: string; text?: string }> };
    assert.equal(pDocx.category, "docx");
    assert.equal(pDocx.docBlocks?.[0]?.text, "研究结论摘要");

    const pTex = (
      await client.callTool({ name: "ui_preview_artifact", arguments: { projectId: pid, filePath: "paper.tex" } })
    ).structuredContent as { category: string; latexOutline?: { title: string; figures: string[]; sections: unknown[] } };
    assert.equal(pTex.category, "latex");
    assert.equal(pTex.latexOutline?.title, "Multi-Agent Empirical Study");
    assert.deepEqual(pTex.latexOutline?.figures, ["chart.png"]);

    const pCsv = (
      await client.callTool({ name: "ui_preview_artifact", arguments: { projectId: pid, filePath: "results.csv" } })
    ).structuredContent as { category: string; table?: { headers: string[]; rows: string[][] } };
    assert.equal(pCsv.category, "spreadsheet");
    assert.deepEqual(pCsv.table?.headers, ["model", "coef", "pval"]);

    // Security checks: block path traversal & .env
    const traversalErr = await client.callTool({
      name: "ui_preview_artifact",
      arguments: { projectId: pid, filePath: "../outside.txt" },
    });
    assert.equal(traversalErr.isError, true, "Path traversal outside workspace must be blocked");

    const envErr = await client.callTool({
      name: "ui_preview_artifact",
      arguments: { projectId: pid, filePath: ".env" },
    });
    assert.equal(envErr.isError, true, "Sensitive .env file must be blocked");

    // 5. Reviewer P0 Regressions: >150 messages returns newest + incremental knownRevision skips full payload
    for (let i = 1; i <= 160; i++) {
      duo.ledger.postMessage(pid, {
        fromAgent: "Gemini",
        toAgent: "Codex",
        kind: "system",
        content: `MSG-${i}`,
      });
    }
    const latestMsgs = duo.ledger.listMessages(pid, { limit: 150 });
    assert.equal(latestMsgs.length, 150);
    assert.equal(latestMsgs[latestMsgs.length - 1].content, "MSG-160", "Must return the NEWEST 150 messages, not oldest");

    const dash1 = (
      await client.callTool({ name: "ui_dashboard_state", arguments: { project: pid, includeCodexStatus: false } })
    ).structuredContent as { revision: number; unchanged?: boolean };
    assert.ok(typeof dash1.revision === "number");
    const dash2 = (
      await client.callTool({
        name: "ui_dashboard_state",
        arguments: { project: pid, includeCodexStatus: false, knownRevision: dash1.revision },
      })
    ).structuredContent as { revision: number; unchanged?: boolean };
    assert.equal(dash2.unchanged, true, "Unchanged revision poll must return minimal payload");
  } finally {
    if (prevBrainRoot === undefined) delete process.env.DUO_TEAM_SWARM_BRAIN_ROOT;
    else process.env.DUO_TEAM_SWARM_BRAIN_ROOT = prevBrainRoot;
    await client.close().catch(() => undefined);
    await duo.bridge.close();
    duo.ledger.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
