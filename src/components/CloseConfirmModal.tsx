import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { AlertTriangle, Check, Minimize2, Power, X } from "lucide-react";
import { EASE_OUT, SPRING_GENTLE } from "../motion";
import type { RunningGameInfo } from "../types";

export type CloseModalMode = "ask" | "running-exit";

interface CloseConfirmModalProps {
  mode: CloseModalMode;
  runningGames: RunningGameInfo[];
  onMinimizeToTray: (remember: boolean) => void;
  onExitApp: (remember: boolean) => void;
  onCancel: () => void;
}

export function CloseConfirmModal({
  mode,
  runningGames,
  onMinimizeToTray,
  onExitApp,
  onCancel,
}: CloseConfirmModalProps) {
  const [choice, setChoice] = useState<"tray" | "exit">("tray");
  const [dontAskAgain, setDontAskAgain] = useState(false);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onCancel]);

  const hasRunning = runningGames.length > 0;
  const runningTitles = runningGames
    .slice(0, 2)
    .map((r) => `「${r.title}」`)
    .join("、");
  const extraCount = runningGames.length > 2 ? ` 等 ${runningGames.length} 部作品` : "";

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16, ease: EASE_OUT }}
      onClick={onCancel}
      className="fixed inset-0 z-[130] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 6 }}
        transition={SPRING_GENTLE}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-3xl border border-zinc-800 bg-zinc-950 p-6 shadow-2xl shadow-black/80"
      >
        {mode === "running-exit" ? (
          <>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-amber-500/35 bg-amber-500/15 text-amber-400">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-zinc-100">
                    游戏正在运行中
                  </h3>
                  <p className="text-xs text-zinc-500">
                    确认要现在退出 GalManager 吗？
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onCancel}
                className="rounded-lg p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 transition cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 rounded-2xl border border-amber-500/25 bg-amber-500/10 p-3.5 text-xs leading-relaxed text-zinc-200">
              当前正在统计{" "}
              <span className="font-semibold text-amber-300">
                {runningTitles}
                {extraCount}
              </span>{" "}
              的游玩时长。直接退出将中断本次时长记录（不会关闭正在运行的游戏），建议最小化到系统托盘继续后台计时。
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={onCancel}
                className="rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800 transition cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => onExitApp(false)}
                className="rounded-xl border border-rose-500/35 bg-rose-500/15 px-4 py-2 text-xs font-medium text-rose-300 hover:bg-rose-600 hover:text-white transition cursor-pointer"
              >
                仍要退出
              </button>
              <button
                type="button"
                onClick={() => onMinimizeToTray(false)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-4 py-2 text-xs font-medium text-white shadow-lg shadow-fuchsia-500/20 hover:brightness-110 active:scale-[0.98] transition cursor-pointer"
              >
                <Minimize2 className="h-3.5 w-3.5" />
                最小化到托盘
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-fuchsia-500/30 bg-fuchsia-500/15 text-fuchsia-400">
                  <Power className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-zinc-100">
                    关闭主窗口时
                  </h3>
                  <p className="text-xs text-zinc-500">
                    选择点击关闭按钮后的默认行为，之后可随时在设置页更改
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onCancel}
                className="rounded-lg p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 transition cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-2.5">
              <button
                type="button"
                onClick={() => setChoice("tray")}
                className={`flex w-full items-start justify-between gap-3 rounded-2xl border p-3.5 text-left transition cursor-pointer ${
                  choice === "tray"
                    ? "border-fuchsia-500 bg-fuchsia-500/10 ring-1 ring-fuchsia-500/40"
                    : "border-zinc-800 bg-zinc-900/60 hover:border-zinc-700"
                }`}
              >
                <div className="flex items-start gap-3">
                  <div
                    className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border ${
                      choice === "tray"
                        ? "border-fuchsia-500/40 bg-fuchsia-500/20 text-fuchsia-300"
                        : "border-zinc-800 bg-zinc-900 text-zinc-400"
                    }`}
                  >
                    <Minimize2 className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                      最小化到系统托盘
                      <span className="rounded-full bg-fuchsia-500/20 px-2 py-0.5 text-[10px] font-medium text-fuchsia-300">
                        推荐
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-zinc-400">
                      隐藏到右下角托盘继续后台运行，保持游戏时长统计，点击托盘图标可随时恢复
                    </p>
                  </div>
                </div>
                <span
                  className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition ${
                    choice === "tray"
                      ? "border-fuchsia-500 bg-fuchsia-500 text-white"
                      : "border-zinc-700 bg-zinc-900"
                  }`}
                >
                  {choice === "tray" && <Check className="h-3 w-3 stroke-[3]" />}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setChoice("exit")}
                className={`flex w-full items-start justify-between gap-3 rounded-2xl border p-3.5 text-left transition cursor-pointer ${
                  choice === "exit"
                    ? "border-fuchsia-500 bg-fuchsia-500/10 ring-1 ring-fuchsia-500/40"
                    : "border-zinc-800 bg-zinc-900/60 hover:border-zinc-700"
                }`}
              >
                <div className="flex items-start gap-3">
                  <div
                    className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border ${
                      choice === "exit"
                        ? "border-rose-500/40 bg-rose-500/20 text-rose-300"
                        : "border-zinc-800 bg-zinc-900 text-zinc-400"
                    }`}
                  >
                    <Power className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="text-sm font-semibold text-zinc-100">
                      直接退出程序
                    </div>
                    <p className="mt-0.5 text-xs text-zinc-400">
                      完全退出 GalManager 并停止后台运行（若游戏正在运行会提前提醒）
                    </p>
                  </div>
                </div>
                <span
                  className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition ${
                    choice === "exit"
                      ? "border-fuchsia-500 bg-fuchsia-500 text-white"
                      : "border-zinc-700 bg-zinc-900"
                  }`}
                >
                  {choice === "exit" && <Check className="h-3 w-3 stroke-[3]" />}
                </span>
              </button>
            </div>

            {hasRunning && choice === "exit" && (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                <span>
                  当前正在运行 {runningTitles}
                  {extraCount}，直接退出将中断本次游玩时长统计。
                </span>
              </div>
            )}

            <div className="mt-5 flex items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-zinc-300 select-none cursor-pointer">
                <input
                  type="checkbox"
                  checked={dontAskAgain}
                  onChange={(e) => setDontAskAgain(e.target.checked)}
                  className="h-4 w-4 accent-fuchsia-500 cursor-pointer"
                />
                <span>不再提醒</span>
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onCancel}
                  className="rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800 transition cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (choice === "tray") {
                      onMinimizeToTray(dontAskAgain);
                    } else {
                      onExitApp(dontAskAgain);
                    }
                  }}
                  className={`rounded-xl px-5 py-2 text-xs font-medium text-white shadow-lg transition hover:brightness-110 active:scale-[0.98] cursor-pointer ${
                    choice === "exit" && hasRunning
                      ? "bg-rose-600 shadow-rose-600/25"
                      : "bg-gradient-to-r from-fuchsia-500 to-indigo-500 shadow-fuchsia-500/20"
                  }`}
                >
                  {choice === "tray"
                    ? "最小化到托盘"
                    : hasRunning
                      ? "仍要退出"
                      : "确认退出"}
                </button>
              </div>
            </div>
          </>
        )}
      </motion.div>
    </motion.div>
  );
}
