import { useEffect, useState, type ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
import { motion } from "motion/react";
import {
  ArrowRight,
  Download,
  ExternalLink,
  Loader2,
  Package,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import { api, openExternalUrl } from "../api";
import { EASE_OUT, SPRING_GENTLE } from "../motion";
import type { UpdateDownloadProgress, UpdateInfo } from "../types";
import { RippleButton } from "./RippleButton";

interface UpdateModalProps {
  updateInfo: UpdateInfo;
  onClose: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatReleaseDate(raw: string): string {
  if (!raw) return "";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw.slice(0, 10);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function renderInlineMarkdown(
  text: string,
  onOpenLink: (url: string) => void
): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRegex =
    /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={key++} className="font-semibold text-zinc-100">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={key++}
          className="rounded bg-zinc-800/90 px-1.5 py-0.5 font-mono text-[11px] text-fuchsia-300"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("[")) {
      const m = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
      if (m) {
        const [, label, href] = m;
        nodes.push(
          <button
            key={key++}
            type="button"
            onClick={() => onOpenLink(href)}
            className="text-fuchsia-300 underline decoration-fuchsia-400/50 underline-offset-2 hover:text-fuchsia-200 cursor-pointer"
          >
            {label}
          </button>
        );
      } else {
        nodes.push(token);
      }
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function ReleaseNotesMarkdown({
  content,
  onOpenLink,
}: {
  content: string;
  onOpenLink: (url: string) => void;
}) {
  const trimmed = content.trim();
  if (!trimmed) {
    return <p className="text-xs text-zinc-500">暂无详细更新说明。</p>;
  }

  const lines = trimmed.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.trim();

    if (!line) {
      i++;
      continue;
    }

    if (/^[-*_]{3,}$/.test(line)) {
      blocks.push(<hr key={key++} className="my-2 border-zinc-800/80" />);
      i++;
      continue;
    }

    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      const level = heading[1].length;
      const cls =
        level <= 2
          ? "text-sm font-semibold text-zinc-100 mt-1"
          : level === 3
            ? "text-[13px] font-semibold text-zinc-100 mt-1"
            : "text-xs font-semibold text-zinc-200 mt-1";
      blocks.push(
        <div key={key++} className={cls}>
          {renderInlineMarkdown(heading[2], onOpenLink)}
        </div>
      );
      i++;
      continue;
    }

    if (line.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      blocks.push(
        <blockquote
          key={key++}
          className="rounded-lg border-l-2 border-fuchsia-400/70 bg-fuchsia-500/8 px-3 py-2 text-[11px] leading-relaxed text-zinc-300 space-y-1"
        >
          {quoteLines.map((ql, idx) => (
            <p key={idx}>{renderInlineMarkdown(ql, onOpenLink)}</p>
          ))}
        </blockquote>
      );
      continue;
    }

    if (/^\s*[-*+]\s+/.test(raw)) {
      const items: { indent: boolean; text: string }[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const m = lines[i].match(/^(\s*)[-*+]\s+(.*)$/);
        if (m) {
          items.push({ indent: m[1].length >= 2, text: m[2] });
        }
        i++;
      }
      blocks.push(
        <ul key={key++} className="space-y-1 text-xs leading-relaxed text-zinc-300">
          {items.map((item, idx) => (
            <li
              key={idx}
              className={`flex items-start gap-2 ${item.indent ? "pl-4 text-zinc-400" : ""}`}
            >
              <span
                className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${
                  item.indent ? "bg-zinc-500" : "bg-fuchsia-400/80"
                }`}
              />
              <span className="min-w-0 flex-1">
                {renderInlineMarkdown(item.text, onOpenLink)}
              </span>
            </li>
          ))}
        </ul>
      );
      continue;
    }

    if (/^\s*\d+\.\s+/.test(raw)) {
      const items: { num: string; text: string }[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const m = lines[i].match(/^\s*(\d+)\.\s+(.*)$/);
        if (m) items.push({ num: m[1], text: m[2] });
        i++;
      }
      blocks.push(
        <ol key={key++} className="space-y-1 text-xs leading-relaxed text-zinc-300">
          {items.map((item, idx) => (
            <li key={idx} className="flex items-start gap-2">
              <span className="font-mono text-[11px] font-semibold text-fuchsia-300/90">
                {item.num}.
              </span>
              <span className="min-w-0 flex-1">
                {renderInlineMarkdown(item.text, onOpenLink)}
              </span>
            </li>
          ))}
        </ol>
      );
      continue;
    }

    blocks.push(
      <p key={key++} className="text-xs leading-relaxed text-zinc-300">
        {renderInlineMarkdown(line, onOpenLink)}
      </p>
    );
    i++;
  }

  return <div className="space-y-2">{blocks}</div>;
}

export function UpdateModal({
  updateInfo,
  onClose,
  onNotify,
}: UpdateModalProps) {
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<UpdateDownloadProgress | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const unlistenPromise = listen<UpdateDownloadProgress>(
      "update-download-progress",
      (ev) => {
        if (!active) return;
        setProgress(ev.payload);
      }
    );
    return () => {
      active = false;
      unlistenPromise.then((fn) => fn());
    };
  }, []);

  async function handleDownloadAndInstall() {
    if (!updateInfo.downloadUrl || !updateInfo.assetName) {
      await handleOpenReleasePage();
      return;
    }
    try {
      const running = await api.getRunningGames();
      if (running.length > 0) {
        const names = running.map((g) => `《${g.title}》`).join("、");
        const msg = `检测到 ${names} 正在运行，请先结束游戏后再执行更新，以免丢失本次游玩时长。`;
        setErrorMsg(msg);
        onNotify(msg, true);
        return;
      }
    } catch {
      // 后端下载入口仍会再次校验运行中游戏
    }
    setDownloading(true);
    setErrorMsg(null);
    setProgress({
      downloaded: 0,
      total: updateInfo.assetSize,
      percent: 0,
      stage: "downloading",
    });

    try {
      await api.downloadAndInstallUpdate({
        downloadUrl: updateInfo.downloadUrl,
        assetName: updateInfo.assetName,
        installMode: updateInfo.installMode,
      });
    } catch (e) {
      const msg = String(e);
      setErrorMsg(msg);
      setDownloading(false);
      onNotify(`自动下载更新失败：${msg}`, true);
    }
  }

  async function handleOpenReleasePage() {
    try {
      await openExternalUrl(updateInfo.releaseUrl);
    } catch (e) {
      onNotify(`打开浏览器失败：${String(e)}`, true);
    }
  }

  const isInstaller = updateInfo.installMode === "installer";
  const pct = Math.max(0, Math.min(100, progress?.percent ?? 0));

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18, ease: EASE_OUT }}
      onClick={() => {
        if (!downloading) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        transition={SPRING_GENTLE}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900 shadow-2xl"
      >
        {/* 顶部标题栏 */}
        <div className="flex items-center justify-between border-b border-zinc-800/80 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-fuchsia-500/20 to-indigo-500/20 text-fuchsia-300 ring-1 ring-fuchsia-500/30">
              <Sparkles className="h-4.5 w-4.5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-semibold text-zinc-100">
                  发现新版本
                </h3>
                {(updateInfo.isPrerelease ||
                  /-(preview|alpha|beta|rc)/i.test(updateInfo.latestVersion)) && (
                  <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                    Preview 预览版
                  </span>
                )}
              </div>
              <p className="text-xs text-zinc-400">
                {updateInfo.releaseName || `GalManager v${updateInfo.latestVersion}`}
                {updateInfo.publishedAt
                  ? ` · ${formatReleaseDate(updateInfo.publishedAt)}`
                  : ""}
              </p>
            </div>
          </div>
          {!downloading && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 transition cursor-pointer"
              title="关闭"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* 主体内容 */}
        <div className="space-y-4 p-5">
          {/* 版本与安装模式信息条 */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800/80 bg-zinc-950/70 px-3.5 py-2.5">
            <div className="flex items-center gap-2 text-xs font-mono">
              <span className="rounded-md bg-zinc-800 px-2 py-0.5 text-zinc-300">
                v{updateInfo.currentVersion}
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-zinc-500" />
              <span className="rounded-md bg-fuchsia-500/20 px-2 py-0.5 font-semibold text-fuchsia-300 ring-1 ring-fuchsia-500/30">
                v{updateInfo.latestVersion}
              </span>
            </div>
            <div className="flex items-center gap-2 text-xs text-zinc-400">
              <Package className="h-3.5 w-3.5 text-indigo-400" />
              <span>{isInstaller ? "安装版（覆盖原路径）" : "绿色便携版（原地替换）"}</span>
              {updateInfo.assetSize ? (
                <span className="font-mono text-zinc-500">
                  · {formatBytes(updateInfo.assetSize)}
                </span>
              ) : null}
            </div>
          </div>

          {/* 更新日志 */}
          <div>
            <div className="mb-1.5 text-xs font-medium text-zinc-400">
              更新说明
            </div>
            <div className="max-h-52 overflow-y-auto rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3.5">
              <ReleaseNotesMarkdown
                content={updateInfo.releaseNotes}
                onOpenLink={(href) =>
                  openExternalUrl(href).catch((e) =>
                    onNotify(`打开链接失败：${String(e)}`, true)
                  )
                }
              />
            </div>
          </div>

          {/* 下载进度条 */}
          {downloading && (
            <div className="space-y-2 rounded-xl border border-fuchsia-500/25 bg-fuchsia-500/5 p-3.5">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-medium text-fuchsia-200">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {progress?.stage === "applying"
                    ? isInstaller
                      ? "下载完成，正在启动安装向导..."
                      : "下载完成，正在自动替换并重启..."
                    : `正在下载 ${updateInfo.assetName ?? "更新包"}...`}
                </span>
                <span className="font-mono text-zinc-400 tabular-nums">
                  {progress?.total
                    ? `${formatBytes(progress.downloaded)} / ${formatBytes(progress.total)} (${pct.toFixed(0)}%)`
                    : formatBytes(progress?.downloaded)}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-fuchsia-500 to-indigo-500 transition-all duration-200"
                  style={{ width: `${Math.max(4, pct)}%` }}
                />
              </div>
            </div>
          )}

          {/* 错误提示 */}
          {errorMsg && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          <p className="text-[11px] text-zinc-500">
            更新过程不会影响你的游戏库、游玩记录与封面数据；若直连 GitHub 较慢，可点击下方按钮在浏览器中下载。
          </p>
        </div>

        {/* 底部操作按钮 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/80 bg-zinc-950/40 px-5 py-3.5">
          <button
            type="button"
            onClick={handleOpenReleasePage}
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800 transition cursor-pointer"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            浏览器打开 Release
          </button>

          <div className="flex items-center gap-2">
            {!downloading && (
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl px-3.5 py-2 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 transition cursor-pointer"
              >
                稍后再说
              </button>
            )}
            <RippleButton
              type="button"
              disabled={downloading}
              onClick={handleDownloadAndInstall}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-4 py-2 text-xs font-medium text-white shadow-lg shadow-fuchsia-500/20 hover:brightness-110 active:scale-[0.98] transition disabled:opacity-60 cursor-pointer"
            >
              <span className="relative z-10 inline-flex items-center gap-1.5">
                {downloading ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                {downloading
                  ? progress?.stage === "applying"
                    ? "正在应用更新..."
                    : "下载中..."
                  : updateInfo.downloadUrl
                    ? "立即下载并更新"
                    : "前往下载"}
              </span>
            </RippleButton>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
