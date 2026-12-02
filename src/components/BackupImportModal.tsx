import { useEffect, useState } from "react";
import { motion } from "motion/react";
import {
  AlertTriangle,
  ArchiveRestore,
  CheckCircle2,
  Database,
  FolderOpen,
  HardDrive,
  Loader2,
  X,
} from "lucide-react";
import { api, formatDateTime } from "../api";
import { EASE_OUT, SPRING_GENTLE } from "../motion";
import type { BackupManifest, ImportBackupSummary } from "../types";

interface BackupImportModalProps {
  zipPath: string;
  manifest: BackupManifest;
  onImported: () => Promise<void>;
  onClose: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function BackupImportModal({
  zipPath,
  manifest,
  onImported,
  onClose,
  onNotify,
}: BackupImportModalProps) {
  const [restoreDb, setRestoreDb] = useState(manifest.hasDatabase);
  const [restoreSaves, setRestoreSaves] = useState(manifest.saves.length > 0);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<ImportBackupSummary | null>(null);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !importing) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [importing, onClose]);

  const totalSaveBytes = manifest.saves.reduce((s, e) => s + e.totalBytes, 0);

  async function handleConfirmImport() {
    if (!restoreDb && !restoreSaves) {
      onNotify("请至少勾选一项需要恢复的内容", true);
      return;
    }
    setImporting(true);
    try {
      const summary = await api.importBackupBundle({
        zipPath,
        restoreDb,
        restoreSaves,
      });
      setResult(summary);
      await onImported();
    } catch (err) {
      onNotify(`导入恢复失败：${String(err)}`, true);
    } finally {
      setImporting(false);
    }
  }

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16, ease: EASE_OUT }}
      onClick={() => {
        if (!importing) onClose();
      }}
      className="fixed inset-0 z-[125] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 6 }}
        transition={SPRING_GENTLE}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-3xl border border-zinc-800 bg-zinc-950 p-6 shadow-2xl shadow-black/80"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border ${
                result
                  ? (result.failedSaves?.length ?? 0) > 0
                    ? "border-amber-500/35 bg-amber-500/15 text-amber-400"
                    : "border-emerald-500/35 bg-emerald-500/15 text-emerald-400"
                  : "border-fuchsia-500/30 bg-fuchsia-500/15 text-fuchsia-400"
              }`}
            >
              {result ? (
                (result.failedSaves?.length ?? 0) > 0 ? (
                  <AlertTriangle className="h-5 w-5" />
                ) : (
                  <CheckCircle2 className="h-5 w-5" />
                )
              ) : (
                <ArchiveRestore className="h-5 w-5" />
              )}
            </div>
            <div>
              <h3 className="text-base font-semibold text-zinc-100">
                {result
                  ? (result.failedSaves?.length ?? 0) > 0
                    ? "备份恢复完成（部分存档失败）"
                    : "备份恢复完成"
                  : "确认导入备份包"}
              </h3>
              <p className="text-xs text-zinc-500">
                导出时间：{formatDateTime(manifest.createdAt)} · 来源 v
                {manifest.appVersion}
              </p>
            </div>
          </div>
          {!importing && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 transition cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {result ? (
          <div className="mt-5 space-y-3">
            <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-4 space-y-2 text-xs text-zinc-300">
              {result.dbRestored && (
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">GalManager 数据库与媒体</span>
                  <span className="font-medium text-emerald-300">
                    {(() => {
                      const extras: string[] = [];
                      if (result.coversRestored > 0) {
                        extras.push(`${result.coversRestored} 张封面`);
                      }
                      if ((result.journalImagesRestored ?? 0) > 0) {
                        extras.push(`${result.journalImagesRestored} 张履历截图`);
                      }
                      return extras.length > 0
                        ? `已恢复（含 ${extras.join("、")}）`
                        : "已恢复（缺失封面将自动补全）";
                    })()}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="text-zinc-400">自动归位到游戏存档目录</span>
                <span className="font-medium text-emerald-300">
                  {result.savesRestored} 部作品
                </span>
              </div>
              {result.savesFallback > 0 && (
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">兜底存放到数据目录</span>
                  <span className="font-medium text-amber-300">
                    {result.savesFallback} 部作品
                  </span>
                </div>
              )}
              {result.clearedPaths > 0 && (
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">已自动置空本机无效路径</span>
                  <span className="font-medium text-zinc-200">
                    {result.clearedPaths} 处
                  </span>
                </div>
              )}
              {(result.failedSaves?.length ?? 0) > 0 && (
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">恢复失败的存档</span>
                  <span className="font-medium text-rose-400">
                    {result.failedSaves!.length} 部作品
                  </span>
                </div>
              )}
            </div>

            {(result.failedSaves?.length ?? 0) > 0 && (
              <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-200 space-y-1.5">
                <div className="font-medium text-rose-300">
                  以下作品的存档未能完成恢复（原文件已尽力保留）：
                </div>
                <div className="max-h-28 overflow-y-auto space-y-1 pr-1">
                  {result.failedSaves!.map((f) => (
                    <div
                      key={`${f.gameId}-${f.title}`}
                      className="rounded-lg bg-black/25 px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="font-medium text-rose-100">{f.title}</div>
                      <div className="text-rose-300/90 break-all">{f.reason}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {result.fallbackDir && (
              <div className="rounded-2xl border border-amber-500/25 bg-amber-500/10 p-3.5 text-xs text-amber-200 space-y-2">
                <div className="leading-relaxed">
                  部分游戏的原存档盘符在本机不存在，已将其完整解压保留至本地数据目录的{" "}
                  <code className="rounded bg-black/30 px-1 py-0.5">
                    imported-saves/
                  </code>{" "}
                  下，方便随时手动复制。
                </div>
                <button
                  type="button"
                  onClick={() => api.openFolder(result.fallbackDir!)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/15 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/25 transition cursor-pointer"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  打开兜底存档目录
                </button>
              </div>
            )}

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-5 py-2 text-xs font-medium text-white shadow-lg shadow-fuchsia-500/20 hover:brightness-110 transition cursor-pointer"
              >
                完成
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="mt-4 space-y-2.5">
              {/* 选项 1：GalManager 数据库与封面 */}
              <label
                className={`flex items-start gap-3 rounded-2xl border p-3.5 transition cursor-pointer ${
                  restoreDb
                    ? "border-fuchsia-500/50 bg-fuchsia-500/10"
                    : "border-zinc-800 bg-zinc-900/60 hover:border-zinc-700"
                } ${!manifest.hasDatabase ? "opacity-50 pointer-events-none" : ""}`}
              >
                <input
                  type="checkbox"
                  checked={restoreDb}
                  disabled={!manifest.hasDatabase}
                  onChange={(e) => setRestoreDb(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-fuchsia-500 cursor-pointer"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                    <Database className="h-4 w-4 text-emerald-400" />
                    恢复 GalManager 数据与封面
                  </div>
                  <p className="mt-0.5 text-xs text-zinc-400 leading-relaxed">
                    包含 {manifest.gameCount} 部游戏记录、游玩统计、收藏夹
                    {(manifest.journalEntryCount ?? 0) > 0
                      ? `、${manifest.journalEntryCount} 条游玩履历`
                      : ""}
                    {(manifest.journalImageCount ?? 0) > 0
                      ? `（含 ${manifest.journalImageCount} 张履历截图）`
                      : ""}
                    {manifest.coverCount > 0
                      ? `与 ${manifest.coverCount} 张封面图`
                      : "（不含封面，导入后将自动补全）"}
                    。覆盖前会自动留存本地 <code>.bak</code> 备份，并自动置空本机找不到的旧路径。
                  </p>
                </div>
              </label>

              {/* 选项 2：游戏存档 */}
              <label
                className={`flex items-start gap-3 rounded-2xl border p-3.5 transition cursor-pointer ${
                  restoreSaves
                    ? "border-fuchsia-500/50 bg-fuchsia-500/10"
                    : "border-zinc-800 bg-zinc-900/60 hover:border-zinc-700"
                } ${manifest.saves.length === 0 ? "opacity-50 pointer-events-none" : ""}`}
              >
                <input
                  type="checkbox"
                  checked={restoreSaves}
                  disabled={manifest.saves.length === 0}
                  onChange={(e) => setRestoreSaves(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-fuchsia-500 cursor-pointer"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                      <HardDrive className="h-4 w-4 text-indigo-400" />
                      恢复游戏存档（{manifest.saves.length} 部）
                    </span>
                    {manifest.saves.length > 0 && (
                      <span className="text-[11px] text-zinc-500">
                        约 {formatBytes(totalSaveBytes)}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-zinc-400 leading-relaxed">
                    {manifest.saves.length === 0
                      ? "此备份包中未包含游戏存档文件。"
                      : "位于系统用户目录（AppData / 文档）的存档会自动适配当前电脑用户名；找不到对应盘符的存档将兜底解压到数据目录中。"}
                  </p>
                  {manifest.saves.length > 0 && (
                    <div className="mt-2 max-h-32 overflow-y-auto rounded-xl border border-zinc-800/70 bg-zinc-950/70 px-2.5 py-1.5 space-y-1.5">
                      {manifest.saves.map((s) => (
                        <div key={s.gameId} className="space-y-0.5 text-[11px]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-zinc-300">
                              {s.title}
                            </span>
                            <span className="shrink-0 text-zinc-500">
                              {s.fileCount} 文件 · {formatBytes(s.totalBytes)}
                            </span>
                          </div>
                          {(s.resolvedTargetDir || s.originalSaveDir) && (
                            <div
                              className="truncate font-mono text-[10px] text-zinc-500"
                              title={s.resolvedTargetDir || s.originalSaveDir}
                            >
                              写入位置：{s.resolvedTargetDir || s.originalSaveDir}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </label>
            </div>

            {restoreDb && (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span>
                  恢复数据库将替换当前的游戏库与统计记录（原数据库会备份为{" "}
                  <code>galmanager.db.before-import.bak</code>）。
                </span>
              </div>
            )}

            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={importing}
                onClick={onClose}
                className="rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800 transition disabled:opacity-50 cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                disabled={importing || (!restoreDb && !restoreSaves)}
                onClick={handleConfirmImport}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-5 py-2 text-xs font-medium text-white shadow-lg shadow-fuchsia-500/20 hover:brightness-110 active:scale-[0.98] transition disabled:opacity-50 cursor-pointer"
              >
                {importing ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    正在导入恢复...
                  </>
                ) : (
                  <>
                    <ArchiveRestore className="h-3.5 w-3.5" />
                    开始导入恢复
                  </>
                )}
              </button>
            </div>
          </>
        )}
      </motion.div>
    </motion.div>
  );
}
