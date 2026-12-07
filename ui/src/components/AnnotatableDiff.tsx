import React, { useMemo, useState } from "react";
import { UiIconCommentPlus, UiIconX } from "./Icons";

export interface ReviewAnnotation {
  id: string;
  targetPath: string;
  location: string; // e.g. "L42", "P3 · 核心结果", "第 2 页", "¶5"
  excerpt: string;
  comment: string;
  sourceKind: "diff" | "pptx" | "pdf" | "docx" | "latex" | "code" | "image" | "table";
  suggestedThreadId?: string | null;
  createdAt: string;
}

export function formatAnnotationsReworkPrompt(
  annotations: ReviewAnnotation[],
  extraNote?: string
): string {
  const lines: string[] = [
    `【CrossCanto 人工审阅批注 · 共 ${annotations.length} 处定向修改请求】`,
    "请逐条核对以下精确位置并完成修改；全部完成后简述每条的改动结果与验证情况：",
    "",
  ];
  annotations.forEach((a, idx) => {
    lines.push(`${idx + 1}. \`${a.targetPath}\`（${a.location}）`);
    if (a.excerpt.trim()) {
      const clean = a.excerpt.replace(/\s+/g, " ").trim().slice(0, 140);
      lines.push(`   - 原文/代码参考：\`${clean}\``);
    }
    lines.push(`   - 修改意见：${a.comment.trim()}`);
  });
  if (extraNote?.trim()) {
    lines.push("", `补充总要求：${extraNote.trim()}`);
  }
  return lines.join("\n");
}

interface ParsedDiffItem {
  kind: "file" | "hunk" | "add" | "del" | "ctx";
  key: string;
  filePath: string;
  oldLn: number | null;
  newLn: number | null;
  text: string;
}

function parseUnifiedDiff(raw: string, fallbackPath = "patch.diff"): ParsedDiffItem[] {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const out: ParsedDiffItem[] = [];
  let currentFile = fallbackPath;
  let oldLn = 0;
  let newLn = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("diff --git ")) {
      const m = / b\/(.+)$/.exec(line);
      if (m) currentFile = m[1].trim();
      out.push({ kind: "file", key: `f-${i}`, filePath: currentFile, oldLn: null, newLn: null, text: currentFile });
      continue;
    }
    if (line.startsWith("+++ b/")) {
      currentFile = line.slice(6).trim();
      if (out.length === 0 || out[out.length - 1].kind !== "file") {
        out.push({ kind: "file", key: `f-${i}`, filePath: currentFile, oldLn: null, newLn: null, text: currentFile });
      }
      continue;
    }
    if (line.startsWith("--- ") || line.startsWith("index ") || line.startsWith("new file ") || line.startsWith("deleted file ")) {
      continue;
    }
    if (line.startsWith("@@")) {
      const m = /@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (m) {
        oldLn = Number(m[1]);
        newLn = Number(m[2]);
      }
      out.push({ kind: "hunk", key: `h-${i}`, filePath: currentFile, oldLn: null, newLn: null, text: line });
      continue;
    }
    if (line.startsWith("+")) {
      out.push({ kind: "add", key: `l-${i}`, filePath: currentFile, oldLn: null, newLn, text: line });
      newLn += 1;
    } else if (line.startsWith("-")) {
      out.push({ kind: "del", key: `l-${i}`, filePath: currentFile, oldLn, newLn: null, text: line });
      oldLn += 1;
    } else {
      if (i === lines.length - 1 && line === "") continue;
      out.push({ kind: "ctx", key: `l-${i}`, filePath: currentFile, oldLn: oldLn || null, newLn: newLn || null, text: line });
      if (oldLn > 0) oldLn += 1;
      if (newLn > 0) newLn += 1;
    }
  }
  return out;
}

export function AnnotatableDiff(props: {
  diff: string;
  fallbackPath?: string;
  maxHeight?: number;
  suggestedThreadId?: string | null;
  annotations?: ReviewAnnotation[];
  onAddAnnotation?: (input: Omit<ReviewAnnotation, "id" | "createdAt">) => void;
  onRemoveAnnotation?: (id: string) => void;
}) {
  const { diff, fallbackPath = "workspace.diff", maxHeight = 280, suggestedThreadId, annotations = [], onAddAnnotation, onRemoveAnnotation } = props;
  const items = useMemo(() => parseUnifiedDiff(diff, fallbackPath), [diff, fallbackPath]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  const noteMap = useMemo(() => {
    const map = new Map<string, ReviewAnnotation[]>();
    for (const a of annotations) {
      const k = `${a.targetPath}::${a.location}`;
      const list = map.get(k);
      if (list) list.push(a);
      else map.set(k, [a]);
    }
    return map;
  }, [annotations]);

  const submitLine = (item: ParsedDiffItem, loc: string) => {
    if (!draft.trim() || !onAddAnnotation) return;
    onAddAnnotation({
      targetPath: item.filePath,
      location: loc,
      excerpt: item.text.replace(/^[+-]/, "").trim(),
      comment: draft.trim(),
      sourceKind: "diff",
      suggestedThreadId: suggestedThreadId ?? null,
    });
    setDraft("");
    setActiveKey(null);
  };

  if (!diff.trim()) {
    return <div className="muted" style={{ fontSize: 11.5 }}>暂无可展示的 Diff 变更。</div>;
  }

  return (
    <div className="diff-box">
      <div className="diff-scroll" style={{ maxHeight }}>
        {items.map((item) => {
          if (item.kind === "file") {
            return (
              <div key={item.key} className="diff-file-head">
                <span>{item.text}</span>
                {onAddAnnotation && (
                  <span className="muted" style={{ fontSize: 10, fontFamily: "var(--font)", fontWeight: 500 }}>
                    点击任意代码行添加返工批注
                  </span>
                )}
              </div>
            );
          }
          if (item.kind === "hunk") {
            return <div key={item.key} className="diff-hunk">{item.text}</div>;
          }
          const loc = item.newLn != null ? `L${item.newLn}` : item.oldLn != null ? `旧L${item.oldLn}` : item.key;
          const lineNotes = noteMap.get(`${item.filePath}::${loc}`) ?? [];
          const isComposing = activeKey === item.key;
          return (
            <React.Fragment key={item.key}>
              <div
                className={`diff-row ${item.kind === "add" ? "add" : item.kind === "del" ? "del" : ""} ${lineNotes.length > 0 ? "has-note" : ""}`}
                onClick={() => {
                  if (!onAddAnnotation) return;
                  setActiveKey(isComposing ? null : item.key);
                  setDraft("");
                }}
                title={onAddAnnotation ? `点击为 ${item.filePath}:${loc} 添加批注` : undefined}
              >
                <span className="diff-ln">{item.oldLn ?? ""}</span>
                <span className="diff-ln">{item.newLn ?? ""}</span>
                <span className="diff-gutter-btn">{onAddAnnotation ? (lineNotes.length > 0 ? lineNotes.length : "+") : ""}</span>
                <span className="diff-text">{item.text || " "}</span>
              </div>

              {lineNotes.map((n) => (
                <div key={n.id} className="diff-comment-card">
                  <span>
                    <strong style={{ color: "var(--amber)", marginRight: 6 }}>{n.location}</strong>
                    {n.comment}
                  </span>
                  {onRemoveAnnotation && (
                    <button
                      type="button"
                      className="review-chip-x"
                      onClick={() => onRemoveAnnotation(n.id)}
                      title="移除该批注"
                    >
                      <UiIconX size={12} />
                    </button>
                  )}
                </div>
              ))}

              {isComposing && onAddAnnotation && (
                <div className="diff-inline-form" onClick={(e) => e.stopPropagation()}>
                  <div className="row-between">
                    <span className="row" style={{ gap: 5, fontSize: 11.5, fontWeight: 600 }}>
                      <UiIconCommentPlus size={12.5} />
                      <span>批注 <code>{item.filePath}:{loc}</code></span>
                    </span>
                    <span className="muted" style={{ fontSize: 10.5 }}>Enter 加入返工队列 · Esc 取消</span>
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    <input
                      type="text"
                      style={{ flex: 1 }}
                      autoFocus
                      placeholder="写下这段代码的修改要求或质疑..."
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey && draft.trim()) {
                          e.preventDefault();
                          submitLine(item, loc);
                        } else if (e.key === "Escape") {
                          setActiveKey(null);
                        }
                      }}
                    />
                    <button type="button" className="btn xs ghost" onClick={() => setActiveKey(null)}>取消</button>
                    <button type="button" className="btn xs primary" disabled={!draft.trim()} onClick={() => submitLine(item, loc)}>
                      加入队列
                    </button>
                  </div>
                </div>
              )}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}

export function AnnotatableCodeLines(props: {
  text: string;
  filePath: string;
  sourceKind: "latex" | "code";
  maxHeight?: number;
  annotations?: ReviewAnnotation[];
  onAddAnnotation?: (input: Omit<ReviewAnnotation, "id" | "createdAt">) => void;
  onRemoveAnnotation?: (id: string) => void;
}) {
  const { text, filePath, sourceKind, maxHeight = 400, annotations = [], onAddAnnotation, onRemoveAnnotation } = props;
  const lines = useMemo(() => text.replace(/\r\n/g, "\n").split("\n"), [text]);
  const [activeLine, setActiveLine] = useState<number | null>(null);
  const [draft, setDraft] = useState("");

  const noteMap = useMemo(() => {
    const map = new Map<string, ReviewAnnotation[]>();
    for (const a of annotations) {
      if (a.targetPath !== filePath) continue;
      const list = map.get(a.location);
      if (list) list.push(a);
      else map.set(a.location, [a]);
    }
    return map;
  }, [annotations, filePath]);

  const submit = (ln: number, lineText: string) => {
    if (!draft.trim() || !onAddAnnotation) return;
    onAddAnnotation({
      targetPath: filePath,
      location: `L${ln}`,
      excerpt: lineText.trim(),
      comment: draft.trim(),
      sourceKind,
    });
    setDraft("");
    setActiveLine(null);
  };

  return (
    <div className="diff-box">
      <div className="diff-file-head">
        <span>{filePath} · 共 {lines.length} 行</span>
        {onAddAnnotation && (
          <span className="muted" style={{ fontSize: 10, fontFamily: "var(--font)", fontWeight: 500 }}>
            点击任意行添加返工批注
          </span>
        )}
      </div>
      <div className="diff-scroll" style={{ maxHeight }}>
        {lines.map((lineText, idx) => {
          const ln = idx + 1;
          const loc = `L${ln}`;
          const lineNotes = noteMap.get(loc) ?? [];
          const isOpen = activeLine === ln;
          return (
            <React.Fragment key={ln}>
              <div
                className={`diff-row code-mode ${lineNotes.length > 0 ? "has-note" : ""}`}
                onClick={() => {
                  if (!onAddAnnotation) return;
                  setActiveLine(isOpen ? null : ln);
                  setDraft("");
                }}
              >
                <span className="diff-ln">{ln}</span>
                <span className="diff-gutter-btn">{onAddAnnotation ? (lineNotes.length > 0 ? lineNotes.length : "+") : ""}</span>
                <span className="diff-text">{lineText || " "}</span>
              </div>
              {lineNotes.map((n) => (
                <div key={n.id} className="diff-comment-card">
                  <span>
                    <strong style={{ color: "var(--amber)", marginRight: 6 }}>{n.location}</strong>
                    {n.comment}
                  </span>
                  {onRemoveAnnotation && (
                    <button type="button" className="review-chip-x" onClick={() => onRemoveAnnotation(n.id)}>
                      <UiIconX size={12} />
                    </button>
                  )}
                </div>
              ))}
              {isOpen && onAddAnnotation && (
                <div className="diff-inline-form" onClick={(e) => e.stopPropagation()}>
                  <div className="row" style={{ gap: 6 }}>
                    <span className="pill xs in_review">{loc}</span>
                    <input
                      type="text"
                      style={{ flex: 1 }}
                      autoFocus
                      placeholder={`对第 ${ln} 行写下修改意见...`}
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey && draft.trim()) {
                          e.preventDefault();
                          submit(ln, lineText);
                        } else if (e.key === "Escape") {
                          setActiveLine(null);
                        }
                      }}
                    />
                    <button type="button" className="btn xs ghost" onClick={() => setActiveLine(null)}>取消</button>
                    <button type="button" className="btn xs primary" disabled={!draft.trim()} onClick={() => submit(ln, lineText)}>
                      加入队列
                    </button>
                  </div>
                </div>
              )}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}
