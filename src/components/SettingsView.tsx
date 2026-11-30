import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Archive,
  ArchiveRestore,
  ArrowUpCircle,
  BookOpen,
  Check,
  Database,
  ExternalLink,
  FolderOpen,
  Globe,
  HardDrive,
  Home,
  ImageDown,
  Languages,
  Loader2,
  Maximize2,
  Palette,
  Power,
  RefreshCw,
  RotateCcw,
  Shield,
  Sparkles,
  X,
} from "lucide-react";
import { EASE_OUT, SPRING_GENTLE } from "../motion";
import {
  api,
  openExternalUrl,
  pickBackupSavePath,
  pickBackupZipFile,
  pickExeFile,
  pickFolder,
} from "../api";
import {
  THEME_PRESETS,
  type AppSettings,
  type BackupManifest,
  type CloseAction,
  type MetadataSource,
  type StartupPage,
  type ThemeId,
  type TitleLanguage,
  type UpdateInfo,
} from "../types";
import { BackupImportModal } from "./BackupImportModal";
import { ConfirmDialog } from "./ConfirmDialog";
import { RippleButton } from "./RippleButton";

interface SettingsViewProps {
  settings: AppSettings;
  syncingCovers: boolean;
  reducedMotion: boolean;
  onToggleReducedMotion: (val: boolean) => void;
  onSettingsUpdated: (next: AppSettings) => void;
  onPreviewTheme: (
    theme: ThemeId,
    origin?: { clientX: number; clientY: number }
  ) => void;
  onSyncMissingCovers: () => void;
  onOpenOnboarding: () => void;
  onDataDirChanged: () => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
  appVersion: string;
  installMode: "installer" | "portable";
  checkingUpdate: boolean;
  availableUpdate: UpdateInfo | null;
  onCheckUpdates: () => void;
  onOpenUpdateModal: () => void;
}

export function SettingsView({
  settings,
  syncingCovers,
  reducedMotion,
  onToggleReducedMotion,
  onSettingsUpdated,
  onPreviewTheme,
  onSyncMissingCovers,
  onOpenOnboarding,
  onDataDirChanged,
  onNotify,
  appVersion,
  installMode,
  checkingUpdate,
  availableUpdate,
  onCheckUpdates,
  onOpenUpdateModal,
}: SettingsViewProps) {
  const [lePath, setLePath] = useState(settings.lePath);
  const [magpiePath, setMagpiePath] = useState(settings.magpiePath);
  const [defaultMagpie, setDefaultMagpie] = useState(settings.defaultMagpie);
  const [nsfwBlur, setNsfwBlur] = useState(settings.nsfwBlur);
  const [autoFetchCovers, setAutoFetchCovers] = useState(
    settings.autoFetchCovers
  );
  const [preferredSource, setPreferredSource] = useState<MetadataSource>(
    settings.preferredSource || "vndb"
  );
  const [titleLanguage, setTitleLanguage] = useState<TitleLanguage>(
    settings.titleLanguage || "zh"
  );
  const [syncingTitles, setSyncingTitles] = useState(false);
  const [confirmSyncTitlesOpen, setConfirmSyncTitlesOpen] = useState(false);
  const [theme, setTheme] = useState<ThemeId>(settings.theme);
  const [startupPage, setStartupPage] = useState<StartupPage>(
    settings.startupPage
  );
  const [closeAction, setCloseAction] = useState<CloseAction>(
    settings.closeAction || "ask"
  );
  const [migratingDir, setMigratingDir] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportIncludeSaves, setExportIncludeSaves] = useState(true);
  const [exportIncludeCovers, setExportIncludeCovers] = useState(false);
  const [exportingBackup, setExportingBackup] = useState(false);
  const [inspectingBackup, setInspectingBackup] = useState(false);
  const [pendingImport, setPendingImport] = useState<{
    zipPath: string;
    manifest: BackupManifest;
  } | null>(null);
  const pathSaveTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setLePath(settings.lePath);
    setMagpiePath(settings.magpiePath);
    setDefaultMagpie(settings.defaultMagpie);
    setNsfwBlur(settings.nsfwBlur);
    setAutoFetchCovers(settings.autoFetchCovers);
    setPreferredSource(settings.preferredSource || "vndb");
    setTitleLanguage(settings.titleLanguage || "zh");
    setTheme(settings.theme);
    setStartupPage(settings.startupPage);
    setCloseAction(settings.closeAction || "ask");
  }, [settings]);

  useEffect(() => {
    return () => {
      if (pathSaveTimerRef.current) {
        window.clearTimeout(pathSaveTimerRef.current);
      }
    };
  }, []);

  async function persistSettings(
    patch: Partial<{
      lePath: string;
      magpiePath: string;
      defaultMagpie: boolean;
      nsfwBlur: boolean;
      autoFetchCovers: boolean;
      preferredSource: MetadataSource;
      titleLanguage: TitleLanguage;
      theme: ThemeId;
      startupPage: StartupPage;
      closeAction: CloseAction;
    }>
  ) {
    try {
      const updated = await api.saveSettings({
        lePath: (patch.lePath ?? lePath).trim(),
        magpiePath: (patch.magpiePath ?? magpiePath).trim(),
        defaultMagpie: patch.defaultMagpie ?? defaultMagpie,
        nsfwBlur: patch.nsfwBlur ?? nsfwBlur,
        autoFetchCovers: patch.autoFetchCovers ?? autoFetchCovers,
        preferredSource: patch.preferredSource ?? preferredSource,
        titleLanguage: patch.titleLanguage ?? titleLanguage,
        theme: patch.theme ?? theme,
        startupPage: patch.startupPage ?? startupPage,
        closeAction: patch.closeAction ?? closeAction,
      });
      onSettingsUpdated(updated);
    } catch (err) {
      onNotify(`保存设置失败: ${String(err)}`, true);
    }
  }

  function schedulePathPersist(patch: { lePath?: string; magpiePath?: string }) {
    if (pathSaveTimerRef.current) {
      window.clearTimeout(pathSaveTimerRef.current);
    }
    pathSaveTimerRef.current = window.setTimeout(() => {
      pathSaveTimerRef.current = null;
      void persistSettings(patch);
    }, 450);
  }

  async function handlePickLe() {
    const picked = await pickExeFile("选择 Locale Emulator (LEProc.exe)");
    if (picked) {
      setLePath(picked);
      await persistSettings({ lePath: picked });
    }
  }

  async function handlePickMagpie() {
    const picked = await pickExeFile("选择 Magpie (Magpie.exe)");
    if (picked) {
      setMagpiePath(picked);
      await persistSettings({ magpiePath: picked });
    }
  }

  async function handleSelectTheme(
    nextTheme: ThemeId,
    e?: React.MouseEvent<HTMLButtonElement>
  ) {
    setTheme(nextTheme);
    onPreviewTheme(
      nextTheme,
      e ? { clientX: e.clientX, clientY: e.clientY } : undefined
    );
    await persistSettings({ theme: nextTheme });
  }

  async function handleOpenDataDir() {
    try {
      await api.openFolder(settings.dataDir);
    } catch (err) {
      onNotify(`打开数据目录失败: ${String(err)}`, true);
    }
  }

  async function handleConfirmExportBackup() {
    if (exportingBackup) return;
    const now = new Date();
    const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
    const dest = await pickBackupSavePath(`GalManager_Backup_${stamp}.zip`);
    if (!dest) return;
    setExportModalOpen(false);
    setExportingBackup(true);
    try {
      const summary = await api.exportBackupBundle({
        destPath: dest,
        includeCovers: exportIncludeCovers,
        includeSaves: exportIncludeSaves,
      });
      const sizeText =
        summary.totalBytes < 1024 * 1024
          ? `${(summary.totalBytes / 1024).toFixed(1)} KB`
          : `${(summary.totalBytes / (1024 * 1024)).toFixed(2)} MB`;
      const parts = [`${summary.gameCount} 部游戏记录`];
      if (exportIncludeSaves) parts.push(`${summary.savesExported} 份存档`);
      if (exportIncludeCovers) parts.push(`${summary.coverCount} 张封面`);
      onNotify(`备份导出成功（${parts.join("、")}，共 ${sizeText}）`);
    } catch (err) {
      onNotify(`导出备份失败: ${String(err)}`, true);
    } finally {
      setExportingBackup(false);
    }
  }

  async function handleConfirmSyncTitles() {
    setConfirmSyncTitlesOpen(false);
    if (syncingTitles) return;
    setSyncingTitles(true);
    const label = titleLanguage === "zh" ? "中文优先" : "日文优先";
    onNotify(`正在按「${label}」同步库内作品标题，请稍候...`);
    try {
      const summary = await api.syncGameTitles(titleLanguage);
      if (summary.total === 0) {
        onNotify("当前游戏库中暂无已绑定 VNDB / Bangumi ID 的作品");
      } else {
        onNotify(
          `标题同步完成：已更新 ${summary.updated} 部，无需变更 ${summary.skipped} 部${
            summary.failed > 0 ? `，未获取 ${summary.failed} 部` : ""
          }`
        );
      }
    } catch (err) {
      onNotify(`同步标题失败: ${String(err)}`, true);
    } finally {
      setSyncingTitles(false);
    }
  }

  async function handlePickImportBackup() {
    if (inspectingBackup) return;
    const picked = await pickBackupZipFile();
    if (!picked) return;
    setInspectingBackup(true);
    try {
      const manifest = await api.inspectBackupBundle(picked);
      setPendingImport({ zipPath: picked, manifest });
    } catch (err) {
      onNotify(String(err), true);
    } finally {
      setInspectingBackup(false);
    }
  }

  async function handleChangeDataDir() {
    const picked = await pickFolder("选择新的数据存储文件夹（用于存放数据库与封面缓存）");
    if (!picked) return;
    setMigratingDir(true);
    try {
      const updated = await api.changeDataDir(picked);
      onSettingsUpdated(updated);
      await onDataDirChanged();
      onNotify("数据目录已切换并生效（原有数据已安全迁移，无需重启）");
    } catch (err) {
      onNotify(`更改数据目录失败: ${String(err)}`, true);
    } finally {
      setMigratingDir(false);
    }
  }

  async function handleResetDefaultDataDir() {
    setMigratingDir(true);
    try {
      const updated = await api.changeDataDir("");
      onSettingsUpdated(updated);
      await onDataDirChanged();
      onNotify("已恢复默认数据目录位置");
    } catch (err) {
      onNotify(String(err), true);
    } finally {
      setMigratingDir(false);
    }
  }

  return (
    <div className="flex-1 overflow-y-auto px-8 py-6">
      <div className="max-w-2xl space-y-6 pb-10">
        <div>
          <h2 className="text-2xl font-bold text-zinc-100">系统设置</h2>
          <p className="text-sm text-zinc-500 mt-1">
            配置界面主题、启动页、转区超分联动与本地数据存储
          </p>
        </div>

        {/* 主题配色预设 */}
        <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <Palette className="h-5 w-5 text-fuchsia-400" />
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">
                界面主题配色
              </h3>
              <p className="text-xs text-zinc-500">
                点击色卡即时切换，支持多套护眼深色与日间浅色主题
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {THEME_PRESETS.map((preset) => {
              const active = theme === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={(e) => handleSelectTheme(preset.id, e)}
                  className={`flex items-center justify-between rounded-2xl border p-3.5 text-left transition active:scale-[0.99] cursor-pointer ${
                    preset.id === "system" ? "sm:col-span-2" : ""
                  } ${
                    active
                      ? "border-fuchsia-500 bg-fuchsia-500/10 ring-1 ring-fuchsia-500/40"
                      : "border-zinc-800 bg-zinc-950/60 hover:border-zinc-700"
                  }`}
                >
                  <div className="min-w-0 pr-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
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
        </div>

        {/* 启动默认页面 */}
        <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <Home className="h-5 w-5 text-indigo-400" />
              <div>
                <h3 className="text-sm font-semibold text-zinc-100">
                  启动默认页面
                </h3>
                <p className="text-xs text-zinc-500">
                  选择打开软件时默认进入「主页」还是直接进入「全部游戏」库
                </p>
              </div>
            </div>
            <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-950 p-1 text-xs font-medium">
              {(
                [
                  { id: "home", label: "主页" },
                  { id: "all", label: "全部游戏" },
                ] as const
              ).map((opt) => {
                const active = startupPage === opt.id;
                return (
                  <RippleButton
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setStartupPage(opt.id);
                      void persistSettings({ startupPage: opt.id });
                    }}
                    className={`rounded-lg border px-3.5 py-1.5 transition-all duration-200 active:scale-[0.96] cursor-pointer ${
                      active
                        ? "border-fuchsia-500/30 bg-fuchsia-500/20 text-fuchsia-200 shadow-[0_0_14px_-4px_rgba(217,70,239,0.35)]"
                        : "border-transparent text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
                    }`}
                  >
                    <span className="relative z-10">{opt.label}</span>
                  </RippleButton>
                );
              })}
            </div>
          </div>
        </div>

        {/* 关闭主窗口行为 */}
        <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <Power className="h-5 w-5 text-fuchsia-400" />
              <div>
                <h3 className="text-sm font-semibold text-zinc-100">
                  关闭主窗口时
                </h3>
                <p className="text-xs text-zinc-500">
                  控制点击窗口右上角关闭按钮后的行为；最小化到托盘可在后台持续统计游玩时长
                </p>
              </div>
            </div>
            <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-950 p-1 text-xs font-medium">
              {(
                [
                  { id: "ask", label: "每次询问" },
                  { id: "tray", label: "最小化到托盘" },
                  { id: "exit", label: "直接退出" },
                ] as const
              ).map((opt) => {
                const active = closeAction === opt.id;
                return (
                  <RippleButton
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setCloseAction(opt.id);
                      void persistSettings({ closeAction: opt.id });
                    }}
                    className={`rounded-lg border px-3 py-1.5 transition-all duration-200 active:scale-[0.96] cursor-pointer ${
                      active
                        ? "border-fuchsia-500/30 bg-fuchsia-500/20 text-fuchsia-200 shadow-[0_0_14px_-4px_rgba(217,70,239,0.35)]"
                        : "border-transparent text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
                    }`}
                  >
                    <span className="relative z-10">{opt.label}</span>
                  </RippleButton>
                );
              })}
            </div>
          </div>
        </div>

        {/* 界面动效偏好 */}
        <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-6">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <Sparkles className="h-5 w-5 text-fuchsia-400" />
              <div>
                <h3 className="text-sm font-semibold text-zinc-100">
                  精简界面动效
                </h3>
                <p className="text-xs text-zinc-500">
                  关闭过渡缩放、卡片微光倾角、波纹切主题与抽签动画，切换为极简静谧模式（也会自动尊重系统“减弱动态效果”设置）
                </p>
              </div>
            </div>
            <input
              type="checkbox"
              checked={reducedMotion}
              onChange={(e) => onToggleReducedMotion(e.target.checked)}
              className="h-5 w-5 accent-fuchsia-500 cursor-pointer"
            />
          </div>
        </div>

        {/* 快速上手引导 */}
        <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <BookOpen className="h-5 w-5 text-indigo-400" />
              <div>
                <h3 className="text-sm font-semibold text-zinc-100">
                  使用引导教程
                </h3>
                <p className="text-xs text-zinc-500">
                  随时重新查看批量扫描导入、快捷手势与隐私保护等上手介绍
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenOnboarding}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-800/80 px-4 py-2 text-xs font-medium text-zinc-200 hover:border-fuchsia-500/40 hover:bg-zinc-800 active:scale-[0.98] transition cursor-pointer"
            >
              <BookOpen className="h-3.5 w-3.5 text-fuchsia-400" />
              查看使用引导
            </button>
          </div>
        </div>

        {/* 转区工具配置 */}
        <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <Globe className="h-5 w-5 text-indigo-400" />
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">
                Locale Emulator (LE) 路径
              </h3>
              <p className="text-xs text-zinc-500">
                用于以日区环境启动日文 Galgame，建议选择 LEProc.exe（若选 LEGUI.exe 会自动切换同目录 LEProc.exe）
              </p>
            </div>
          </div>

          <div className="flex gap-2">
            <input
              value={lePath}
              onChange={(e) => {
                const val = e.target.value;
                setLePath(val);
                schedulePathPersist({ lePath: val });
              }}
              onBlur={() => {
                if (lePath.trim() !== settings.lePath) {
                  void persistSettings({ lePath });
                }
              }}
              placeholder="例如 C:\gal\Locale.Emulator.2.5.0.1\LEProc.exe"
              className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:border-fuchsia-500"
            />
            <button
              onClick={handlePickLe}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-800 px-4 py-2.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700 transition cursor-pointer"
            >
              <FolderOpen className="h-4 w-4 text-fuchsia-400" />
              选择文件
            </button>
          </div>
        </div>

        {/* Magpie 超分联动 */}
        <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <Maximize2 className="h-5 w-5 text-fuchsia-400" />
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">
                Magpie 超分辨率联动
              </h3>
              <p className="text-xs text-zinc-500">
                启动游戏时自动检测并拉起 Magpie.exe
              </p>
            </div>
          </div>

          <div className="flex gap-2">
            <input
              value={magpiePath}
              onChange={(e) => {
                const val = e.target.value;
                setMagpiePath(val);
                schedulePathPersist({ magpiePath: val });
              }}
              onBlur={() => {
                if (magpiePath.trim() !== settings.magpiePath) {
                  void persistSettings({ magpiePath });
                }
              }}
              placeholder="例如 C:\gal\magpie\Magpie.exe"
              className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:border-fuchsia-500"
            />
            <button
              onClick={handlePickMagpie}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-800 px-4 py-2.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700 transition cursor-pointer"
            >
              <FolderOpen className="h-4 w-4 text-fuchsia-400" />
              选择文件
            </button>
          </div>

          <label className="inline-flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={defaultMagpie}
              onChange={(e) => {
                const next = e.target.checked;
                setDefaultMagpie(next);
                void persistSettings({ defaultMagpie: next });
              }}
              className="h-4 w-4 accent-fuchsia-500"
            />
            默认所有游戏启动时自动联动开启 Magpie
          </label>
        </div>

        {/* 自动封面补全与优先数据源 */}
        <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <ImageDown className="h-5 w-5 text-indigo-400" />
              <div>
                <h3 className="text-sm font-semibold text-zinc-100">
                  自动补全缺失封面与优先数据源
                </h3>
                <p className="text-xs text-zinc-500">
                  启动时自动检测本地缺失的封面，并按下方所选数据源拉取缓存到本地
                </p>
              </div>
            </div>
            <input
              type="checkbox"
              checked={autoFetchCovers}
              onChange={(e) => {
                const next = e.target.checked;
                setAutoFetchCovers(next);
                void persistSettings({ autoFetchCovers: next });
              }}
              className="h-5 w-5 accent-fuchsia-500 cursor-pointer"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800/80 bg-zinc-950/60 px-3.5 py-2.5">
            <div>
              <div className="text-xs font-medium text-zinc-200">
                优先数据源
              </div>
              <div className="text-[11px] text-zinc-500">
                优先使用所选数据源，未找到时自动尝试另一数据源
              </div>
            </div>
            <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-950 p-1 text-xs font-medium">
              {(
                [
                  { id: "vndb", label: "VNDB 优先" },
                  { id: "bangumi", label: "Bangumi 优先" },
                ] as const
              ).map((opt) => {
                const active = preferredSource === opt.id;
                return (
                  <RippleButton
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setPreferredSource(opt.id);
                      void persistSettings({ preferredSource: opt.id });
                    }}
                    className={`rounded-lg border px-3 py-1 transition-all duration-200 active:scale-[0.96] cursor-pointer ${
                      active
                        ? "border-fuchsia-500/30 bg-fuchsia-500/20 text-fuchsia-200 shadow-[0_0_12px_-3px_rgba(217,70,239,0.35)]"
                        : "border-transparent text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
                    }`}
                  >
                    <span className="relative z-10">{opt.label}</span>
                  </RippleButton>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800/80 bg-zinc-950/60 px-3.5 py-2.5">
            <div>
              <div className="text-xs font-medium text-zinc-200">
                导入 / 刮削标题语言
              </div>
              <div className="text-[11px] text-zinc-500">
                VNDB 与 Bangumi 均支持优先提取中文名；切换后可一键同步已有游戏库标题
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-950 p-1 text-xs font-medium">
                {(
                  [
                    { id: "zh", label: "中文优先" },
                    { id: "ja", label: "日文优先" },
                  ] as const
                ).map((opt) => {
                  const active = titleLanguage === opt.id;
                  return (
                    <RippleButton
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setTitleLanguage(opt.id);
                        void persistSettings({ titleLanguage: opt.id });
                      }}
                      className={`rounded-lg border px-3 py-1 transition-all duration-200 active:scale-[0.96] cursor-pointer ${
                        active
                          ? "border-fuchsia-500/30 bg-fuchsia-500/20 text-fuchsia-200 shadow-[0_0_12px_-3px_rgba(217,70,239,0.35)]"
                          : "border-transparent text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200"
                      }`}
                    >
                      <span className="relative z-10">{opt.label}</span>
                    </RippleButton>
                  );
                })}
              </div>
              <button
                type="button"
                disabled={syncingTitles}
                onClick={() => setConfirmSyncTitlesOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-fuchsia-500/30 bg-fuchsia-500/15 px-3 py-1.5 text-xs font-medium text-fuchsia-200 hover:bg-fuchsia-500/25 active:scale-[0.98] transition disabled:opacity-50 cursor-pointer"
                title="按当前中日偏好批量刷新库内已有作品标题"
              >
                {syncingTitles ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Languages className="h-3.5 w-3.5" />
                )}
                {syncingTitles ? "同步中..." : "同步已有标题"}
              </button>
            </div>
          </div>

          <button
            onClick={onSyncMissingCovers}
            disabled={syncingCovers}
            className="inline-flex items-center gap-2 rounded-xl border border-indigo-500/30 bg-indigo-500/15 px-4 py-2 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25 transition disabled:opacity-50 cursor-pointer"
          >
            {syncingCovers ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <ImageDown className="h-4 w-4" />
            )}
            {syncingCovers ? "正在后台补全封面..." : "立即扫描并补全缺失封面"}
          </button>
        </div>

        {/* 隐私设置 */}
        <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Shield className="h-5 w-5 text-fuchsia-400" />
              <div>
                <h3 className="text-sm font-semibold text-zinc-100">
                  默认开启 NSFW 封面模糊
                </h3>
                <p className="text-xs text-zinc-500">
                  自动模糊标记为 NSFW 的游戏封面，防止屏幕共享或旁人路过社死
                </p>
              </div>
            </div>
            <input
              type="checkbox"
              checked={nsfwBlur}
              onChange={(e) => {
                const next = e.target.checked;
                setNsfwBlur(next);
                void persistSettings({ nsfwBlur: next });
              }}
              className="h-5 w-5 accent-fuchsia-500 cursor-pointer"
            />
          </div>
        </div>

        {/* 本地数据库信息 */}
        <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-6 space-y-3">
          <div className="flex items-center gap-2.5">
            <Database className="h-5 w-5 text-emerald-400" />
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">
                本地数据与封面缓存
              </h3>
              <p className="text-xs text-zinc-500">
                所有游戏数据保存在便携目录下的 SQLite 数据库（galmanager.db）中
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl bg-zinc-950/80 px-3.5 py-2.5">
            <code
              className="min-w-0 flex-1 truncate text-xs text-zinc-400"
              title={settings.dataDir}
            >
              {settings.dataDir}
            </code>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={migratingDir}
                onClick={handleChangeDataDir}
                className="inline-flex items-center gap-1.5 rounded-lg border border-fuchsia-500/30 bg-fuchsia-500/15 px-3 py-1.5 text-xs font-medium text-fuchsia-200 hover:bg-fuchsia-500/25 active:scale-[0.98] transition disabled:opacity-50 cursor-pointer"
              >
                {migratingDir ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FolderOpen className="h-3.5 w-3.5" />
                )}
                {migratingDir ? "迁移中..." : "更改位置"}
              </button>
              <button
                type="button"
                disabled={migratingDir}
                onClick={handleResetDefaultDataDir}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 transition disabled:opacity-50 cursor-pointer"
                title="恢复到软件默认 data 目录"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                默认
              </button>
              <button
                type="button"
                onClick={handleOpenDataDir}
                className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 transition cursor-pointer"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                打开目录
              </button>
            </div>
          </div>
          <p className="text-[11px] text-zinc-500">
            若目标目录为空，会自动将当前数据库与封面安全复制过去；若目标目录已有旧数据，则直接读取而不覆盖。
          </p>

          <div className="pt-2 border-t border-zinc-800/80 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-medium text-zinc-200">
                一键导出 / 异地导入备份包
              </div>
              <div className="text-[11px] text-zinc-500">
                打包 GalManager 数据、封面与全部已配置路径的游戏存档到单个 .zip，方便存 U 盘异地恢复
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={exportingBackup}
                onClick={() => setExportModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-3.5 py-2 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25 active:scale-[0.98] transition disabled:opacity-50 cursor-pointer"
              >
                {exportingBackup ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Archive className="h-3.5 w-3.5" />
                )}
                {exportingBackup ? "打包导出中..." : "一键导出备份"}
              </button>
              <button
                type="button"
                disabled={inspectingBackup}
                onClick={handlePickImportBackup}
                className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-500/30 bg-indigo-500/15 px-3.5 py-2 text-xs font-medium text-indigo-200 hover:bg-indigo-500/25 active:scale-[0.98] transition disabled:opacity-50 cursor-pointer"
              >
                {inspectingBackup ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ArchiveRestore className="h-3.5 w-3.5" />
                )}
                {inspectingBackup ? "解析中..." : "一键导入恢复"}
              </button>
            </div>
          </div>
        </div>

        {/* 软件版本与联网更新 */}
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-fuchsia-500/15 text-fuchsia-300">
                <ArrowUpCircle className="h-4 w-4" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold text-zinc-100">
                    版本与联网更新
                  </h3>
                  <span className="rounded-md bg-zinc-800 px-2 py-0.5 font-mono text-[11px] text-zinc-300">
                    v{appVersion || "0.1.0"}
                  </span>
                  <span className="rounded-md bg-indigo-500/15 px-2 py-0.5 text-[11px] text-indigo-300">
                    {installMode === "installer" ? "安装版" : "绿色便携版"}
                  </span>
                </div>
                <p className="text-xs text-zinc-400">
                  {availableUpdate?.hasUpdate
                    ? `检测到新版本 v${availableUpdate.latestVersion}，支持软件内下载并无损升级`
                    : "自动连接 GitHub Releases 检查最新版本，更新不影响本地数据"}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {availableUpdate?.hasUpdate && (
                <RippleButton
                  type="button"
                  onClick={onOpenUpdateModal}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-3.5 py-2 text-xs font-medium text-white shadow-md shadow-fuchsia-500/20 hover:brightness-110 active:scale-[0.98] transition cursor-pointer"
                >
                  <span className="relative z-10 inline-flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5" />
                    查看 v{availableUpdate.latestVersion}
                  </span>
                </RippleButton>
              )}
              <button
                type="button"
                disabled={checkingUpdate}
                onClick={onCheckUpdates}
                className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-950/80 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 active:scale-[0.98] transition disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${checkingUpdate ? "animate-spin text-fuchsia-400" : ""}`}
                />
                {checkingUpdate ? "检查中..." : "检查更新"}
              </button>
              <button
                type="button"
                onClick={() =>
                  openExternalUrl("https://github.com/DongZhouDZ/GalManager").catch(
                    (e) => onNotify(`打开链接失败：${String(e)}`, true)
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-800 bg-zinc-950/80 px-3 py-2 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 transition cursor-pointer"
                title="访问 GitHub 仓库主页"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                GitHub
              </button>
            </div>
          </div>
        </div>
      </div>

      <AnimatePresence>
        {exportModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: EASE_OUT }}
            onClick={() => setExportModalOpen(false)}
            className="fixed inset-0 z-[125] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 6 }}
              transition={SPRING_GENTLE}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-3xl border border-zinc-800 bg-zinc-950 p-6 shadow-2xl shadow-black/80"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-emerald-500/30 bg-emerald-500/15 text-emerald-400">
                    <Archive className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-semibold text-zinc-100">
                      导出迁移备份包
                    </h3>
                    <p className="text-xs text-zinc-500">
                      选择要打包进 .zip 备份文件的内容
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setExportModalOpen(false)}
                  className="rounded-lg p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 transition cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-4 space-y-2.5">
                <div className="flex items-start gap-3 rounded-2xl border border-fuchsia-500/40 bg-fuchsia-500/10 p-3.5">
                  <input
                    type="checkbox"
                    checked
                    disabled
                    className="mt-0.5 h-4 w-4 accent-fuchsia-500"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                      <Database className="h-4 w-4 text-emerald-400" />
                      GalManager 数据库
                      <span className="rounded-full bg-zinc-800 px-2 py-0.5 text-[10px] font-medium text-zinc-400">
                        必选
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-zinc-400">
                      包含游戏库元数据、游玩时长统计、收藏夹、个人评分与笔记。
                    </p>
                  </div>
                </div>

                <label
                  className={`flex items-start gap-3 rounded-2xl border p-3.5 transition cursor-pointer ${
                    exportIncludeSaves
                      ? "border-fuchsia-500/50 bg-fuchsia-500/10"
                      : "border-zinc-800 bg-zinc-900/60 hover:border-zinc-700"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={exportIncludeSaves}
                    onChange={(e) => setExportIncludeSaves(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-fuchsia-500 cursor-pointer"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                      <HardDrive className="h-4 w-4 text-indigo-400" />
                      游戏存档
                    </div>
                    <p className="mt-0.5 text-xs text-zinc-400">
                      打包全部已配置存档路径的游戏存档，异地导入时自动归位。
                    </p>
                  </div>
                </label>

                <label
                  className={`flex items-start gap-3 rounded-2xl border p-3.5 transition cursor-pointer ${
                    exportIncludeCovers
                      ? "border-fuchsia-500/50 bg-fuchsia-500/10"
                      : "border-zinc-800 bg-zinc-900/60 hover:border-zinc-700"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={exportIncludeCovers}
                    onChange={(e) => setExportIncludeCovers(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-fuchsia-500 cursor-pointer"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
                      <ImageDown className="h-4 w-4 text-fuchsia-400" />
                      本地封面缓存
                    </div>
                    <p className="mt-0.5 text-xs text-zinc-400">
                      默认不勾选以大幅减小备份体积；异地导入后软件会自动联网补全缺失封面（如新电脑无网络或有大量自定义本地封面可勾选）。
                    </p>
                  </div>
                </label>
              </div>

              <div className="mt-6 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setExportModalOpen(false)}
                  className="rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-2 text-xs font-medium text-zinc-300 hover:bg-zinc-800 transition cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={handleConfirmExportBackup}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-5 py-2 text-xs font-medium text-white shadow-lg shadow-fuchsia-500/20 hover:brightness-110 active:scale-[0.98] transition cursor-pointer"
                >
                  <Archive className="h-3.5 w-3.5" />
                  选择位置并导出
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {confirmSyncTitlesOpen && (
          <ConfirmDialog
            title={`按「${titleLanguage === "zh" ? "中文优先" : "日文优先"}」同步已有标题`}
            description="将遍历库中已绑定 VNDB / Bangumi ID 的作品，按当前语言偏好批量更新主标题与副标题（绝不会改动封面、评分、个人笔记和游玩时长；未绑定外部 ID 的手动条目保持不变）。"
            confirmText="开始同步"
            danger={false}
            onConfirm={handleConfirmSyncTitles}
            onCancel={() => setConfirmSyncTitlesOpen(false)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {pendingImport && (
          <BackupImportModal
            zipPath={pendingImport.zipPath}
            manifest={pendingImport.manifest}
            onImported={onDataDirChanged}
            onClose={() => setPendingImport(null)}
            onNotify={onNotify}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
