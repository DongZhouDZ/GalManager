import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowUpCircle,
  BarChart3,
  BookMarked,
  Camera,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  FolderHeart,
  Home,
  Library,
  PauseCircle,
  Pencil,
  Play,
  Plus,
  Settings,
  Square,
  Trash2,
} from "lucide-react";
import appLogo from "../assets/logo.png";
import { EASE_OUT, formatElapsedHMS } from "../motion";
import type {
  Collection,
  Game,
  NavSection,
  RunningGameInfo,
  UpdateInfo,
} from "../types";
import { RippleButton, useRipple } from "./RippleButton";

interface SidebarProps {
  activeNav: NavSection;
  activeCollectionId: string | null;
  collections: Collection[];
  onSelectNav: (nav: NavSection) => void;
  onSelectCollection: (id: string) => void;
  onCreateCollection: () => void;
  onRenameCollection: (col: Collection) => void;
  onDeleteCollection: (col: Collection) => void;
  games: Game[];
  journalCount: number;
  runningGames: RunningGameInfo[];
  nsfwBlur: boolean;
  onToggleNsfwBlur: () => void;
  onSelectGame: (gameId: string) => void;
  onStopGame: (gameId: string) => void;
  availableUpdate?: UpdateInfo | null;
  onOpenUpdateModal?: () => void;
}

const NAV_ACTIVE_CLS =
  "border-fuchsia-500/30 bg-gradient-to-r from-fuchsia-500/20 to-indigo-500/15 text-fuchsia-200 font-medium shadow-[0_0_16px_-4px_rgba(217,70,239,0.28)]";
const NAV_IDLE_CLS =
  "border-transparent text-zinc-400 hover:bg-zinc-900/90 hover:text-zinc-200";

function CollectionNavItem({
  col,
  active,
  onSelect,
  onRename,
  onDelete,
}: {
  col: Collection;
  active: boolean;
  onSelect: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  const { triggerRipple, handleMouseMove, handleMouseLeave, rippleLayer } =
    useRipple();
  return (
    <div
      onPointerDown={triggerRipple}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className={`group relative overflow-hidden flex items-center justify-between rounded-xl border px-3 py-2 text-sm transition-all duration-200 active:scale-[0.99] ${
        active ? NAV_ACTIVE_CLS : NAV_IDLE_CLS
      }`}
    >
      {rippleLayer}
      <button
        onClick={onSelect}
        className="relative z-10 flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
      >
        <motion.span
          animate={active ? { scale: [1, 1.18, 1] } : { scale: 1 }}
          transition={{ duration: 0.24, ease: EASE_OUT }}
          className="inline-flex shrink-0"
        >
          <FolderHeart
            className={`h-4 w-4 transition-colors duration-200 ${
              active ? "text-fuchsia-400" : "text-zinc-500"
            }`}
          />
        </motion.span>
        <span className="truncate">{col.name}</span>
      </button>

      <div className="relative z-10 ml-1 flex items-center gap-1">
        <button
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onRename();
          }}
          className="hidden rounded p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 group-hover:inline-flex cursor-pointer"
          title="重命名收藏夹"
        >
          <Pencil className="h-3 w-3" />
        </button>
        <button
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onDelete();
          }}
          className="hidden rounded p-0.5 text-zinc-500 hover:bg-rose-500/20 hover:text-rose-300 group-hover:inline-flex cursor-pointer"
          title="删除收藏夹"
        >
          <Trash2 className="h-3 w-3" />
        </button>
        <span
          className={`rounded-full px-2 py-0.5 text-xs group-hover:hidden transition-colors duration-200 ${
            active
              ? "bg-fuchsia-500/25 text-fuchsia-200"
              : "bg-zinc-900 text-zinc-500"
          }`}
        >
          {col.gameIds.length}
        </span>
      </div>
    </div>
  );
}

export function Sidebar({
  activeNav,
  activeCollectionId,
  collections,
  onSelectNav,
  onSelectCollection,
  onCreateCollection,
  onRenameCollection,
  onDeleteCollection,
  games,
  journalCount,
  runningGames,
  nsfwBlur,
  onToggleNsfwBlur,
  onSelectGame,
  onStopGame,
  availableUpdate,
  onOpenUpdateModal,
}: SidebarProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (runningGames.length === 0) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [runningGames.length]);

  const counts = {
    all: games.length,
    playing: games.filter((g) => g.status === "playing").length,
    completed: games.filter((g) => g.status === "completed").length,
    unplayed: games.filter((g) => g.status === "unplayed").length,
    shelved: games.filter((g) => g.status === "shelved").length,
  };

  const libraryItems: {
    id: NavSection;
    label: string;
    icon: typeof Library;
    count: number;
  }[] = [
    { id: "all", label: "全部游戏", icon: Library, count: counts.all },
    { id: "playing", label: "正在游玩", icon: Play, count: counts.playing },
    { id: "completed", label: "已通关", icon: CheckCircle2, count: counts.completed },
    { id: "unplayed", label: "未开始", icon: BookMarked, count: counts.unplayed },
    { id: "shelved", label: "已搁置", icon: PauseCircle, count: counts.shelved },
  ];

  const isHomeActive = activeNav === "home" && !activeCollectionId;
  const isJournalActive = activeNav === "journal" && !activeCollectionId;
  const isStatsActive = activeNav === "stats" && !activeCollectionId;
  const isSettingsActive = activeNav === "settings" && !activeCollectionId;

  return (
    <aside className="flex h-full w-60 shrink-0 flex-col border-r border-zinc-800/80 bg-zinc-950/90 backdrop-blur-xl select-none">
      {/* 顶部品牌 */}
      <div className="flex items-center gap-3 px-5 py-5">
        <img
          src={appLogo}
          alt="GalManager"
          className="h-9 w-9 shrink-0 rounded-xl shadow-lg shadow-black/30"
        />
        <div>
          <h1 className="text-base font-semibold tracking-tight text-zinc-100">
            GalManager
          </h1>
          <p className="text-[11px] text-zinc-500">视觉小说库管理器</p>
        </div>
      </div>

      {/* 导航菜单 */}
      <div className="flex-1 overflow-y-auto px-3 py-2 space-y-6">
        <div>
          <RippleButton
            onClick={() => onSelectNav("home")}
            className={`mb-4 flex w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-sm transition-all duration-200 active:scale-[0.98] cursor-pointer ${
              isHomeActive ? NAV_ACTIVE_CLS : NAV_IDLE_CLS
            }`}
          >
            <motion.span
              animate={isHomeActive ? { scale: [1, 1.18, 1] } : { scale: 1 }}
              transition={{ duration: 0.24, ease: EASE_OUT }}
              className="relative z-10 inline-flex"
            >
              <Home
                className={`h-4 w-4 transition-colors duration-200 ${
                  isHomeActive ? "text-fuchsia-400" : "text-zinc-500"
                }`}
              />
            </motion.span>
            <span className="relative z-10">主页</span>
          </RippleButton>

          <div className="px-2.5 mb-2 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
            游戏库
          </div>
          <nav className="space-y-1">
            {libraryItems.map((item) => {
              const Icon = item.icon;
              const active = activeNav === item.id && !activeCollectionId;
              return (
                <RippleButton
                  key={item.id}
                  onClick={() => onSelectNav(item.id)}
                  className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-sm transition-all duration-200 active:scale-[0.98] cursor-pointer ${
                    active ? NAV_ACTIVE_CLS : NAV_IDLE_CLS
                  }`}
                >
                  <span className="relative z-10 flex items-center gap-2.5">
                    <motion.span
                      animate={active ? { scale: [1, 1.18, 1] } : { scale: 1 }}
                      transition={{ duration: 0.24, ease: EASE_OUT }}
                      className="inline-flex"
                    >
                      <Icon
                        className={`h-4 w-4 transition-colors duration-200 ${
                          active ? "text-fuchsia-400" : "text-zinc-500"
                        }`}
                      />
                    </motion.span>
                    {item.label}
                  </span>
                  <span
                    className={`relative z-10 rounded-full px-2 py-0.5 text-xs transition-colors duration-200 ${
                      active
                        ? "bg-fuchsia-500/25 text-fuchsia-200"
                        : "bg-zinc-900 text-zinc-500"
                    }`}
                  >
                    {item.count}
                  </span>
                </RippleButton>
              );
            })}
          </nav>
        </div>

        {/* 自定义收藏夹 */}
        <div>
          <div className="mb-2 flex items-center justify-between px-2.5">
            <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
              收藏夹
            </span>
            <button
              onClick={onCreateCollection}
              className="rounded-md p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-fuchsia-300 transition active:scale-95 cursor-pointer"
              title="新建收藏夹"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>

          {collections.length > 0 && (
            <nav className="space-y-1">
              {collections.map((col) => (
                <CollectionNavItem
                  key={col.id}
                  col={col}
                  active={activeCollectionId === col.id}
                  onSelect={() => onSelectCollection(col.id)}
                  onRename={() => onRenameCollection(col)}
                  onDelete={() => onDeleteCollection(col)}
                />
              ))}
            </nav>
          )}
        </div>

        <div>
          <div className="px-2.5 mb-2 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
            工具与偏好
          </div>
          <nav className="space-y-1">
            <RippleButton
              onClick={() => onSelectNav("journal")}
              className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-sm transition-all duration-200 active:scale-[0.98] cursor-pointer ${
                isJournalActive ? NAV_ACTIVE_CLS : NAV_IDLE_CLS
              }`}
            >
              <span className="relative z-10 flex items-center gap-2.5">
                <motion.span
                  animate={isJournalActive ? { scale: [1, 1.18, 1] } : { scale: 1 }}
                  transition={{ duration: 0.24, ease: EASE_OUT }}
                  className="inline-flex"
                >
                  <Camera
                    className={`h-4 w-4 transition-colors duration-200 ${
                      isJournalActive ? "text-fuchsia-400" : "text-zinc-500"
                    }`}
                  />
                </motion.span>
                游玩履历
              </span>
              <span
                className={`relative z-10 rounded-full px-2 py-0.5 text-xs transition-colors duration-200 ${
                  isJournalActive
                    ? "bg-fuchsia-500/25 text-fuchsia-200"
                    : "bg-zinc-900 text-zinc-500"
                }`}
              >
                {journalCount}
              </span>
            </RippleButton>
            <RippleButton
              onClick={() => onSelectNav("stats")}
              className={`flex w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-sm transition-all duration-200 active:scale-[0.98] cursor-pointer ${
                isStatsActive ? NAV_ACTIVE_CLS : NAV_IDLE_CLS
              }`}
            >
              <motion.span
                animate={isStatsActive ? { scale: [1, 1.18, 1] } : { scale: 1 }}
                transition={{ duration: 0.24, ease: EASE_OUT }}
                className="relative z-10 inline-flex"
              >
                <BarChart3
                  className={`h-4 w-4 transition-colors duration-200 ${
                    isStatsActive ? "text-fuchsia-400" : "text-zinc-500"
                  }`}
                />
              </motion.span>
              <span className="relative z-10">统计总览</span>
            </RippleButton>
            <RippleButton
              onClick={() => onSelectNav("settings")}
              className={`flex w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-sm transition-all duration-200 active:scale-[0.98] cursor-pointer ${
                isSettingsActive ? NAV_ACTIVE_CLS : NAV_IDLE_CLS
              }`}
            >
              <motion.span
                animate={isSettingsActive ? { scale: [1, 1.18, 1] } : { scale: 1 }}
                transition={{ duration: 0.24, ease: EASE_OUT }}
                className="relative z-10 inline-flex"
              >
                <Settings
                  className={`h-4 w-4 transition-colors duration-200 ${
                    isSettingsActive ? "text-fuchsia-400" : "text-zinc-500"
                  }`}
                />
              </motion.span>
              <span className="relative z-10">系统设置</span>
            </RippleButton>
          </nav>
        </div>

        {/* 正在运行提示（带实时跳动计时器） */}
        <AnimatePresence>
          {runningGames.length > 0 && (
            <motion.div
              initial={{ opacity: 0, y: 8, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.97 }}
              transition={{ duration: 0.2, ease: EASE_OUT }}
              className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 space-y-2"
            >
              <div className="flex items-center gap-2 text-xs font-medium text-emerald-300">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
                </span>
                正在游玩中（自动计时）
              </div>
              {runningGames.map((rg) => (
                <div
                  key={rg.gameId}
                  className="flex items-center gap-1.5 rounded-lg bg-emerald-950/60 px-2 py-1.5"
                >
                  <button
                    onClick={() => onSelectGame(rg.gameId)}
                    className="flex min-w-0 flex-1 flex-col text-left text-xs text-emerald-100 hover:text-white transition cursor-pointer"
                  >
                    <span className="truncate font-medium">{rg.title}</span>
                    <span className="mt-0.5 inline-flex items-center gap-1 font-mono text-[10px] text-emerald-300/90 tabular-nums">
                      <Clock className="h-2.5 w-2.5 shrink-0" />
                      {formatElapsedHMS(rg.startedAt, nowMs)}
                    </span>
                  </button>
                  <button
                    onClick={() => onStopGame(rg.gameId)}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-rose-500/20 text-rose-300 hover:bg-rose-600 hover:text-white transition active:scale-95 cursor-pointer"
                    title="停止游戏"
                  >
                    <Square className="h-3 w-3 fill-current" />
                  </button>
                </div>
              ))}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* 底部：发现新版本提示 + 隐私保护开关 */}
      <div className="border-t border-zinc-800/80 p-3 space-y-2">
        <AnimatePresence>
          {availableUpdate?.hasUpdate && onOpenUpdateModal && (
            <motion.div
              initial={{ opacity: 0, y: 6, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.97 }}
              transition={{ duration: 0.2, ease: EASE_OUT }}
            >
              <RippleButton
                onClick={onOpenUpdateModal}
                className="flex w-full items-center justify-between rounded-xl border border-fuchsia-500/35 bg-gradient-to-r from-fuchsia-500/15 to-indigo-500/15 px-3 py-2 text-xs font-medium text-fuchsia-200 shadow-[0_0_16px_-4px_rgba(217,70,239,0.3)] hover:from-fuchsia-500/25 hover:to-indigo-500/25 active:scale-[0.98] transition cursor-pointer"
                title={`点击查看 v${availableUpdate.latestVersion} 更新详情`}
              >
                <span className="relative z-10 flex items-center gap-2">
                  <ArrowUpCircle className="h-4 w-4 text-fuchsia-400" />
                  发现新版本
                </span>
                <span className="relative z-10 rounded-full bg-fuchsia-500/25 px-2 py-0.5 font-mono text-[10px] font-semibold text-fuchsia-200">
                  v{availableUpdate.latestVersion}
                </span>
              </RippleButton>
            </motion.div>
          )}
        </AnimatePresence>

        <RippleButton
          onClick={onToggleNsfwBlur}
          className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-xs font-medium transition-all duration-200 cursor-pointer border active:scale-[0.98] ${
            nsfwBlur
              ? "border-fuchsia-500/30 bg-fuchsia-500/10 text-fuchsia-200 shadow-[0_0_14px_-4px_rgba(217,70,239,0.25)]"
              : "border-zinc-800 bg-zinc-900/70 text-zinc-400 hover:text-zinc-200"
          }`}
          title="开启后将自动模糊标记为 NSFW 的封面图"
        >
          <span className="relative z-10 flex items-center gap-2">
            {nsfwBlur ? (
              <EyeOff className="h-4 w-4 text-fuchsia-400" />
            ) : (
              <Eye className="h-4 w-4" />
            )}
            NSFW 封面模糊
          </span>
          <span className="relative z-10 text-[11px] opacity-80">
            {nsfwBlur ? "已开启" : "已关闭"}
          </span>
        </RippleButton>
      </div>
    </aside>
  );
}
