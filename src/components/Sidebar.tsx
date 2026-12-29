import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowUpCircle,
  Bookmark,
  ChartNoAxesColumn,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  FolderClosed,
  House,
  LibraryBig,
  NotebookText,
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

const NAV_ACTIVE_CLS = "nav-current border-transparent";
const NAV_IDLE_CLS =
  "border-transparent text-secondary hover:bg-line/55 hover:text-heading";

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
  return (
    <div
      className={`group relative overflow-hidden flex items-center justify-between rounded-control border px-3 py-2 text-sm transition-all duration-200 active:scale-[0.99] ${
        active ? NAV_ACTIVE_CLS : NAV_IDLE_CLS
      }`}
    >
      <button
        onClick={onSelect}
        className="relative z-10 flex min-w-0 flex-1 items-center gap-2.5 text-left cursor-pointer"
      >
        <motion.span
          animate={active ? { scale: [1, 1.08, 1] } : { scale: 1 }}
          transition={{ duration: 0.24, ease: EASE_OUT }}
          className="inline-flex shrink-0"
        >
          <FolderClosed
            className={`h-4 w-4 transition-colors duration-200 ${
              active ? "text-link" : "text-muted"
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
          className="hidden rounded p-0.5 text-muted hover:bg-line hover:text-heading group-hover:inline-flex cursor-pointer"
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
          className="hidden rounded p-0.5 text-muted hover:bg-rose-500/20 hover:text-danger group-hover:inline-flex cursor-pointer"
          title="删除收藏夹"
        >
          <Trash2 className="h-3 w-3" />
        </button>
        <span
          className={`tabular-nums px-2 py-0.5 text-xs group-hover:hidden transition-colors duration-200 ${
            active
              ? "text-highlight"
              : "text-muted"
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
    icon: typeof LibraryBig;
    count: number;
  }[] = [
    { id: "all", label: "全部游戏", icon: LibraryBig, count: counts.all },
    { id: "playing", label: "正在游玩", icon: Play, count: counts.playing },
    { id: "completed", label: "已通关", icon: CheckCircle2, count: counts.completed },
    { id: "unplayed", label: "未开始", icon: Bookmark, count: counts.unplayed },
    { id: "shelved", label: "已搁置", icon: PauseCircle, count: counts.shelved },
  ];

  const isHomeActive = activeNav === "home" && !activeCollectionId;
  const isJournalActive = activeNav === "journal" && !activeCollectionId;
  const isStatsActive = activeNav === "stats" && !activeCollectionId;
  const isSettingsActive = activeNav === "settings" && !activeCollectionId;

  return (
    <aside className="flex h-full w-60 shrink-0 flex-col border-r border-line/80 bg-surface/35 select-none">
      {/* 顶部品牌 */}
      <div className="flex items-center gap-3 px-5 py-5">
        <img
          src={appLogo}
          alt="GalManager"
          className="h-9 w-9 shrink-0 rounded-xl shadow-card"
        />
        <div>
          <h1 className="text-base font-semibold tracking-tight text-ink">
            GalManager
          </h1>
          <p className="text-[11px] text-muted">视觉小说库管理器</p>
        </div>
      </div>

      {/* 导航菜单 */}
      <div className="flex-1 overflow-y-auto px-3 py-2 space-y-6">
        <div>
          <button
            onClick={() => onSelectNav("home")}
            className={`relative overflow-hidden mb-4 flex w-full items-center gap-2.5 rounded-control border px-3 py-2 text-sm transition-all duration-200 active:scale-[0.98] cursor-pointer ${
              isHomeActive ? NAV_ACTIVE_CLS : NAV_IDLE_CLS
            }`}
          >
            <motion.span
              animate={isHomeActive ? { scale: [1, 1.08, 1] } : { scale: 1 }}
              transition={{ duration: 0.24, ease: EASE_OUT }}
              className="relative z-10 inline-flex"
            >
              <House
                className={`h-4 w-4 transition-colors duration-200 ${
                  isHomeActive ? "text-link" : "text-muted"
                }`}
              />
            </motion.span>
            <span className="relative z-10">主页</span>
          </button>

          <div className="px-2.5 mb-2 text-[11px] font-medium tracking-widest text-muted">
            游戏库
          </div>
          <nav className="space-y-1">
            {libraryItems.map((item) => {
              const Icon = item.icon;
              const active = activeNav === item.id && !activeCollectionId;
              return (
                <button
                  key={item.id}
                  onClick={() => onSelectNav(item.id)}
                  className={`relative overflow-hidden flex w-full items-center justify-between rounded-control border px-3 py-2 text-sm transition-all duration-200 active:scale-[0.98] cursor-pointer ${
                    active ? NAV_ACTIVE_CLS : NAV_IDLE_CLS
                  }`}
                >
                  <span className="relative z-10 flex items-center gap-2.5">
                    <motion.span
                      animate={active ? { scale: [1, 1.08, 1] } : { scale: 1 }}
                      transition={{ duration: 0.24, ease: EASE_OUT }}
                      className="inline-flex"
                    >
                      <Icon
                        className={`h-4 w-4 transition-colors duration-200 ${
                          active ? "text-link" : "text-muted"
                        }`}
                      />
                    </motion.span>
                    {item.label}
                  </span>
                  <span
                    className={`relative z-10 tabular-nums px-2 py-0.5 text-xs transition-colors duration-200 ${
                      active
                        ? "text-highlight"
                        : "text-muted"
                    }`}
                  >
                    {item.count}
                  </span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* 自定义收藏夹 */}
        <div>
          <div className="mb-2 flex items-center justify-between px-2.5">
            <span className="text-[11px] font-medium tracking-widest text-muted">
              收藏夹
            </span>
            <button
              onClick={onCreateCollection}
              className="rounded-md p-0.5 text-muted hover:bg-line hover:text-highlight transition active:scale-95 cursor-pointer"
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
          <div className="px-2.5 mb-2 text-[11px] font-medium tracking-widest text-muted">
            工具与偏好
          </div>
          <nav className="space-y-1">
            <button
              onClick={() => onSelectNav("journal")}
              className={`relative overflow-hidden flex w-full items-center justify-between rounded-control border px-3 py-2 text-sm transition-all duration-200 active:scale-[0.98] cursor-pointer ${
                isJournalActive ? NAV_ACTIVE_CLS : NAV_IDLE_CLS
              }`}
            >
              <span className="relative z-10 flex items-center gap-2.5">
                <motion.span
                  animate={isJournalActive ? { scale: [1, 1.08, 1] } : { scale: 1 }}
                  transition={{ duration: 0.24, ease: EASE_OUT }}
                  className="inline-flex"
                >
                  <NotebookText
                    className={`h-4 w-4 transition-colors duration-200 ${
                      isJournalActive ? "text-link" : "text-muted"
                    }`}
                  />
                </motion.span>
                游玩履历
              </span>
              <span
                className={`relative z-10 tabular-nums px-2 py-0.5 text-xs transition-colors duration-200 ${
                  isJournalActive
                    ? "text-highlight"
                    : "text-muted"
                }`}
              >
                {journalCount}
              </span>
            </button>
            <button
              onClick={() => onSelectNav("stats")}
              className={`relative overflow-hidden flex w-full items-center gap-2.5 rounded-control border px-3 py-2 text-sm transition-all duration-200 active:scale-[0.98] cursor-pointer ${
                isStatsActive ? NAV_ACTIVE_CLS : NAV_IDLE_CLS
              }`}
            >
              <motion.span
                animate={isStatsActive ? { scale: [1, 1.08, 1] } : { scale: 1 }}
                transition={{ duration: 0.24, ease: EASE_OUT }}
                className="relative z-10 inline-flex"
              >
                <ChartNoAxesColumn
                  className={`h-4 w-4 transition-colors duration-200 ${
                    isStatsActive ? "text-link" : "text-muted"
                  }`}
                />
              </motion.span>
              <span className="relative z-10">统计总览</span>
            </button>
            <button
              onClick={() => onSelectNav("settings")}
              className={`relative overflow-hidden flex w-full items-center gap-2.5 rounded-control border px-3 py-2 text-sm transition-all duration-200 active:scale-[0.98] cursor-pointer ${
                isSettingsActive ? NAV_ACTIVE_CLS : NAV_IDLE_CLS
              }`}
            >
              <motion.span
                animate={isSettingsActive ? { scale: [1, 1.08, 1] } : { scale: 1 }}
                transition={{ duration: 0.24, ease: EASE_OUT }}
                className="relative z-10 inline-flex"
              >
                <Settings
                  className={`h-4 w-4 transition-colors duration-200 ${
                    isSettingsActive ? "text-link" : "text-muted"
                  }`}
                />
              </motion.span>
              <span className="relative z-10">系统设置</span>
            </button>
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
              <div className="flex items-center gap-2 text-xs font-medium text-success">
                <span className="relative flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
                </span>
                正在游玩中（自动计时）
              </div>
              {runningGames.map((rg) => (
                <div
                  key={rg.gameId}
                  className="flex items-center gap-1.5 rounded-lg bg-surface/80 px-2 py-1.5"
                >
                  <button
                    onClick={() => onSelectGame(rg.gameId)}
                    className="flex min-w-0 flex-1 flex-col text-left text-xs text-ink hover:text-link transition cursor-pointer"
                  >
                    <span className="truncate font-medium">{rg.title}</span>
                    <span className="mt-0.5 inline-flex items-center gap-1 font-mono text-[10px] text-success/90 tabular-nums">
                      <Clock className="h-2.5 w-2.5 shrink-0" />
                      {formatElapsedHMS(rg.startedAt, nowMs)}
                    </span>
                  </button>
                  <button
                    onClick={() => onStopGame(rg.gameId)}
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-rose-500/20 text-danger hover:bg-rose-600 hover:text-white transition active:scale-95 cursor-pointer"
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
      <div className="border-t border-line/80 p-3 space-y-2">
        <AnimatePresence>
          {availableUpdate?.hasUpdate && onOpenUpdateModal && (
            <motion.div
              initial={{ opacity: 0, y: 6, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.97 }}
              transition={{ duration: 0.2, ease: EASE_OUT }}
            >
              <button
                onClick={onOpenUpdateModal}
                className="relative overflow-hidden flex w-full items-center justify-between rounded-control border border-accent/35 bg-accent/10 px-3 py-2 text-xs font-medium text-selected hover:bg-accent/20 active:scale-[0.98] transition cursor-pointer"
                title={`点击查看 v${availableUpdate.latestVersion} 更新详情`}
              >
                <span className="relative z-10 flex items-center gap-2">
                  <ArrowUpCircle className="h-4 w-4 text-link" />
                  发现新版本
                </span>
                <span className="relative z-10 rounded-full bg-accent/25 px-2 py-0.5 font-mono text-[10px] font-semibold text-selected">
                  v{availableUpdate.latestVersion}
                </span>
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        <button
          onClick={onToggleNsfwBlur}
          className={`relative overflow-hidden flex w-full items-center justify-between rounded-control px-3 py-2.5 text-xs font-medium transition-all duration-200 cursor-pointer border active:scale-[0.98] ${
            nsfwBlur
              ? "border-accent/30 bg-accent/10 text-selected"
              : "border-line bg-surface/70 text-secondary hover:text-heading"
          }`}
          title="开启后将自动模糊标记为 NSFW 的封面图"
        >
          <span className="relative z-10 flex items-center gap-2">
            {nsfwBlur ? (
              <EyeOff className="h-4 w-4 text-link" />
            ) : (
              <Eye className="h-4 w-4" />
            )}
            NSFW 封面模糊
          </span>
          <span className="relative z-10 text-[11px] opacity-80">
            {nsfwBlur ? "已开启" : "已关闭"}
          </span>
        </button>
      </div>
    </aside>
  );
}
