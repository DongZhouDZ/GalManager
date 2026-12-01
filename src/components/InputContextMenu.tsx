import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { CheckSquare, ClipboardPaste, Copy, Scissors } from "lucide-react";
import { POPOVER_TRANSITION } from "../motion";

export interface InputContextMenuState {
  target: HTMLInputElement | HTMLTextAreaElement;
  x: number;
  y: number;
}

interface InputContextMenuProps {
  menu: InputContextMenuState;
  onClose: () => void;
}

function setNativeInputValue(
  el: HTMLInputElement | HTMLTextAreaElement,
  nextValue: string
) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) {
    setter.call(el, nextValue);
  } else {
    el.value = nextValue;
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

export function InputContextMenu({ menu, onClose }: InputContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: menu.x, top: menu.y });

  const { target } = menu;
  const isEditable = !target.readOnly && !target.disabled;
  const selStart = target.selectionStart ?? 0;
  const selEnd = target.selectionEnd ?? 0;
  const hasSelection = selEnd > selStart;
  const hasValue = target.value.length > 0;

  useLayoutEffect(() => {
    const el = menuRef.current;
    const width = el?.offsetWidth ?? 168;
    const height = el?.offsetHeight ?? 156;
    const pad = 10;
    const left = Math.min(
      Math.max(pad, menu.x),
      Math.max(pad, window.innerWidth - width - pad)
    );
    const top = Math.min(
      Math.max(pad, menu.y),
      Math.max(pad, window.innerHeight - height - pad)
    );
    setPos({ left, top });
  }, [menu.x, menu.y]);

  useEffect(() => {
    const handlePointer = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    const handleScroll = () => onClose();

    window.addEventListener("mousedown", handlePointer);
    window.addEventListener("keydown", handleKey);
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      window.removeEventListener("mousedown", handlePointer);
      window.removeEventListener("keydown", handleKey);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [onClose]);

  async function handleCopy() {
    if (!hasSelection) return;
    const selected = target.value.slice(selStart, selEnd);
    try {
      await navigator.clipboard.writeText(selected);
    } catch {
      target.focus();
      document.execCommand("copy");
    }
    onClose();
  }

  async function handleCut() {
    if (!hasSelection || !isEditable) return;
    const selected = target.value.slice(selStart, selEnd);
    try {
      await navigator.clipboard.writeText(selected);
    } catch {
      target.focus();
      document.execCommand("copy");
    }
    const next = target.value.slice(0, selStart) + target.value.slice(selEnd);
    setNativeInputValue(target, next);
    target.focus();
    try {
      target.setSelectionRange(selStart, selStart);
    } catch {
      // ignore for input types that don't support setSelectionRange
    }
    onClose();
  }

  async function handlePaste() {
    if (!isEditable) return;
    let text = "";
    try {
      text = await navigator.clipboard.readText();
    } catch {
      // 某些 WebView 场景若 readText 不可用，尝试回退 execCommand
      target.focus();
      document.execCommand("paste");
      onClose();
      return;
    }
    if (text) {
      const start = target.selectionStart ?? target.value.length;
      const end = target.selectionEnd ?? target.value.length;
      const next = target.value.slice(0, start) + text + target.value.slice(end);
      setNativeInputValue(target, next);
      target.focus();
      const cursor = start + text.length;
      try {
        target.setSelectionRange(cursor, cursor);
      } catch {
        // ignore
      }
    }
    onClose();
  }

  function handleSelectAll() {
    if (!hasValue) return;
    target.focus();
    target.select();
    onClose();
  }

  const itemCls =
    "flex w-full items-center justify-between gap-4 rounded-xl px-3 py-2 text-xs text-zinc-200 transition hover:bg-zinc-800/90 hover:text-zinc-100 disabled:opacity-35 disabled:pointer-events-none cursor-pointer";

  return (
    <motion.div
      ref={menuRef}
      initial={{ opacity: 0, scale: 0.94, y: -4 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.95, y: -2 }}
      transition={POPOVER_TRANSITION}
      style={{ left: pos.left, top: pos.top }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      className="fixed z-[150] w-44 rounded-2xl border border-zinc-700/80 bg-zinc-900/95 p-1.5 shadow-2xl shadow-black/75 backdrop-blur-xl select-none"
    >
      <button
        type="button"
        disabled={!hasSelection || !isEditable}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => void handleCut()}
        className={itemCls}
      >
        <span className="inline-flex items-center gap-2">
          <Scissors className="h-3.5 w-3.5 text-zinc-400" />
          剪切
        </span>
        <span className="text-[10px] text-zinc-500">Ctrl+X</span>
      </button>

      <button
        type="button"
        disabled={!hasSelection}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => void handleCopy()}
        className={itemCls}
      >
        <span className="inline-flex items-center gap-2">
          <Copy className="h-3.5 w-3.5 text-zinc-400" />
          复制
        </span>
        <span className="text-[10px] text-zinc-500">Ctrl+C</span>
      </button>

      <button
        type="button"
        disabled={!isEditable}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => void handlePaste()}
        className={itemCls}
      >
        <span className="inline-flex items-center gap-2">
          <ClipboardPaste className="h-3.5 w-3.5 text-fuchsia-400" />
          粘贴
        </span>
        <span className="text-[10px] text-zinc-500">Ctrl+V</span>
      </button>

      <div className="my-1 h-px bg-zinc-800/80" />

      <button
        type="button"
        disabled={!hasValue}
        onMouseDown={(e) => e.preventDefault()}
        onClick={handleSelectAll}
        className={itemCls}
      >
        <span className="inline-flex items-center gap-2">
          <CheckSquare className="h-3.5 w-3.5 text-indigo-400" />
          全选
        </span>
        <span className="text-[10px] text-zinc-500">Ctrl+A</span>
      </button>
    </motion.div>
  );
}
