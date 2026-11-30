import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Check,
  CheckSquare,
  ChevronRight,
  ExternalLink,
  EyeOff,
  FolderHeart,
  FolderMinus,
  FolderOpen,
  Globe,
  HardDrive,
  Image as ImageIcon,
  Maximize2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Square,
  Tag,
  Trash2,
} from "lucide-react";
import { POPOVER_TRANSITION } from "../motion";
import { STATUS_META, type Collection, type Game, type GameStatus } from "../types";

export interface ContextMenuState {
  game: Game;
  x: number;
  y: number;
}

interface GameContextMenuProps {
  menu: ContextMenuState;
  isRunning: boolean;
  batchCount?: number;
  canMultiSelect?: boolean;
  isSelected?: boolean;
  onToggleSelect?: (game: Game) => void;
  collections: Collection[];
  activeCollectionName?: string | null;
  onRemoveFromActiveCollection?: (game: Game) => void;
  onClose: () => void;
  onLaunch: (game: Game) => void;
  onStop: (gameId: string) => void;
  onToggleLe: (game: Game) => void;
  onToggleMagpie: (game: Game) => void;
  onChangeStatus: (game: Game, status: GameStatus) => void;
  onToggleCollection: (game: Game, collectionId: string, include: boolean) => void;
  onCreateCollection: () => void;
  onEdit: (game: Game) => void;
  onChangeLocalCover: (game: Game) => void;
  onRefetchCover: (game: Game) => void;
  onToggleNsfw: (game: Game) => void;
  onOpenGameDir: (game: Game) => void;
  onOpenSaveDir: (game: Game) => void;
  onOpenUrl: (url: string) => void;
  onDelete: (game: Game) => void;
}

export function GameContextMenu({
  menu,
  isRunning,
  batchCount = 1,
  canMultiSelect = false,
  isSelected = false,
  onToggleSelect,
  collections,
  activeCollectionName,
  onRemoveFromActiveCollection,
  onClose,
  onLaunch,
  onStop,
  onToggleLe,
  onToggleMagpie,
  onChangeStatus,
  onToggleCollection,
  onCreateCollection,
  onEdit,
  onChangeLocalCover,
  onRefetchCover,
  onToggleNsfw,
  onOpenGameDir,
  onOpenSaveDir,
  onOpenUrl,
  onDelete,
}: GameContextMenuProps) {
  const isBatch = batchCount > 1;
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: menu.x, top: menu.y });
  const [subOpenLeft, setSubOpenLeft] = useState(false);
  const [statusHover, setStatusHover] = useState(false);
  const [collectionHover, setCollectionHover] = useState(false);

  const { game } = menu;

  // 智能边界防裁切
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = menu.x;
    let top = menu.y;
    if (left + rect.width > vw - 12) {
      left = Math.max(12, vw - rect.width - 12);
    }
    if (top + rect.height > vh - 12) {
      top = Math.max(12, vh - rect.height - 12);
    }
    setPos({ left, top });
    setSubOpenLeft(left + rect.width + 168 > vw - 12);
  }, [menu.x, menu.y]);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleClose = () => onClose();

    window.addEventListener("keydown", handleKey);
    window.addEventListener("mousedown", handleClickOutside);
    window.addEventListener("blur", handleClose);
    window.addEventListener("resize", handleClose);
    return () => {
      window.removeEventListener("keydown", handleKey);
      window.removeEventListener("mousedown", handleClickOutside);
      window.removeEventListener("blur", handleClose);
      window.removeEventListener("resize", handleClose);
    };
  }, [onClose]);

  const itemCls =
    "flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-200 transition hover:bg-fuchsia-500/20 hover:text-white cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed";

  function act(fn: () => void) {
    onClose();
    fn();
  }

  return (
    <motion.div
      ref={menuRef}
      initial={{ opacity: 0, scale: 0.95, y: -4 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96, y: -3 }}
      transition={POPOVER_TRANSITION}
      style={{ left: pos.left, top: pos.top, transformOrigin: "top left" }}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-[100] w-56 rounded-2xl border border-zinc-700/70 bg-zinc-900/95 p-1.5 shadow-2xl shadow-black/70 backdrop-blur-xl select-none"
    >
      {/* 标题预览 */}
      <div className="px-2.5 py-1.5 mb-1 border-b border-zinc-800/80">
        <div className="truncate text-xs font-semibold text-zinc-100">
          {isBatch ? `已选 ${batchCount} 部作品（批量操作）` : game.title}
        </div>
      </div>

      {/* 1. 启动与运行 */}
      {!isBatch &&
        (isRunning ? (
          <button
            onClick={() => act(() => onStop(game.id))}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-rose-400 transition hover:bg-rose-500/20 hover:text-rose-200 cursor-pointer"
          >
            <Square className="h-3.5 w-3.5 fill-current" />
            停止游戏
          </button>
        ) : (
          <button
            onClick={() => act(() => onLaunch(game))}
            className={itemCls}
          >
            <span className="flex items-center gap-2">
              <Play className="h-3.5 w-3.5 text-fuchsia-400 fill-current" />
              开始游戏
            </span>
          </button>
        ))}

      {/* 多选入口（前排显眼位置 + 快捷键提示） */}
      {canMultiSelect && onToggleSelect && (
        <button
          onClick={() => act(() => onToggleSelect(game))}
          className={itemCls}
        >
          <span className="flex items-center gap-2">
            <CheckSquare className="h-3.5 w-3.5 text-fuchsia-400" />
            {isSelected ? "取消多选" : "多选"}
          </span>
          <kbd className="rounded border border-zinc-700/80 bg-zinc-800/90 px-1.5 py-0.5 font-sans text-[10px] text-zinc-400">
            Ctrl+左键
          </kbd>
        </button>
      )}

      {(isBatch || game.launchType !== "steam") && (
        <button onClick={() => act(() => onToggleLe(game))} className={itemCls}>
          <span className="flex items-center gap-2">
            <Globe className="h-3.5 w-3.5 text-indigo-400" />
            {isBatch ? "批量切换 LE 转区" : "LE 转区启动"}
          </span>
          {!isBatch && game.useLocaleEmulator && (
            <Check className="h-3.5 w-3.5 text-fuchsia-400" />
          )}
        </button>
      )}

      <button onClick={() => act(() => onToggleMagpie(game))} className={itemCls}>
        <span className="flex items-center gap-2">
          <Maximize2 className="h-3.5 w-3.5 text-fuchsia-400" />
          {isBatch ? "批量切换 Magpie 超分" : "Magpie 超分联动"}
        </span>
        {!isBatch && game.useMagpie && (
          <Check className="h-3.5 w-3.5 text-fuchsia-400" />
        )}
      </button>

      {/* 2. 状态子菜单 */}
      <div
        className="relative"
        onMouseEnter={() => setStatusHover(true)}
        onMouseLeave={() => setStatusHover(false)}
      >
        <button className={itemCls}>
          <span className="flex items-center gap-2">
            <Tag className="h-3.5 w-3.5 text-sky-400" />
            {isBatch ? "批量标记状态" : "标记游玩状态"}
          </span>
          <ChevronRight className="h-3.5 w-3.5 text-zinc-500" />
        </button>

        <AnimatePresence>
          {statusHover && (
            <motion.div
              initial={{ opacity: 0, scale: 0.96, x: subOpenLeft ? 4 : -4 }}
              animate={{ opacity: 1, scale: 1, x: 0 }}
              exit={{ opacity: 0, scale: 0.96, x: subOpenLeft ? 4 : -4 }}
              transition={POPOVER_TRANSITION}
              className={`absolute top-0 z-10 w-36 rounded-xl border border-zinc-700/70 bg-zinc-900/95 p-1 shadow-2xl backdrop-blur-xl ${
                subOpenLeft ? "right-full mr-1" : "left-full ml-1"
              }`}
            >
              {(Object.keys(STATUS_META) as GameStatus[]).map((st) => {
                const meta = STATUS_META[st];
                const active = !isBatch && game.status === st;
                return (
                  <button
                    key={st}
                    onClick={() => act(() => onChangeStatus(game, st))}
                    className={itemCls}
                  >
                    <span className="flex items-center gap-2">
                      <span className={`h-2 w-2 rounded-full ${meta.dotClass}`} />
                      {meta.label}
                    </span>
                    {active && <Check className="h-3.5 w-3.5 text-fuchsia-400" />}
                  </button>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* 处于收藏夹页面时：直接提供一键移出当前收藏夹 */}
      {activeCollectionName && onRemoveFromActiveCollection && (
        <button
          onClick={() => act(() => onRemoveFromActiveCollection(game))}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-amber-300 transition hover:bg-amber-500/20 hover:text-amber-100 cursor-pointer"
        >
          <FolderMinus className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">
            {isBatch
              ? `批量移出「${activeCollectionName}」（${batchCount} 部）`
              : `移出「${activeCollectionName}」`}
          </span>
        </button>
      )}

      {/* 收藏夹子菜单 */}
      <div
        className="relative"
        onMouseEnter={() => setCollectionHover(true)}
        onMouseLeave={() => setCollectionHover(false)}
      >
        <button className={itemCls}>
          <span className="flex items-center gap-2">
            <FolderHeart className="h-3.5 w-3.5 text-fuchsia-400" />
            {isBatch ? "批量加入收藏夹" : "加入收藏夹"}
          </span>
          <ChevronRight className="h-3.5 w-3.5 text-zinc-500" />
        </button>

        <AnimatePresence>
          {collectionHover && (
            <motion.div
              initial={{ opacity: 0, scale: 0.96, x: subOpenLeft ? 4 : -4 }}
              animate={{ opacity: 1, scale: 1, x: 0 }}
              exit={{ opacity: 0, scale: 0.96, x: subOpenLeft ? 4 : -4 }}
              transition={POPOVER_TRANSITION}
              className={`absolute top-0 z-10 w-44 rounded-xl border border-zinc-700/70 bg-zinc-900/95 p-1 shadow-2xl backdrop-blur-xl ${
                subOpenLeft ? "right-full mr-1" : "left-full ml-1"
              }`}
            >
              {collections.length === 0 ? (
                <button
                  onClick={() => act(() => onCreateCollection())}
                  className={itemCls}
                >
                  <span className="flex items-center gap-2 text-fuchsia-300">
                    <Plus className="h-3.5 w-3.5" />
                    新建收藏夹...
                  </span>
                </button>
              ) : (
                <>
                  <div className="max-h-48 overflow-y-auto">
                    {collections.map((col) => {
                      const included = !isBatch && col.gameIds.includes(game.id);
                      return (
                        <button
                          key={col.id}
                          onClick={() =>
                            act(() => onToggleCollection(game, col.id, !included))
                          }
                          className={itemCls}
                        >
                          <span className="truncate">{col.name}</span>
                          {included && (
                            <Check className="h-3.5 w-3.5 shrink-0 text-fuchsia-400" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                  <div className="my-1 border-t border-zinc-800/80" />
                  <button
                    onClick={() => act(() => onCreateCollection())}
                    className={itemCls}
                  >
                    <span className="flex items-center gap-2 text-zinc-400">
                      <Plus className="h-3.5 w-3.5" />
                      新建收藏夹
                    </span>
                  </button>
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <div className="my-1 border-t border-zinc-800/80" />

      {/* 3. 封面与元数据 */}
      {!isBatch && (
        <>
          <button onClick={() => act(() => onEdit(game))} className={itemCls}>
            <span className="flex items-center gap-2">
              <Pencil className="h-3.5 w-3.5 text-zinc-400" />
              编辑信息 / 刮削元数据
            </span>
          </button>

          <button
            onClick={() => act(() => onChangeLocalCover(game))}
            className={itemCls}
          >
            <span className="flex items-center gap-2">
              <ImageIcon className="h-3.5 w-3.5 text-zinc-400" />
              更换本地封面
            </span>
          </button>

          <button
            onClick={() => act(() => onRefetchCover(game))}
            className={itemCls}
          >
            <span className="flex items-center gap-2">
              <RefreshCw className="h-3.5 w-3.5 text-zinc-400" />
              重新拉取在线封面
            </span>
          </button>
        </>
      )}

      <button onClick={() => act(() => onToggleNsfw(game))} className={itemCls}>
        <span className="flex items-center gap-2">
          <EyeOff className="h-3.5 w-3.5 text-zinc-400" />
          {isBatch ? "批量切换 NSFW 模糊" : "NSFW 隐私模糊"}
        </span>
        {!isBatch && game.nsfw && (
          <Check className="h-3.5 w-3.5 text-fuchsia-400" />
        )}
      </button>

      {isBatch && (
        <>
          <div className="my-1 border-t border-zinc-800/80" />
          <button
            onClick={() => act(() => onDelete(game))}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-rose-400 transition hover:bg-rose-500/20 hover:text-rose-200 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
            批量移出游戏库（{batchCount} 部）
          </button>
        </>
      )}

      {!isBatch && (
        <>
          <div className="my-1 border-t border-zinc-800/80" />

          {/* 4. 目录与外链 */}
          <button
            disabled={!game.exePath}
            onClick={() => act(() => onOpenGameDir(game))}
            className={itemCls}
          >
            <span className="flex items-center gap-2">
              <FolderOpen className="h-3.5 w-3.5 text-zinc-400" />
              打开游戏所在目录
            </span>
          </button>

          <button
            disabled={!game.saveDir}
            onClick={() => act(() => onOpenSaveDir(game))}
            className={itemCls}
          >
            <span className="flex items-center gap-2">
              <HardDrive className="h-3.5 w-3.5 text-zinc-400" />
              打开存档目录
            </span>
          </button>

          {game.vndbId && (
            <button
              onClick={() =>
                act(() => onOpenUrl(`https://vndb.org/${game.vndbId}`))
              }
              className={itemCls}
            >
              <span className="flex items-center gap-2">
                <ExternalLink className="h-3.5 w-3.5 text-indigo-400" />
                打开 VNDB 页面
              </span>
            </button>
          )}

          {game.bangumiId && (
            <button
              onClick={() =>
                act(() => onOpenUrl(`https://bgm.tv/subject/${game.bangumiId}`))
              }
              className={itemCls}
            >
              <span className="flex items-center gap-2">
                <ExternalLink className="h-3.5 w-3.5 text-fuchsia-400" />
                打开 Bangumi 页面
              </span>
            </button>
          )}

          <div className="my-1 border-t border-zinc-800/80" />

          {/* 5. 移除 */}
          <button
            onClick={() => act(() => onDelete(game))}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-rose-400 transition hover:bg-rose-500/20 hover:text-rose-200 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
            从游戏库移除
          </button>
        </>
      )}
    </motion.div>
  );
}
