import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronDown, Gamepad2, Search, X } from "lucide-react";
import { resolveImageSrc } from "../api";
import { POPOVER_TRANSITION } from "../motion";
import type { Game } from "../types";

interface GameSearchSelectProps {
  value: string;
  games: Game[];
  onChange: (gameId: string) => void;
  allowAll?: boolean;
  allLabel?: string;
  placeholder?: string;
  searchPlaceholder?: string;
  className?: string;
  buttonClassName?: string;
}

export function GameSearchSelect({
  value,
  games,
  onChange,
  allowAll = false,
  allLabel = "全部作品",
  placeholder = "选择作品",
  searchPlaceholder = "",
  className = "",
  buttonClassName = "",
}: GameSearchSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selectedGame = useMemo(
    () => games.find((g) => g.id === value) ?? null,
    [games, value]
  );

  const filteredGames = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return games;
    return games.filter(
      (g) =>
        g.title.toLowerCase().includes(q) ||
        g.originalTitle.toLowerCase().includes(q) ||
        g.developer.toLowerCase().includes(q)
    );
  }, [games, query]);

  const items = useMemo(() => {
    const list: { id: string; label: string; sub?: string; game?: Game }[] = [];
    if (allowAll && !query.trim()) {
      list.push({ id: "all", label: allLabel });
    }
    for (const g of filteredGames) {
      list.push({
        id: g.id,
        label: g.title,
        sub: g.developer || g.originalTitle || undefined,
        game: g,
      });
    }
    return list;
  }, [allowAll, allLabel, filteredGames, query]);

  useEffect(() => {
    if (open) {
      setActiveIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    } else {
      setQuery("");
    }
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  function handleSelect(id: string) {
    onChange(id);
    setOpen(false);
  }

  function handleInputKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((prev) =>
        items.length === 0 ? 0 : (prev + 1) % items.length
      );
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((prev) =>
        items.length === 0 ? 0 : (prev - 1 + items.length) % items.length
      );
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = items[activeIndex];
      if (target) {
        handleSelect(target.id);
      }
    }
  }

  const displayLabel =
    allowAll && value === "all"
      ? allLabel
      : selectedGame?.title ?? placeholder;

  return (
    <div ref={rootRef} className={`relative inline-block ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`flex w-full items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-900/90 px-3 py-2 text-xs text-zinc-200 transition hover:border-zinc-700 focus:border-fuchsia-500/60 outline-none cursor-pointer ${
          open ? "border-fuchsia-500/60 ring-1 ring-fuchsia-500/25" : ""
        } ${buttonClassName}`}
      >
        <span className="flex min-w-0 items-center gap-2 truncate">
          {selectedGame?.coverPath ? (
            <img
              src={resolveImageSrc(selectedGame.coverPath)}
              alt=""
              className="h-4 w-3 shrink-0 rounded-sm object-cover"
            />
          ) : (
            <Gamepad2 className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
          )}
          <span className="truncate">{displayLabel}</span>
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-zinc-500 transition-transform duration-200 ${
            open ? "rotate-180 text-fuchsia-400" : ""
          }`}
        />
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -4 }}
            transition={POPOVER_TRANSITION}
            style={{ transformOrigin: "top left" }}
            className="absolute left-0 top-full z-50 mt-1.5 w-full min-w-[240px] rounded-2xl border border-zinc-700/75 bg-zinc-900/95 p-2 shadow-2xl shadow-black/70 backdrop-blur-xl"
          >
            {/* 关键词输入搜索框 */}
            <div className="relative mb-1.5">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder={searchPlaceholder}
                className="w-full rounded-xl border border-zinc-800 bg-zinc-950/90 py-1.5 pr-7 pl-8 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-fuchsia-500/60"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    inputRef.current?.focus();
                  }}
                  className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 cursor-pointer"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            <div className="max-h-60 overflow-y-auto space-y-0.5">
              {items.length === 0 ? (
                <div className="py-5 text-center text-xs text-zinc-500">
                  未找到匹配的库内作品
                </div>
              ) : (
                items.map((item, idx) => {
                  const selected = item.id === value;
                  const highlighted = idx === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => handleSelect(item.id)}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition cursor-pointer ${
                        selected
                          ? "bg-fuchsia-500/20 text-fuchsia-200 font-medium"
                          : highlighted
                            ? "bg-zinc-800/90 text-zinc-100"
                            : "text-zinc-200 hover:bg-zinc-800/70"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        {item.game?.coverPath ? (
                          <img
                            src={resolveImageSrc(item.game.coverPath)}
                            alt=""
                            className="h-6 w-4.5 shrink-0 rounded object-cover border border-zinc-800"
                          />
                        ) : (
                          <span className="flex h-6 w-4.5 shrink-0 items-center justify-center rounded bg-zinc-800/80 text-zinc-500">
                            <Gamepad2 className="h-3 w-3" />
                          </span>
                        )}
                        <span className="min-w-0">
                          <span className="block truncate">{item.label}</span>
                          {item.sub && (
                            <span className="block truncate text-[10px] text-zinc-500">
                              {item.sub}
                            </span>
                          )}
                        </span>
                      </span>
                      {selected && (
                        <Check className="h-3.5 w-3.5 shrink-0 text-fuchsia-400" />
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
