import React, { useEffect, useState } from "react";
import { AnnotatableCodeLines, type ReviewAnnotation } from "./AnnotatableDiff";
import { CategoryIcon, UiIconBook, UiIconCommentPlus, UiIconImage, UiIconX } from "./Icons";

export type ArtifactCategory =
  | "image"
  | "pptx"
  | "docx"
  | "pdf"
  | "latex"
  | "spreadsheet"
  | "markdown"
  | "code"
  | "other";

export interface PreviewSlide {
  index: number;
  title: string;
  bullets: string[];
  notes: string;
  imageCount: number;
}

export interface PreviewTable {
  headers: string[];
  rows: string[][];
  totalRows: number;
  sheetName?: string;
}

export interface ArtifactPreviewResult {
  path: string;
  relPath: string;
  name: string;
  ext: string;
  category: ArtifactCategory;
  sizeBytes: number;
  modifiedAt: string;
  imageDataUrl?: string;
  thumbnailDataUrl?: string;
  pageImages?: Array<{ page: number; dataUrl: string }>;
  slides?: PreviewSlide[];
  docBlocks?: Array<{ kind: "heading" | "paragraph" | "table"; level?: number; text?: string; rows?: string[][] }>;
  latexOutline?: {
    title: string | null;
    sections: Array<{ level: string; title: string; line: number }>;
    figures: string[];
    compiledPdfPath: string | null;
  };
  table?: PreviewTable;
  textPreview?: string;
  pageCount?: number | null;
  truncated?: boolean;
  warnings: string[];
}

export const CATEGORY_BADGE: Record<ArtifactCategory, { label: string; tone: string }> = {
  image: { label: "图片", tone: "gemini" },
  pptx: { label: "PPT 演示", tone: "awaiting_human" },
  docx: { label: "Word 文档", tone: "gemini" },
  pdf: { label: "PDF 文档", tone: "rework" },
  latex: { label: "LaTeX", tone: "codex" },
  spreadsheet: { label: "数据表格", tone: "done" },
  markdown: { label: "文档", tone: "todo" },
  code: { label: "代码", tone: "todo" },
  other: { label: "文件", tone: "todo" },
};

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function ArtifactPreviewModal(props: {
  open: boolean;
  loading: boolean;
  error: string | null;
  preview: ArtifactPreviewResult | null;
  annotations?: ReviewAnnotation[];
  onAddAnnotation?: (input: Omit<ReviewAnnotation, "id" | "createdAt">) => void;
  onRemoveAnnotation?: (id: string) => void;
  onClose: () => void;
  onOpenInSidePane: (filePath: string) => void;
  onPreviewAnother: (filePath: string) => void;
}) {
  const {
    open,
    loading,
    error,
    preview,
    annotations = [],
    onAddAnnotation,
    onRemoveAnnotation,
    onClose,
    onOpenInSidePane,
    onPreviewAnother,
  } = props;
  const [slideIdx, setSlideIdx] = useState(0);
  const [pdfPageIdx, setPdfPageIdx] = useState(0);
  const [showPdfText, setShowPdfText] = useState(false);
  const [selectedDocBlock, setSelectedDocBlock] = useState<number | null>(null);
  const [noteDraft, setNoteDraft] = useState("");

  useEffect(() => {
    setSlideIdx(0);
    setPdfPageIdx(0);
    setShowPdfText(false);
    setSelectedDocBlock(null);
    setNoteDraft("");
  }, [preview?.path]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const badge = preview ? CATEGORY_BADGE[preview.category] : CATEGORY_BADGE.other;
  const slides = preview?.slides ?? [];
  const activeSlide = slides[slideIdx] ?? null;
  const pageImages = preview?.pageImages ?? [];
  const activePdfPage = pageImages[pdfPageIdx] ?? null;
  const fileKey = preview?.relPath || preview?.path || "";
  const fileNotes = preview ? annotations.filter((a) => a.targetPath === fileKey) : [];

  // Determine the contextual quick-annotation target (slide / pdf page / docx paragraph / image / sheet)
  const quickTarget = (() => {
    if (!preview) return null;
    if (preview.category === "pptx" && activeSlide) {
      return {
        location: `P${activeSlide.index} · ${activeSlide.title.slice(0, 22)}`,
        excerpt: activeSlide.bullets.slice(0, 2).join(" / ") || activeSlide.title,
        sourceKind: "pptx" as const,
        placeholder: `对第 ${activeSlide.index} 页幻灯片写下修改意见（排版 / 文案 / 图表）...`,
      };
    }
    if (preview.category === "pdf") {
      const pNo = activePdfPage?.page ?? pdfPageIdx + 1;
      return {
        location: `第 ${pNo} 页`,
        excerpt: "",
        sourceKind: "pdf" as const,
        placeholder: `对 PDF 第 ${pNo} 页写下审稿批注或修改要求...`,
      };
    }
    if (preview.category === "docx") {
      const blk = selectedDocBlock !== null ? preview.docBlocks?.[selectedDocBlock] : null;
      return {
        location: selectedDocBlock !== null ? `¶${selectedDocBlock + 1}` : "全文",
        excerpt: blk?.text?.slice(0, 120) ?? "",
        sourceKind: "docx" as const,
        placeholder:
          selectedDocBlock !== null
            ? `对第 ${selectedDocBlock + 1} 段写下修改意见...`
            : "点击上方任意段落精准定位，或直接写下整篇文档批注...",
      };
    }
    if (preview.category === "image") {
      return {
        location: "图像整体",
        excerpt: preview.name,
        sourceKind: "image" as const,
        placeholder: "写下对该图表/图片的视觉修改建议（配色、标签、遮挡等）...",
      };
    }
    if (preview.category === "spreadsheet") {
      return {
        location: preview.table?.sheetName ? `工作表 ${preview.table.sheetName}` : "数据表",
        excerpt: preview.table?.headers.slice(0, 5).join(", ") ?? "",
        sourceKind: "table" as const,
        placeholder: "写下对该数据表的口径/异常值核查意见...",
      };
    }
    return null;
  })();

  const submitQuickNote = () => {
    if (!preview || !quickTarget || !noteDraft.trim() || !onAddAnnotation) return;
    onAddAnnotation({
      targetPath: fileKey,
      location: quickTarget.location,
      excerpt: quickTarget.excerpt,
      comment: noteDraft.trim(),
      sourceKind: quickTarget.sourceKind,
    });
    setNoteDraft("");
  };

  return (
    <div className="preview-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="preview-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="preview-head">
          <div style={{ minWidth: 0 }}>
            <div className="row" style={{ gap: 6 }}>
              <span className={`pill ${badge.tone}`}>
                <CategoryIcon category={preview?.category ?? "other"} size={11.5} />
                <span>{badge.label}</span>
              </span>
              <strong style={{ fontSize: 13.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {preview?.name ?? (loading ? "正在加载预览..." : "文件预览")}
              </strong>
              {fileNotes.length > 0 && (
                <span className="pill xs in_review">{fileNotes.length} 条批注</span>
              )}
            </div>
            {preview && (
              <div className="muted" style={{ fontSize: 11, fontFamily: "var(--mono)", marginTop: 2 }}>
                {preview.relPath} · {formatSize(preview.sizeBytes)}
                {preview.pageCount ? ` · 共 ${preview.pageCount} 页` : ""}
              </div>
            )}
          </div>
          <div className="row" style={{ flexShrink: 0 }}>
            {preview && (
              <button type="button" className="btn sm primary" onClick={() => onOpenInSidePane(preview.path)}>
                在侧栏打开
              </button>
            )}
            <button type="button" className="btn sm" onClick={onClose}>关闭</button>
          </div>
        </div>

        <div className="preview-body">
          {loading && (
            <div className="empty-state" style={{ padding: 36 }}>
              <div className="section-title">正在解析并生成预览...</div>
              <div className="muted">图片、PPT、Word、PDF、LaTeX 与数据表均在本地安全渲染</div>
            </div>
          )}

          {!loading && error && (
            <div className="alert-card error">
              <div>
                <strong>预览失败</strong>
                <span style={{ marginLeft: 8 }}>{error}</span>
              </div>
            </div>
          )}

          {!loading && !error && preview && (
            <>
              {preview.warnings.length > 0 && (
                <div className="alert-card warning">
                  <div>{preview.warnings.join("；")}</div>
                </div>
              )}

              {/* IMAGE PREVIEW */}
              {preview.category === "image" && preview.imageDataUrl && (
                <div className="preview-img-stage">
                  <img src={preview.imageDataUrl} alt={preview.name} className="preview-img" />
                </div>
              )}

              {/* PPTX SLIDE DECK PREVIEW */}
              {preview.category === "pptx" && (
                <div className="list" style={{ gap: 12 }}>
                  {preview.thumbnailDataUrl && (
                    <div className="preview-img-stage" style={{ maxHeight: 240 }}>
                      <img src={preview.thumbnailDataUrl} alt="PPT 封面预览" className="preview-img" style={{ maxHeight: 220 }} />
                    </div>
                  )}
                  {slides.length > 0 ? (
                    <>
                      <div className="row-between">
                        <span className="section-title">幻灯片逐页预览（第 {slideIdx + 1} / {slides.length} 页）</span>
                        <div className="row">
                          <button type="button" className="btn xs" disabled={slideIdx <= 0} onClick={() => setSlideIdx((i) => Math.max(0, i - 1))}>
                            上一页
                          </button>
                          <button type="button" className="btn xs" disabled={slideIdx >= slides.length - 1} onClick={() => setSlideIdx((i) => Math.min(slides.length - 1, i + 1))}>
                            下一页
                          </button>
                        </div>
                      </div>
                      <div className="row" style={{ gap: 4 }}>
                        {slides.map((s, i) => {
                          const hasNote = fileNotes.some((n) => n.location.startsWith(`P${s.index} `));
                          return (
                            <button
                              key={s.index}
                              type="button"
                              className={`dep-chip ${i === slideIdx ? "on" : ""}`}
                              onClick={() => setSlideIdx(i)}
                            >
                              P{s.index}{hasNote ? " *" : ""}
                            </button>
                          );
                        })}
                      </div>
                      {activeSlide && (
                        <div className="slide-card">
                          <div className="row-between">
                            <strong style={{ fontSize: 15 }}>P{activeSlide.index} · {activeSlide.title}</strong>
                            {activeSlide.imageCount > 0 && <span className="pill xs gemini">含 {activeSlide.imageCount} 张图</span>}
                          </div>
                          {activeSlide.bullets.length > 0 ? (
                            <ul className="slide-bullets">
                              {activeSlide.bullets.map((b, bi) => <li key={bi}>{b}</li>)}
                            </ul>
                          ) : (
                            <div className="muted">本页无额外正文要点（可能为封面或纯图片页）</div>
                          )}
                          {activeSlide.notes && (
                            <div className="card subtle" style={{ padding: "8px 10px", fontSize: 12 }}>
                              <strong>演讲者备注：</strong>{activeSlide.notes}
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="muted">未能解析出文本页，请点击右上角「在侧栏打开」。</div>
                  )}
                </div>
              )}

              {/* DOCX STRUCTURED PREVIEW (clickable paragraphs for exact ¶ annotation) */}
              {preview.category === "docx" && (
                <div className="list" style={{ gap: 10 }}>
                  {preview.thumbnailDataUrl && (
                    <div className="preview-img-stage" style={{ maxHeight: 220 }}>
                      <img src={preview.thumbnailDataUrl} alt="Word 封面缩略图" className="preview-img" style={{ maxHeight: 200 }} />
                    </div>
                  )}
                  <div className="doc-paper">
                    {(preview.docBlocks ?? []).length === 0 ? (
                      <div className="muted">暂无可渲染正文段落</div>
                    ) : (
                      (preview.docBlocks ?? []).map((b, idx) => {
                        const isSel = selectedDocBlock === idx;
                        if (b.kind === "table" && b.rows) {
                          return (
                            <div key={idx} className="table-wrap">
                              <table className="preview-table">
                                <tbody>
                                  {b.rows.map((r, ri) => (
                                    <tr key={ri}>
                                      {r.map((cell, ci) => <td key={ci}>{cell}</td>)}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          );
                        }
                        return (
                          <button
                            key={idx}
                            type="button"
                            className={`doc-block-btn ${isSel ? "selected" : ""}`}
                            onClick={() => setSelectedDocBlock(isSel ? null : idx)}
                            title={onAddAnnotation ? `点击选中第 ${idx + 1} 段进行批注` : undefined}
                          >
                            {b.kind === "heading" ? (
                              <div style={{ fontWeight: 700, fontSize: b.level === 1 ? 15 : 13.5, marginTop: 4 }}>
                                {b.text}
                              </div>
                            ) : (
                              <div style={{ lineHeight: 1.65, fontSize: 12.5 }}>{b.text}</div>
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {/* PDF VISUAL PAGE & TEXT PREVIEW */}
              {preview.category === "pdf" && (
                <div className="list" style={{ gap: 10 }}>
                  <div className="row-between">
                    <div className="row">
                      {pageImages.length > 0 && (
                        <>
                          <span className="section-title">
                            PDF 视觉页面（第 {pdfPageIdx + 1} / {pageImages.length} 页{preview.pageCount ? `，共 ${preview.pageCount} 页` : ""}）
                          </span>
                          <button type="button" className="btn xs" disabled={pdfPageIdx <= 0} onClick={() => setPdfPageIdx((i) => Math.max(0, i - 1))}>上一页</button>
                          <button type="button" className="btn xs" disabled={pdfPageIdx >= pageImages.length - 1} onClick={() => setPdfPageIdx((i) => Math.min(pageImages.length - 1, i + 1))}>下一页</button>
                        </>
                      )}
                    </div>
                    {preview.textPreview && (
                      <button type="button" className="btn xs ghost" onClick={() => setShowPdfText((v) => !v)}>
                        {showPdfText ? "隐藏提取文本" : "查看提取文本"}
                      </button>
                    )}
                  </div>
                  {activePdfPage && (
                    <div className="preview-img-stage">
                      <img src={activePdfPage.dataUrl} alt={`PDF 第 ${activePdfPage.page} 页`} className="preview-img" />
                    </div>
                  )}
                  {(showPdfText || pageImages.length === 0) && preview.textPreview && (
                    <pre className="code-block" style={{ maxHeight: 340 }}>{preview.textPreview}</pre>
                  )}
                </div>
              )}

              {/* LATEX OUTLINE + FIGURES + COMPILED PDF + ANNOTATABLE SOURCE */}
              {preview.category === "latex" && (
                <div className="list" style={{ gap: 10 }}>
                  {preview.latexOutline && (
                    <div className="card subtle" style={{ padding: 10, gap: 8 }}>
                      <div className="row-between">
                        <div>
                          <div style={{ fontWeight: 650, fontSize: 13 }}>
                            {preview.latexOutline.title ?? "LaTeX 论文结构大纲"}
                          </div>
                          <div className="muted" style={{ fontSize: 11.5 }}>
                            共检测到 {preview.latexOutline.sections.length} 个章节 · {preview.latexOutline.figures.length} 处插图引用
                          </div>
                        </div>
                        {preview.latexOutline.compiledPdfPath && (
                          <button
                            type="button"
                            className="btn sm primary"
                            onClick={() => onPreviewAnother(preview.latexOutline!.compiledPdfPath!)}
                          >
                            <UiIconBook size={12.5} /> 预览已编译 PDF
                          </button>
                        )}
                      </div>
                      {preview.latexOutline.sections.length > 0 && (
                        <div className="row" style={{ gap: 5 }}>
                          {preview.latexOutline.sections.map((s, idx) => (
                            <span key={idx} className="pill xs todo">
                              L{s.line} · {s.title}
                            </span>
                          ))}
                        </div>
                      )}
                      {preview.latexOutline.figures.length > 0 && (
                        <div className="row" style={{ gap: 5 }}>
                          <span className="muted" style={{ fontSize: 11.5 }}>引用插图：</span>
                          {preview.latexOutline.figures.map((fig) => (
                            <button
                              key={fig}
                              type="button"
                              className="btn xs"
                              onClick={() => {
                                const dir = preview.path.slice(0, preview.path.lastIndexOf("/"));
                                const candidate = fig.startsWith("/") ? fig : `${dir}/${fig}`;
                                onPreviewAnother(candidate);
                              }}
                            >
                              <UiIconImage size={11.5} /> {fig}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  {preview.textPreview && (
                    <AnnotatableCodeLines
                      text={preview.textPreview}
                      filePath={fileKey}
                      sourceKind="latex"
                      maxHeight={360}
                      annotations={annotations}
                      onAddAnnotation={onAddAnnotation}
                      onRemoveAnnotation={onRemoveAnnotation}
                    />
                  )}
                </div>
              )}

              {/* CSV / XLSX TABLE PREVIEW */}
              {preview.category === "spreadsheet" && preview.table && (
                <div className="list" style={{ gap: 8 }}>
                  <div className="muted">
                    {preview.table.sheetName ? `工作表 ${preview.table.sheetName} · ` : ""}
                    显示前 {preview.table.rows.length} 行（总计约 {preview.table.totalRows} 行）
                  </div>
                  <div className="table-wrap">
                    <table className="preview-table">
                      {preview.table.headers.length > 0 && (
                        <thead>
                          <tr>
                            {preview.table.headers.map((h, i) => <th key={i}>{h}</th>)}
                          </tr>
                        </thead>
                      )}
                      <tbody>
                        {preview.table.rows.map((r, ri) => (
                          <tr key={ri}>
                            {r.map((cell, ci) => <td key={ci}>{cell}</td>)}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* MARKDOWN / CODE / TEXT — ANNOTATABLE LINE VIEWER */}
              {(preview.category === "markdown" || preview.category === "code" || preview.category === "other") && preview.textPreview && (
                <div className="list" style={{ gap: 6 }}>
                  {preview.truncated && <div className="muted">文件较长，已展示前 18,000 字符；点击右上角可在侧栏查看完整文件。</div>}
                  <AnnotatableCodeLines
                    text={preview.textPreview}
                    filePath={fileKey}
                    sourceKind="code"
                    maxHeight={420}
                    annotations={annotations}
                    onAddAnnotation={onAddAnnotation}
                    onRemoveAnnotation={onRemoveAnnotation}
                  />
                </div>
              )}

              {/* Contextual Quick-Annotation Bar (PPTX slide / PDF page / DOCX paragraph / Image / Table) */}
              {onAddAnnotation && quickTarget && (
                <div className="annot-bar">
                  <div className="row-between">
                    <span className="row" style={{ gap: 5, fontSize: 11.5, fontWeight: 620 }}>
                      <UiIconCommentPlus size={13} />
                      <span>添加返工批注</span>
                      <span className="pill xs in_review">{quickTarget.location}</span>
                    </span>
                    <span className="muted" style={{ fontSize: 10.5 }}>加入底部批注队列后可一键发回 Codex / Gemini 返工</span>
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    <input
                      type="text"
                      style={{ flex: 1 }}
                      placeholder={quickTarget.placeholder}
                      value={noteDraft}
                      onChange={(e) => setNoteDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey && noteDraft.trim()) {
                          e.preventDefault();
                          submitQuickNote();
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="btn sm primary"
                      disabled={!noteDraft.trim()}
                      onClick={submitQuickNote}
                    >
                      加入批注队列
                    </button>
                  </div>
                </div>
              )}

              {/* Existing staged annotations on this file */}
              {fileNotes.length > 0 && (
                <div className="list" style={{ gap: 4 }}>
                  <div className="kicker">本文件已暂存批注 ({fileNotes.length})</div>
                  {fileNotes.map((n) => (
                    <div key={n.id} className="diff-comment-card" style={{ borderRadius: 6, border: "1px solid var(--border)" }}>
                      <span>
                        <strong style={{ color: "var(--amber)", marginRight: 6 }}>{n.location}</strong>
                        {n.comment}
                      </span>
                      {onRemoveAnnotation && (
                        <button type="button" className="review-chip-x" onClick={() => onRemoveAnnotation(n.id)} title="移除批注">
                          <UiIconX size={12} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
