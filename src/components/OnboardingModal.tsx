import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Check,
  EyeOff,
  FolderSearch,
  Gamepad2,
  Globe,
  Layers,
  Maximize2,
  MousePointerClick,
  Palette,
  Sparkles,
  X,
  ZoomIn,
} from "lucide-react";
import { EASE_OUT, SPRING_GENTLE } from "../motion";
import { THEME_PRESETS, type ThemeId } from "../types";

interface OnboardingModalProps {
  currentTheme: ThemeId;
  onSelectTheme: (
    theme: ThemeId,
    origin?: { clientX: number; clientY: number }
  ) => void;
  onStartBatchImport: () => void;
  onClose: () => void;
}

const TOTAL_STEPS = 4;

export function OnboardingModal({
  currentTheme,
  onSelectTheme,
  onStartBatchImport,
  onClose,
}: OnboardingModalProps) {
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState(1);

  function goTo(next: number) {
    const clamped = Math.max(0, Math.min(TOTAL_STEPS - 1, next));
    if (clamped === step) return;
    setDir(clamped > step ? 1 : -1);
    setStep(clamped);
  }

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowRight") {
        setDir(1);
        setStep((s) => Math.min(TOTAL_STEPS - 1, s + 1));
      } else if (e.key === "ArrowLeft") {
        setDir(-1);
        setStep((s) => Math.max(0, s - 1));
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onClose]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18, ease: EASE_OUT }}
      onClick={onClose}
      className="fixed inset-0 z-[130] flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        transition={SPRING_GENTLE}
        onClick={(e) => e.stopPropagation()}
        className="relative flex w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-zinc-800 bg-zinc-950 shadow-2xl shadow-black/80"
      >
        {/* 顶部栏 */}
        <div className="flex items-center justify-between border-b border-zinc-800/80 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-fuchsia-500 via-purple-500 to-indigo-500 shadow-lg shadow-fuchsia-500/20">
              <Gamepad2 className="h-4 w-4 text-white" />
            </div>
            <div>
              <div className="text-sm font-semibold text-zinc-100">
                欢迎使用 GalManager
              </div>
              <div className="text-[11px] text-zinc-500">
                快速上手指南（{step + 1} / {TOTAL_STEPS}）
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 transition cursor-pointer"
          >
            跳过引导
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* 中间内容区 */}
        <div className="min-h-[340px] px-7 py-6 flex flex-col justify-center overflow-hidden">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={step}
              initial={{ opacity: 0, x: dir * 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -dir * 16 }}
              transition={{ duration: 0.2, ease: EASE_OUT }}
              className="space-y-5"
            >
              {step === 0 && (
                <>
                  <div className="space-y-1.5">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-fuchsia-500/30 bg-fuchsia-500/15 px-2.5 py-0.5 text-[11px] font-medium text-fuchsia-200">
                      <FolderSearch className="h-3 w-3" />
                      第一步 · 轻松建库
                    </span>
                    <h3 className="text-xl font-bold text-zinc-100">
                      整盘批量导入，自动挑名字与高清封面
                    </h3>
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      不用一个个手动建条目，支持本地文件夹和本机 Steam 库一键扫描导入。
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-4 space-y-2">
                      <FolderSearch className="h-5 w-5 text-fuchsia-400" />
                      <div className="text-xs font-semibold text-zinc-100">
                        扫描本地文件夹
                      </div>
                      <p className="text-[11px] text-zinc-400 leading-relaxed">
                        自动过滤卸载、设置等杂项，挑出主程序；多版本启动器可下拉随手切。
                      </p>
                    </div>
                    <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-4 space-y-2">
                      <Gamepad2 className="h-5 w-5 text-sky-400" />
                      <div className="text-xs font-semibold text-zinc-100">
                        本机 Steam 免填 ID
                      </div>
                      <p className="text-[11px] text-zinc-400 leading-relaxed">
                        自动发现所有磁盘已装的 Steam 游戏，勾选想加入的 Galgame 即可导入。
                      </p>
                    </div>
                    <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-4 space-y-2">
                      <Sparkles className="h-5 w-5 text-indigo-400" />
                      <div className="text-xs font-semibold text-zinc-100">
                        挑名选封面 + 防重
                      </div>
                      <p className="text-[11px] text-zinc-400 leading-relaxed">
                        入库前预览 VNDB / Bangumi 封面与正式名，满意再入库，自动与库内查重。
                      </p>
                    </div>
                  </div>
                </>
              )}

              {step === 1 && (
                <>
                  <div className="space-y-1.5">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/30 bg-indigo-500/15 px-2.5 py-0.5 text-[11px] font-medium text-indigo-200">
                      <BarChart3 className="h-3 w-3" />
                      第二步 · 贴心体验
                    </span>
                    <h3 className="text-xl font-bold text-zinc-100">
                      专为视觉小说打磨的启动、计时与隐私保护
                    </h3>
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      启动游戏自动开始计时，把常用的转区、超分和防社死都收在顺手的位置。
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-4 space-y-2">
                      <BarChart3 className="h-5 w-5 text-emerald-400" />
                      <div className="text-xs font-semibold text-zinc-100">
                        日 / 周 / 月 / 年统计
                      </div>
                      <p className="text-[11px] text-zinc-400 leading-relaxed">
                        自动记录每次游玩时长，支持 24 小时日分布、热力图和手动补录历史记录。
                      </p>
                    </div>
                    <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-4 space-y-2">
                      <div className="flex items-center gap-1.5">
                        <Globe className="h-5 w-5 text-indigo-400" />
                        <Maximize2 className="h-4 w-4 text-fuchsia-400" />
                      </div>
                      <div className="text-xs font-semibold text-zinc-100">
                        LE 转区 & Magpie 联动
                      </div>
                      <p className="text-[11px] text-zinc-400 leading-relaxed">
                        在系统设置配好路径后，每部游戏可独立开关日区转区和超分画质增强。
                      </p>
                    </div>
                    <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-4 space-y-2">
                      <EyeOff className="h-5 w-5 text-fuchsia-400" />
                      <div className="text-xs font-semibold text-zinc-100">
                        一键 NSFW 封面模糊
                      </div>
                      <p className="text-[11px] text-zinc-400 leading-relaxed">
                        左下角随时一键开关隐私模糊，屏幕共享或旁人路过不再社死。
                      </p>
                    </div>
                  </div>
                </>
              )}

              {step === 2 && (
                <>
                  <div className="space-y-1.5">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-200">
                      <MousePointerClick className="h-3 w-3" />
                      第三步 · 效率手势
                    </span>
                    <h3 className="text-xl font-bold text-zinc-100">
                      三个超顺手的隐藏小技巧
                    </h3>
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      海报墙藏了几个桌面端高频快捷操作，用习惯了非常爽：
                    </p>
                  </div>

                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-4 rounded-2xl border border-zinc-800/80 bg-zinc-900/60 px-4 py-3">
                      <div className="flex items-center gap-3">
                        <ZoomIn className="h-5 w-5 shrink-0 text-fuchsia-400" />
                        <div>
                          <div className="text-xs font-semibold text-zinc-100">
                            自由缩放海报墙大小
                          </div>
                          <div className="text-[11px] text-zinc-400">
                            在游戏库里随时放大欣赏立绘，或缩小一屏总览更多作品
                          </div>
                        </div>
                      </div>
                      <div className="shrink-0 flex items-center gap-1 text-[11px] text-fuchsia-200">
                        <kbd className="rounded-md border border-zinc-700 bg-zinc-800 px-1.5 py-0.5">
                          Ctrl
                        </kbd>
                        <span>+</span>
                        <kbd className="rounded-md border border-zinc-700 bg-zinc-800 px-1.5 py-0.5">
                          滚轮
                        </kbd>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-4 rounded-2xl border border-zinc-800/80 bg-zinc-900/60 px-4 py-3">
                      <div className="flex items-center gap-3">
                        <MousePointerClick className="h-5 w-5 shrink-0 text-indigo-400" />
                        <div>
                          <div className="text-xs font-semibold text-zinc-100">
                            右键封面全能菜单
                          </div>
                          <div className="text-[11px] text-zinc-400">
                            不用进详情页，直接改状态、加收藏夹、换封面、开游戏/存档目录
                          </div>
                        </div>
                      </div>
                      <kbd className="shrink-0 rounded-md border border-zinc-700 bg-zinc-800 px-2 py-0.5 text-[11px] text-indigo-200">
                        鼠标右键
                      </kbd>
                    </div>

                    <div className="flex items-center justify-between gap-4 rounded-2xl border border-zinc-800/80 bg-zinc-900/60 px-4 py-3">
                      <div className="flex items-center gap-3">
                        <Layers className="h-5 w-5 shrink-0 text-emerald-400" />
                        <div>
                          <div className="text-xs font-semibold text-zinc-100">
                            隐形多选批量管理
                          </div>
                          <div className="text-[11px] text-zinc-400">
                            选中多张封面后底部自动浮现操作栏，一键批量改状态、加收藏夹、开转区
                          </div>
                        </div>
                      </div>
                      <div className="shrink-0 flex items-center gap-1 text-[11px] text-emerald-200">
                        <kbd className="rounded-md border border-zinc-700 bg-zinc-800 px-1.5 py-0.5">
                          Ctrl
                        </kbd>
                        <span>/</span>
                        <kbd className="rounded-md border border-zinc-700 bg-zinc-800 px-1.5 py-0.5">
                          Shift
                        </kbd>
                      </div>
                    </div>
                  </div>
                </>
              )}

              {step === 3 && (
                <>
                  <div className="space-y-1.5">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-fuchsia-500/30 bg-fuchsia-500/15 px-2.5 py-0.5 text-[11px] font-medium text-fuchsia-200">
                      <Palette className="h-3 w-3" />
                      最后一步 · 个性化
                    </span>
                    <h3 className="text-xl font-bold text-zinc-100">
                      挑一套顺眼的主题配色，马上开玩
                    </h3>
                    <p className="text-xs text-zinc-400 leading-relaxed">
                      点击任意色卡即可实时预览切换，之后随时可以在「系统设置」里更改。
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {THEME_PRESETS.map((preset) => {
                      const active = currentTheme === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={(e) =>
                            onSelectTheme(preset.id, {
                              clientX: e.clientX,
                              clientY: e.clientY,
                            })
                          }
                          className={`flex items-center justify-between rounded-2xl border p-3.5 text-left transition active:scale-[0.98] cursor-pointer ${
                            active
                              ? "border-fuchsia-500 bg-fuchsia-500/10 ring-1 ring-fuchsia-500/40"
                              : "border-zinc-800 bg-zinc-900/70 hover:border-zinc-700"
                          }`}
                        >
                          <div className="min-w-0 pr-3">
                            <div className="flex items-center gap-1.5 text-sm font-semibold text-zinc-100">
                              {preset.name}
                              {active && (
                                <Check className="h-3.5 w-3.5 text-fuchsia-400" />
                              )}
                            </div>
                            <div className="mt-0.5 text-[11px] text-zinc-500">
                              {preset.desc}
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center -space-x-1.5">
                            {preset.swatches.map((hex, i) => (
                              <span
                                key={i}
                                style={{ backgroundColor: hex }}
                                className="h-5 w-5 rounded-full border border-white/20 shadow"
                              />
                            ))}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        {/* 底部导航栏 */}
        <div className="flex items-center justify-between border-t border-zinc-800/80 bg-zinc-950/90 px-6 py-4">
          {/* 进度点 */}
          <div className="flex items-center gap-1.5">
            {Array.from({ length: TOTAL_STEPS }).map((_, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => goTo(idx)}
                className={`h-1.5 rounded-full transition-all duration-300 cursor-pointer ${
                  idx === step
                    ? "w-6 bg-fuchsia-400"
                    : "w-1.5 bg-zinc-700 hover:bg-zinc-500"
                }`}
                title={`第 ${idx + 1} 页`}
              />
            ))}
          </div>

          {/* 按钮组 */}
          <div className="flex items-center gap-2">
            {step > 0 && (
              <button
                type="button"
                onClick={() => goTo(step - 1)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 px-3.5 py-2 text-xs text-zinc-300 hover:bg-zinc-900 transition cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                上一页
              </button>
            )}

            {step < TOTAL_STEPS - 1 ? (
              <button
                type="button"
                onClick={() => goTo(step + 1)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-5 py-2 text-xs font-medium text-white shadow-lg shadow-fuchsia-500/20 hover:brightness-110 active:scale-[0.98] transition cursor-pointer"
              >
                下一页
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onStartBatchImport}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-fuchsia-500/40 bg-fuchsia-500/15 px-4 py-2 text-xs font-medium text-fuchsia-200 hover:bg-fuchsia-500/25 active:scale-[0.98] transition cursor-pointer"
                >
                  <FolderSearch className="h-3.5 w-3.5" />
                  立即批量导入
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-5 py-2 text-xs font-medium text-white shadow-lg shadow-fuchsia-500/20 hover:brightness-110 active:scale-[0.98] transition cursor-pointer"
                >
                  开始使用
                </button>
              </>
            )}
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
