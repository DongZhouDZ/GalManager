import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronDown } from "lucide-react";
import { POPOVER_TRANSITION } from "../motion";

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  dotClass?: string;
}

interface CustomSelectProps<T extends string = string> {
  value: T | "";
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  placeholder?: string;
  prefix?: string;
  icon?: React.ReactNode;
  openUp?: boolean;
  className?: string;
  buttonClassName?: string;
}

export function CustomSelect<T extends string = string>({
  value,
  options,
  onChange,
  placeholder = "请选择",
  prefix,
  icon,
  openUp = false,
  className = "",
  buttonClassName = "",
}: CustomSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  const selected = options.find((o) => o.value === value);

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
          {icon && <span className="shrink-0 text-zinc-500">{icon}</span>}
          {selected?.dotClass && (
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${selected.dotClass}`}
            />
          )}
          <span className="truncate">
            {selected
              ? prefix
                ? `${prefix}${selected.label}`
                : selected.label
              : placeholder}
          </span>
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
            initial={{ opacity: 0, scale: 0.96, y: openUp ? 6 : -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: openUp ? 4 : -4 }}
            transition={POPOVER_TRANSITION}
            style={{ transformOrigin: openUp ? "bottom right" : "top right" }}
            className={`absolute right-0 z-50 min-w-full w-44 rounded-2xl border border-zinc-700/70 bg-zinc-900/95 p-1.5 shadow-2xl shadow-black/60 backdrop-blur-xl ${
              openUp ? "bottom-full mb-1.5" : "top-full mt-1.5"
            }`}
          >
            <div className="max-h-60 overflow-y-auto space-y-0.5">
              {options.map((opt) => {
                const active = opt.value === value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition cursor-pointer ${
                      active
                        ? "bg-fuchsia-500/20 text-fuchsia-200 font-medium"
                        : "text-zinc-200 hover:bg-zinc-800 hover:text-zinc-100"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2 truncate">
                      {opt.dotClass && (
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${opt.dotClass}`}
                        />
                      )}
                      <span className="truncate">{opt.label}</span>
                    </span>
                    {active && (
                      <Check className="h-3.5 w-3.5 shrink-0 text-fuchsia-400" />
                    )}
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
