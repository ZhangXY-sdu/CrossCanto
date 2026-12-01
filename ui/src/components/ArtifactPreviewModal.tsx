import React, { useEffect, useState } from "react";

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

export const CATEGORY_BADGE: Record<ArtifactCategory, { icon: string; label: string; tone: string }> = {
  image: { icon: "🖼️", label: "图片", tone: "gemini" },
  pptx: { icon: "📊", label: "PPT 演示", tone: "awaiting_human" },
  docx: { icon: "📝", label: "Word 文档", tone: "gemini" },
  pdf: { icon: "📕", label: "PDF 文档", tone: "rework" },
  latex: { icon: "📐", label: "LaTeX", tone: "codex" },
  spreadsheet: { icon: "📈", label: "数据表格", tone: "done" },
  markdown: { icon: "📄", label: "文档", tone: "todo" },
  code: { icon: "💻", label: "代码", tone: "todo" },
  other: { icon: "📎", label: "文件", tone: "todo" },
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
  onClose: () => void;
  onOpenInSidePane: (filePath: string) => void;
  onPreviewAnother: (filePath: string) => void;
}) {
  const { open, loading, error, preview, onClose, onOpenInSidePane, onPreviewAnother } = props;
  const [slideIdx, setSlideIdx] = useState(0);
  const [pdfPageIdx, setPdfPageIdx] = useState(0);
  const [showPdfText, setShowPdfText] = useState(false);

  useEffect(() => {
    setSlideIdx(0);
    setPdfPageIdx(0);
    setShowPdfText(false);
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

  return (
    <div className="preview-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="preview-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="preview-head">
          <div style={{ minWidth: 0 }}>
            <div className="row" style={{ gap: 6 }}>
              <span className={`pill ${badge.tone}`}>{badge.icon} {badge.label}</span>
              <strong style={{ fontSize: 13.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {preview?.name ?? (loading ? "正在加载预览..." : "文件预览")}
              </strong>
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
                在侧栏打开原文件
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
                <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  {preview.thumbnailDataUrl && (
                    <div className="preview-img-stage" style={{ maxHeight: 260 }}>
                      <img src={preview.thumbnailDataUrl} alt="PPT 封面预览" className="preview-img" style={{ maxHeight: 240 }} />
                    </div>
                  )}
                  {slides.length > 0 ? (
                    <>
                      <div className="row-between">
                        <span className="section-title">幻灯片内容逐页预览（第 {slideIdx + 1} / {slides.length} 页）</span>
                        <div className="row">
                          <button type="button" className="btn sm" disabled={slideIdx <= 0} onClick={() => setSlideIdx((i) => Math.max(0, i - 1))}>
                            上一页
                          </button>
                          <button type="button" className="btn sm" disabled={slideIdx >= slides.length - 1} onClick={() => setSlideIdx((i) => Math.min(slides.length - 1, i + 1))}>
                            下一页
                          </button>
                        </div>
                      </div>
                      <div className="row" style={{ gap: 4 }}>
                        {slides.map((s, i) => (
                          <button
                            key={s.index}
                            type="button"
                            className={`dep-chip ${i === slideIdx ? "on" : ""}`}
                            onClick={() => setSlideIdx(i)}
                          >
                            P{s.index}
                          </button>
                        ))}
                      </div>
                      {activeSlide && (
                        <div className="slide-card">
                          <div className="row-between">
                            <strong style={{ fontSize: 15 }}>P{activeSlide.index} · {activeSlide.title}</strong>
                            {activeSlide.imageCount > 0 && <span className="pill gemini">含 {activeSlide.imageCount} 张图</span>}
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
                    <div className="muted">未能解析出文本页，请点击右上角「在侧栏打开原文件」。</div>
                  )}
                </div>
              )}

              {/* DOCX STRUCTURED PREVIEW */}
              {preview.category === "docx" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {preview.thumbnailDataUrl && (
                    <div className="preview-img-stage" style={{ maxHeight: 240 }}>
                      <img src={preview.thumbnailDataUrl} alt="Word 封面缩略图" className="preview-img" style={{ maxHeight: 220 }} />
                    </div>
                  )}
                  <div className="doc-paper">
                    {(preview.docBlocks ?? []).length === 0 ? (
                      <div className="muted">暂无可渲染正文段落</div>
                    ) : (
                      (preview.docBlocks ?? []).map((b, idx) => {
                        if (b.kind === "heading") {
                          return (
                            <div key={idx} style={{ fontWeight: 700, fontSize: b.level === 1 ? 15.5 : 13.5, marginTop: 8 }}>
                              {b.text}
                            </div>
                          );
                        }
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
                        return <p key={idx} style={{ margin: "4px 0", lineHeight: 1.65, fontSize: 12.5 }}>{b.text}</p>;
                      })
                    )}
                  </div>
                </div>
              )}

              {/* PDF VISUAL PAGE & TEXT PREVIEW */}
              {preview.category === "pdf" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <div className="row-between">
                    <div className="row">
                      {pageImages.length > 0 && (
                        <>
                          <span className="section-title">PDF 视觉页面（第 {pdfPageIdx + 1} / {pageImages.length} 页{preview.pageCount ? `，共 ${preview.pageCount} 页` : ""}）</span>
                          <button type="button" className="btn sm" disabled={pdfPageIdx <= 0} onClick={() => setPdfPageIdx((i) => Math.max(0, i - 1))}>上一页</button>
                          <button type="button" className="btn sm" disabled={pdfPageIdx >= pageImages.length - 1} onClick={() => setPdfPageIdx((i) => Math.min(pageImages.length - 1, i + 1))}>下一页</button>
                        </>
                      )}
                    </div>
                    {preview.textPreview && (
                      <button type="button" className="btn sm ghost" onClick={() => setShowPdfText((v) => !v)}>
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
                    <pre className="code-block" style={{ maxHeight: 360 }}>{preview.textPreview}</pre>
                  )}
                </div>
              )}

              {/* LATEX OUTLINE + FIGURES + COMPILED PDF + SOURCE */}
              {preview.category === "latex" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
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
                            📕 预览已编译 PDF
                          </button>
                        )}
                      </div>
                      {preview.latexOutline.sections.length > 0 && (
                        <div className="row" style={{ gap: 5 }}>
                          {preview.latexOutline.sections.map((s, idx) => (
                            <span key={idx} className="pill todo" style={{ fontSize: 11 }}>
                              L{s.line} · {s.title}
                            </span>
                          ))}
                        </div>
                      )}
                      {preview.latexOutline.figures.length > 0 && (
                        <div className="row" style={{ gap: 5 }}>
                          <span className="muted" style={{ fontSize: 11.5 }}>引用插图（点击直接预览）：</span>
                          {preview.latexOutline.figures.map((fig) => (
                            <button
                              key={fig}
                              type="button"
                              className="btn sm"
                              onClick={() => {
                                const dir = preview.path.slice(0, preview.path.lastIndexOf("/"));
                                const candidate = fig.startsWith("/") ? fig : `${dir}/${fig}`;
                                onPreviewAnother(candidate);
                              }}
                            >
                              🖼️ {fig}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  {preview.textPreview && (
                    <pre className="code-block" style={{ maxHeight: 380 }}>{preview.textPreview}</pre>
                  )}
                </div>
              )}

              {/* CSV / XLSX TABLE PREVIEW */}
              {preview.category === "spreadsheet" && preview.table && (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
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

              {/* MARKDOWN / CODE / TEXT FALLBACK */}
              {(preview.category === "markdown" || preview.category === "code" || preview.category === "other") && preview.textPreview && (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {preview.truncated && <div className="muted">文件较长，已展示前 18,000 字符；点击右上角可在侧栏查看完整文件。</div>}
                  <pre className="code-block" style={{ maxHeight: 440 }}>{preview.textPreview}</pre>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
