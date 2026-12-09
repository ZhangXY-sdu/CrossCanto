import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../..");

interface MemoryStorage {
  map: Map<string, string>;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function createMemoryStorage(): MemoryStorage {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => {
      map.set(k, String(v));
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

async function loadProjectDraftsModule() {
  const srcPath = path.join(repoRoot, "ui/src/state/projectDrafts.ts");
  const source = fs.readFileSync(srcPath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      verbatimModuleSyntax: false,
    },
  });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-drafts-test-"));
  const outFile = path.join(tmpDir, "projectDrafts.mjs");
  fs.writeFileSync(outFile, outputText, "utf8");
  try {
    return await import(pathToFileURL(outFile).href);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

test("Draft Persistence: switching projects A -> B -> A never cross-writes drafts, handles off-screen async clears & corrupted storage", async () => {
  const mod = await loadProjectDraftsModule();
  const storage = createMemoryStorage();

  // Seed Project B with its own pre-existing saved drafts
  let stateB = mod.hydrateScopedDraftState(storage, "proj-B");
  stateB = mod.mutateScopedDraft(storage, stateB, "proj-B", "steerInputs", { "thr-b": "B 专属插话草稿" });
  stateB = mod.mutateScopedDraft(storage, stateB, "proj-B", "broadcastInput", "B 专属广播");
  stateB = mod.mutateScopedDraft(storage, stateB, "proj-B", "pinnedThreadIds", ["thr-b"]);
  stateB = mod.mutateScopedDraft(storage, stateB, "proj-B", "reviewExtraNote", "B 补充说明");
  stateB = mod.mutateScopedDraft(storage, stateB, "proj-B", "reviewAnnotations", [
    {
      id: "ann-b1",
      targetPath: "paper_b.tex",
      location: "L12",
      excerpt: "coef = 0.05",
      comment: "核对标准误",
      sourceKind: "latex",
      createdAt: "2026-12-09T00:00:00Z",
    },
  ]);

  // Switch to Project A and edit A's drafts
  let current = mod.hydrateScopedDraftState(storage, "proj-A");
  assert.deepEqual(current.data.steerInputs, {});
  assert.equal(current.data.broadcastInput, "");

  current = mod.mutateScopedDraft(storage, current, "proj-A", "steerInputs", { "thr-a": "A 的未发送草稿" });
  current = mod.mutateScopedDraft(storage, current, "proj-A", "broadcastInput", "A 全体广播");
  current = mod.mutateScopedDraft(storage, current, "proj-A", "pinnedThreadIds", ["thr-a"]);
  current = mod.mutateScopedDraft(storage, current, "proj-A", "reviewAnnotations", [
    {
      id: "ann-a1",
      targetPath: "src/a.ts",
      location: "L88",
      excerpt: "return x",
      comment: "边界判空",
      sourceKind: "code",
      createdAt: "2026-12-09T00:01:00Z",
    },
  ]);

  // Switch A -> B: Project B's drafts MUST remain completely untouched (zero cross-write!)
  current = mod.hydrateScopedDraftState(storage, "proj-B");
  assert.equal(current.projectId, "proj-B");
  assert.deepEqual(current.data.steerInputs, { "thr-b": "B 专属插话草稿" });
  assert.equal(current.data.broadcastInput, "B 专属广播");
  assert.deepEqual(current.data.pinnedThreadIds, ["thr-b"]);
  assert.equal(current.data.reviewExtraNote, "B 补充说明");
  assert.equal(current.data.reviewAnnotations.length, 1);
  assert.equal(current.data.reviewAnnotations[0].id, "ann-b1");

  // Simulate an in-flight async send started on proj-A resolving AFTER switching to proj-B:
  // It MUST clear only proj-A's storage and leave proj-B's live state & storage untouched!
  const afterOffscreenClear = mod.mutateScopedDraft(
    storage,
    current,
    "proj-A",
    "steerInputs",
    (prev: Record<string, string>) => {
      const next = { ...prev };
      delete next["thr-a"];
      return next;
    }
  );
  assert.equal(afterOffscreenClear, current, "Off-screen update must not mutate active project state");
  assert.deepEqual(current.data.steerInputs, { "thr-b": "B 专属插话草稿" });
  assert.deepEqual(mod.loadProjectDrafts(storage, "proj-A").steerInputs, {});
  assert.equal(storage.getItem("crosscanto.drafts.steer.proj-A"), null, "Empty draft map should be pruned");

  // Switch B -> null (all projects deleted) -> A: A keeps remaining fields intact
  const emptyState = mod.hydrateScopedDraftState(storage, null);
  assert.equal(emptyState.projectId, null);
  assert.equal(emptyState.data.broadcastInput, "");

  const backToA = mod.hydrateScopedDraftState(storage, "proj-A");
  assert.equal(backToA.data.broadcastInput, "A 全体广播");
  assert.deepEqual(backToA.data.pinnedThreadIds, ["thr-a"]);
  assert.equal(backToA.data.reviewAnnotations[0].id, "ann-a1");

  // Clearing a string map field to empty string prunes storage key cleanly
  mod.mutateScopedDraft(storage, current, "proj-B", "steerInputs", { "thr-b": "" });
  assert.equal(storage.getItem("crosscanto.drafts.steer.proj-B"), null);

  // Deleting Project A cleans only A's keys, keeping B's remaining keys intact
  mod.clearProjectDrafts(storage, "proj-A");
  assert.equal(storage.getItem("crosscanto.drafts.broadcast.proj-A"), null);
  assert.equal(storage.getItem("crosscanto.annotations.proj-A"), null);
  assert.equal(mod.loadProjectDrafts(storage, "proj-B").broadcastInput, "B 专属广播");

  // Corrupted or wrong-type localStorage payloads degrade gracefully to empty defaults
  storage.setItem("crosscanto.drafts.steer.proj-corrupt", "{bad-json");
  storage.setItem("crosscanto.pinnedThreads.proj-corrupt", JSON.stringify([123, null]));
  storage.setItem("crosscanto.annotations.proj-corrupt", JSON.stringify([{ bad: true }]));
  storage.setItem("crosscanto.drafts.broadcast.proj-corrupt", JSON.stringify({ notString: true }));
  const safe = mod.loadProjectDrafts(storage, "proj-corrupt");
  assert.deepEqual(safe.steerInputs, {});
  assert.deepEqual(safe.pinnedThreadIds, []);
  assert.deepEqual(safe.reviewAnnotations, []);
  assert.equal(safe.broadcastInput, "");

  // Regression guard: App.tsx must not reintroduce racy loadedDraftPidRef / writeLocalJson effects
  const appSrc = fs.readFileSync(path.join(repoRoot, "ui/src/App.tsx"), "utf8");
  assert.equal(appSrc.includes("loadedDraftPidRef"), false, "Racy loadedDraftPidRef must stay removed");
  assert.equal(appSrc.includes("writeLocalJson("), false, "Effect-based writeLocalJson must stay removed");
});
