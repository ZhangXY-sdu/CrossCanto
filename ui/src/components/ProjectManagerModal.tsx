import React, { useEffect, useState } from "react";
import { UiIconFolder, UiIconSettings } from "./Icons";

export interface ProjectSummaryItem {
  id: string;
  name: string;
  rootPath: string;
  storageDir?: string | null;
  mode: string;
  taskCount: number;
  doneTaskCount: number;
  messageCount: number;
  memoryCount: number;
  runCount: number;
  experimentCount: number;
  runningThreadCount?: number;
  isIsolated: boolean;
  storagePath: string;
  rootExists: boolean;
  updatedAt: string;
}

interface ProjectManagerModalProps {
  open: boolean;
  activeProjectId: string | null;
  summaries: ProjectSummaryItem[];
  loading: boolean;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onSwitch: (projectId: string) => Promise<void>;
  onRename: (projectId: string, newName: string) => Promise<void>;
  onDelete: (projectId: string, opts: { purgeFiles: boolean; forceInterruptRunning: boolean }) => Promise<void>;
  onMerge: (
    sourceProjectId: string,
    targetProjectId: string,
    opts: { deleteSource: boolean; purgeSourceFiles: boolean }
  ) => Promise<void>;
}

export function ProjectManagerModal({
  open,
  activeProjectId,
  summaries,
  loading,
  onClose,
  onRefresh,
  onSwitch,
  onRename,
  onDelete,
  onMerge,
}: ProjectManagerModalProps) {
  const [subTab, setSubTab] = useState<"list" | "merge">("list");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [purgeOnDelete, setPurgeOnDelete] = useState(true);
  const [forceInterrupt, setForceInterrupt] = useState(false);

  const [sourceId, setSourceId] = useState<string>("");
  const [targetId, setTargetId] = useState<string>("");
  const [deleteSourceAfterMerge, setDeleteSourceAfterMerge] = useState(true);

  useEffect(() => {
    if (!open) return;
    if (summaries.length >= 2) {
      const defTarget = activeProjectId && summaries.some((s) => s.id === activeProjectId) ? activeProjectId : summaries[0].id;
      const defSource = summaries.find((s) => s.id !== defTarget)?.id ?? "";
      setTargetId((prev) => (prev && summaries.some((s) => s.id === prev) ? prev : defTarget));
      setSourceId((prev) => (prev && summaries.some((s) => s.id === prev) && prev !== defTarget ? prev : defSource));
    } else {
      setSourceId("");
      setTargetId(summaries[0]?.id ?? "");
    }
  }, [open, summaries, activeProjectId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const srcProj = summaries.find((s) => s.id === sourceId) ?? null;
  const tgtProj = summaries.find((s) => s.id === targetId) ?? null;

  return (
    <div className="preview-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="CrossCanto 项目管理中心">
      <div className="preview-sheet pm-modal" onClick={(e) => e.stopPropagation()}>
        <div className="preview-head">
          <div className="row" style={{ gap: 8 }}>
            <strong className="row" style={{ fontSize: 14, gap: 6 }}>
              <UiIconSettings size={15} /> CrossCanto 项目管理中心
            </strong>
            <span className="pill xs todo">共 {summaries.length} 个项目</span>
          </div>
          <div className="row" style={{ gap: 6 }}>
            <div className="flow-seg">
              <button type="button" className={subTab === "list" ? "active" : ""} onClick={() => setSubTab("list")}>
                列表与删除
              </button>
              <button type="button" className={subTab === "merge" ? "active" : ""} onClick={() => setSubTab("merge")}>
                合并两个项目
              </button>
            </div>
            <button type="button" className="btn sm ghost" onClick={() => onRefresh()} disabled={loading}>
              刷新
            </button>
            <button type="button" className="btn sm ghost" onClick={onClose}>
              关闭
            </button>
          </div>
        </div>

        <div className="pm-body">
          {subTab === "list" ? (
            <div className="list" style={{ gap: 10 }}>
              {summaries.length === 0 ? (
                <div className="empty">暂无已登记的项目。</div>
              ) : (
                summaries.map((p) => {
                  const isCurrent = p.id === activeProjectId;
                  const isEditing = editingId === p.id;
                  const isConfirming = confirmDeleteId === p.id;
                  return (
                    <div key={p.id} className={`card subtle pm-item ${isCurrent ? "pm-item-active" : ""}`}>
                      <div className="row-between">
                        <div className="row" style={{ gap: 8, flex: 1, minWidth: 0 }}>
                          {isEditing ? (
                            <div className="row" style={{ gap: 6, flex: 1 }}>
                              <input
                                type="text"
                                value={editingName}
                                onChange={(e) => setEditingName(e.target.value)}
                                style={{ flex: 1, minWidth: 160 }}
                                autoFocus
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" && editingName.trim()) {
                                    onRename(p.id, editingName.trim()).then(() => setEditingId(null));
                                  } else if (e.key === "Escape") {
                                    setEditingId(null);
                                  }
                                }}
                              />
                              <button
                                type="button"
                                className="btn sm primary"
                                disabled={loading || !editingName.trim()}
                                onClick={() => onRename(p.id, editingName.trim()).then(() => setEditingId(null))}
                              >
                                保存
                              </button>
                              <button type="button" className="btn sm ghost" onClick={() => setEditingId(null)}>
                                取消
                              </button>
                            </div>
                          ) : (
                            <>
                              <strong style={{ fontSize: 13 }}>{p.name}</strong>
                              <span className="muted" style={{ fontSize: 11, fontFamily: "var(--mono)" }}>{p.id}</span>
                              {isCurrent && <span className="pill running">当前</span>}
                              {p.isIsolated && <span className="pill in_review">独立账本</span>}
                              {!p.rootExists && <span className="pill blocked">目录已不存在</span>}
                              {(p.runningThreadCount ?? 0) > 0 && (
                                <span className="pill awaiting_human">{p.runningThreadCount} 运行中</span>
                              )}
                            </>
                          )}
                        </div>

                        {!isEditing && (
                          <div className="row" style={{ gap: 6 }}>
                            {!isCurrent && (
                              <button
                                type="button"
                                className="btn sm ghost"
                                disabled={loading}
                                onClick={() => onSwitch(p.id).then(onClose)}
                              >
                                切换
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn sm ghost"
                              disabled={loading}
                              onClick={() => {
                                setEditingId(p.id);
                                setEditingName(p.name);
                              }}
                            >
                              重命名
                            </button>
                            <button
                              type="button"
                              className="btn sm danger"
                              disabled={loading}
                              onClick={() => {
                                setConfirmDeleteId(isConfirming ? null : p.id);
                                setForceInterrupt(false);
                              }}
                            >
                              {isConfirming ? "取消删除" : "删除"}
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="muted row" style={{ fontSize: 11.5, wordBreak: "break-all", gap: 5 }}>
                        <UiIconFolder size={12} /> <span>{p.rootPath}</span>
                      </div>

                      <div className="row" style={{ gap: 8, fontSize: 11.5 }}>
                        <span className="pill todo">任务 {p.doneTaskCount}/{p.taskCount}</span>
                        <span className="pill todo">消息 {p.messageCount}</span>
                        <span className="pill todo">记忆 {p.memoryCount}</span>
                        <span className="pill todo">运行 {p.runCount}</span>
                        {p.experimentCount > 0 && <span className="pill todo">实验 {p.experimentCount}</span>}
                      </div>

                      {isConfirming && (
                        <div className="pm-danger-box">
                          <div style={{ fontSize: 12, fontWeight: 600, color: "var(--rose)" }}>
                            确认删除项目「{p.name}」？（绝不会删除你的业务源码、论文或数据文件）
                          </div>
                          <div className="row" style={{ gap: 12, marginTop: 6 }}>
                            <label className="row" style={{ gap: 6, fontSize: 11.5, cursor: "pointer" }}>
                              <input
                                type="checkbox"
                                checked={purgeOnDelete}
                                onChange={(e) => setPurgeOnDelete(e.target.checked)}
                              />
                              <span>同时清理该项目专属的 <code>.duo-team</code> 账本与记忆文件</span>
                            </label>
                            {(p.runningThreadCount ?? 0) > 0 && (
                              <label className="row" style={{ gap: 6, fontSize: 11.5, cursor: "pointer", color: "var(--amber)" }}>
                                <input
                                  type="checkbox"
                                  checked={forceInterrupt}
                                  onChange={(e) => setForceInterrupt(e.target.checked)}
                                />
                                <span>先强制中止正在运行的 {p.runningThreadCount} 个 GPT 线程</span>
                              </label>
                            )}
                          </div>
                          <div className="row" style={{ justifyContent: "flex-end", marginTop: 8 }}>
                            <button type="button" className="btn sm ghost" onClick={() => setConfirmDeleteId(null)}>
                              手滑了，取消
                            </button>
                            <button
                              type="button"
                              className="btn sm danger solid"
                              disabled={loading || ((p.runningThreadCount ?? 0) > 0 && !forceInterrupt)}
                              onClick={() =>
                                onDelete(p.id, {
                                  purgeFiles: purgeOnDelete,
                                  forceInterruptRunning: forceInterrupt,
                                }).then(() => setConfirmDeleteId(null))
                              }
                            >
                              确认彻底删除
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            <div className="list" style={{ gap: 12 }}>
              <div className="card subtle" style={{ padding: "10px 12px" }}>
                <div style={{ fontWeight: 620, fontSize: 12.5 }}>无损合并两个项目（专治同目录误拆、多阶段断层）</div>
                <div className="muted" style={{ fontSize: 11.5, marginTop: 3 }}>
                  将「源项目」的全部任务 DAG（冲突 ID 自动重映射并重写依赖）、协作消息、结构化共享记忆（自动去重并建 FTS5 索引）、GPT 运行记录、科研实验台账、Swarm 接力、必读文件与自定义工作流，在单个 SQLite 事务内无损合入「目标项目」。
                </div>
              </div>

              {summaries.length < 2 ? (
                <div className="empty">当前不足 2 个项目，无需合并。</div>
              ) : (
                <>
                  <div className="grid-2" style={{ gap: 12 }}>
                    <div className="card subtle" style={{ padding: "10px 12px", gap: 6 }}>
                      <label style={{ fontWeight: 620, fontSize: 12 }}>1. 选择「源项目」（被并入的一方）</label>
                      <select
                        value={sourceId}
                        onChange={(e) => setSourceId(e.target.value)}
                        style={{ width: "100%" }}
                      >
                        <option value="">请选择源项目…</option>
                        {summaries
                          .filter((s) => s.id !== targetId)
                          .map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name} ({s.id}) · {s.taskCount}任务/{s.memoryCount}记忆
                            </option>
                          ))}
                      </select>
                      {srcProj && (
                        <div className="muted" style={{ fontSize: 11 }}>
                          任务 {srcProj.taskCount} · 消息 {srcProj.messageCount} · 记忆 {srcProj.memoryCount} · 运行 {srcProj.runCount}
                          <br />
                          <span className="row" style={{ gap: 4, marginTop: 2 }}>
                            <UiIconFolder size={11} /> <span>{srcProj.rootPath}</span>
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="card subtle" style={{ padding: "10px 12px", gap: 6 }}>
                      <label style={{ fontWeight: 620, fontSize: 12 }}>2. 选择「目标项目」（最终保留的主项目）</label>
                      <select
                        value={targetId}
                        onChange={(e) => setTargetId(e.target.value)}
                        style={{ width: "100%" }}
                      >
                        <option value="">请选择目标项目…</option>
                        {summaries
                          .filter((s) => s.id !== sourceId)
                          .map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name} ({s.id}) · {s.taskCount}任务/{s.memoryCount}记忆
                            </option>
                          ))}
                      </select>
                      {tgtProj && (
                        <div className="muted" style={{ fontSize: 11 }}>
                          任务 {tgtProj.taskCount} · 消息 {tgtProj.messageCount} · 记忆 {tgtProj.memoryCount} · 运行 {tgtProj.runCount}
                          <br />
                          <span className="row" style={{ gap: 4, marginTop: 2 }}>
                            <UiIconFolder size={11} /> <span>{tgtProj.rootPath}</span>
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  {srcProj && tgtProj && (
                    <div className="card" style={{ padding: "12px 14px", gap: 8 }}>
                      <div style={{ fontWeight: 620, fontSize: 12.5 }}>
                        合并预览：<code>{srcProj.name}</code> ⟶ <code>{tgtProj.name}</code>
                      </div>
                      <div className="row" style={{ gap: 8, fontSize: 11.5 }}>
                        <span className="pill done">任务 +{srcProj.taskCount}</span>
                        <span className="pill done">消息 +{srcProj.messageCount}</span>
                        <span className="pill done">记忆 +{srcProj.memoryCount}（自动去重）</span>
                        <span className="pill done">运行 +{srcProj.runCount}</span>
                        {srcProj.experimentCount > 0 && <span className="pill done">实验 +{srcProj.experimentCount}</span>}
                      </div>
                      {srcProj.rootPath !== tgtProj.rootPath && (
                        <div className="muted" style={{ fontSize: 11.5, color: "var(--amber)" }}>
                          提示：两个项目对应的磁盘目录不同，合并后将沿用目标项目目录（{tgtProj.rootPath}），源目录中的业务文件不受影响。
                        </div>
                      )}
                      <label className="row" style={{ gap: 6, fontSize: 12, cursor: "pointer", marginTop: 4 }}>
                        <input
                          type="checkbox"
                          checked={deleteSourceAfterMerge}
                          onChange={(e) => setDeleteSourceAfterMerge(e.target.checked)}
                        />
                        <span>合并完成后自动删除源项目「{srcProj.name}」并清理其旧账本（不勾选则保留源项目作备份）</span>
                      </label>
                      <div className="row" style={{ justifyContent: "flex-end", marginTop: 4 }}>
                        <button
                          type="button"
                          className="btn sm primary"
                          disabled={loading || !sourceId || !targetId || sourceId === targetId}
                          onClick={() =>
                            onMerge(sourceId, targetId, {
                              deleteSource: deleteSourceAfterMerge,
                              purgeSourceFiles: deleteSourceAfterMerge,
                            }).then(() => setSubTab("list"))
                          }
                        >
                          确认执行无损合并
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
