import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  ArrowLeftRight,
  CheckSquare,
  EyeOff,
  Filter,
  FolderMinus,
  FolderSearch,
  Globe,
  LayoutGrid,
  List,
  Maximize2,
  Plus,
  Search,
  SlidersHorizontal,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { api, formatPlayTime, pickImageFile } from "./api";
import { AddToCollectionModal } from "./components/AddToCollectionModal";
import { BatchImportModal } from "./components/BatchImportModal";
import {
  CloseConfirmModal,
  type CloseModalMode,
} from "./components/CloseConfirmModal";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { CustomSelect } from "./components/CustomSelect";
import {
  GameContextMenu,
  type ContextMenuState,
} from "./components/GameContextMenu";
import { GameDetail } from "./components/GameDetail";
import { GameGrid } from "./components/GameGrid";
import { GameModal } from "./components/GameModal";
import { HomeView } from "./components/HomeView";
import {
  InputContextMenu,
  type InputContextMenuState,
} from "./components/InputContextMenu";
import { JournalEditorModal } from "./components/JournalEditorModal";
import { JournalLightboxModal } from "./components/JournalLightboxModal";
import { JournalView } from "./components/JournalView";
import {
  EMPTY_LIBRARY_FILTERS,
  LibraryFilterBar,
  countActiveFilters,
  type LibraryFilters,
} from "./components/LibraryFilterBar";
import { OnboardingModal } from "./components/OnboardingModal";
import { PendingScreenshotsModal } from "./components/PendingScreenshotsModal";
import { RippleButton } from "./components/RippleButton";
import { SettingsView } from "./components/SettingsView";
import { Sidebar } from "./components/Sidebar";
import { StatsView } from "./components/StatsView";
import { UpdateModal } from "./components/UpdateModal";
import {
  EASE_OUT,
  PAGE_TRANSITION,
  SPRING_GENTLE,
  applyThemeWithRipple,
  loadReducedMotion,
  resolveEffectiveTheme,
  saveReducedMotion,
} from "./motion";
import {
  STATUS_META,
  type AppSettings,
  type Collection,
  type CoverUpdatedPayload,
  type Game,
  type GameStatus,
  type JournalEntry,
  type JournalImageInput,
  type MetadataUpdatedPayload,
  type NavSection,
  type PendingScreenshot,
  type RunningGameInfo,
  type SessionEndedPayload,
  type SortOption,
  type StatsPeriodMode,
  type ThemeId,
  type UpdateInfo,
  type ViewMode,
} from "./types";
import "./App.css";

interface Toast {
  id: number;
  message: string;
  isError?: boolean;
  durationMs?: number;
  action?: {
    label: string;
    onClick: () => void;
  };
}

const NAV_TITLES: Record<NavSection, string> = {
  home: "主页",
  all: "全部游戏",
  playing: "正在游玩",
  completed: "已通关",
  unplayed: "未开始",
  shelved: "已搁置",
  journal: "游玩履历",
  stats: "统计总览",
  settings: "系统设置",
};

/** 将 YYYY-MM-DD / YYYY-MM / YYYY 等发售日期归一化为 8 位数字便于排序，空值返回 "" */
function normalizeReleaseDateKey(raw: string | null | undefined): string {
  if (!raw) return "";
  const m = raw.trim().match(/^(\d{4})(?:[-/.年](\d{1,2}))?(?:[-/.月](\d{1,2}))?/);
  if (!m) return "";
  const y = m[1];
  const mo = (m[2] ?? "00").padStart(2, "0");
  const d = (m[3] ?? "00").padStart(2, "0");
  return `${y}${mo}${d}`;
}

function App() {
  const [games, setGames] = useState<Game[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [activeCollectionId, setActiveCollectionId] = useState<string | null>(
    null
  );
  const [collectionModal, setCollectionModal] = useState<{
    mode: "create" | "rename";
    target?: Collection;
  } | null>(null);
  const [collectionNameInput, setCollectionNameInput] = useState("");
  const [deletingCollection, setDeletingCollection] =
    useState<Collection | null>(null);
  const [settings, setSettings] = useState<AppSettings>({
    lePath: "",
    magpiePath: "",
    defaultMagpie: false,
    nsfwBlur: false,
    autoFetchCovers: true,
    preferredSource: "vndb",
    titleLanguage: "zh",
    theme: "slate",
    startupPage: "home",
    closeAction: "ask",
    dataDir: "",
    hotkeyEnabled: true,
    screenshotHotkey: "Ctrl+Alt+S",
    quickNoteHotkey: "Ctrl+Alt+D",
    captureMode: "auto",
    captureFormat: "jpg",
    postSessionJournalPrompt: true,
  });
  const [runningGames, setRunningGames] = useState<RunningGameInfo[]>([]);
  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>([]);
  const [pendingScreenshots, setPendingScreenshots] = useState<
    PendingScreenshot[]
  >([]);
  const [pendingModalState, setPendingModalState] = useState<{
    initialGameId?: string | null;
    defaultDuration?: number;
  } | null>(null);
  const [journalEditorState, setJournalEditorState] = useState<{
    editing?: JournalEntry | null;
    defaultGameId?: string | null;
    defaultDuration?: number;
    defaultImages?: JournalImageInput[];
    pendingSourceShots?: { id: string; imagePath: string }[];
  } | null>(null);
  const [journalLightbox, setJournalLightbox] = useState<{
    entry: JournalEntry;
    imageIndex?: number;
  } | null>(null);
  const [deletingJournalEntry, setDeletingJournalEntry] =
    useState<JournalEntry | null>(null);
  const [journalFilterGameId, setJournalFilterGameId] = useState<string | null>(
    null
  );
  const [closeModalMode, setCloseModalMode] = useState<CloseModalMode | null>(
    null
  );
  const gamesRef = useRef(games);
  gamesRef.current = games;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const runningGamesRef = useRef(runningGames);
  runningGamesRef.current = runningGames;
  const runningSeqRef = useRef(0);
  const [activeNav, setActiveNav] = useState<NavSection>("home");
  const [statsPeriod, setStatsPeriod] = useState<StatsPeriodMode>("month");
  const [selectedGameId, setSelectedGameId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [libraryFilters, setLibraryFilters] = useState<LibraryFilters>(
    EMPTY_LIBRARY_FILTERS
  );
  const [filterBarOpen, setFilterBarOpen] = useState(false);
  const [sortBy, setSortBy] = useState<SortOption>("recent");
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const libraryScrollTopRef = useRef<number>(0);

  const [modalOpen, setModalOpen] = useState(false);
  const [batchImportOpen, setBatchImportOpen] = useState(false);
  const [addToCollectionOpen, setAddToCollectionOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem("galmanager.onboardingSeen") !== "1";
    } catch {
      return false;
    }
  });
  const [editingGame, setEditingGame] = useState<Game | null>(null);
  const [deletingGame, setDeletingGame] = useState<Game | null>(null);
  const [batchDeletingIds, setBatchDeletingIds] = useState<string[] | null>(
    null
  );
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [inputContextMenu, setInputContextMenu] =
    useState<InputContextMenuState | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [lastSelectedId, setLastSelectedId] = useState<string | null>(null);
  const [syncingCovers, setSyncingCovers] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [reducedMotion, setReducedMotion] = useState<boolean>(() =>
    loadReducedMotion()
  );
  const [appVersion, setAppVersion] = useState("0.1.0");
  const [installMode, setInstallMode] = useState<"installer" | "portable">(
    "portable"
  );
  const [availableUpdate, setAvailableUpdate] = useState<UpdateInfo | null>(
    null
  );
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);

  async function handleCheckUpdates(silent = false) {
    if (checkingUpdate) return;
    setCheckingUpdate(true);
    try {
      const info = await api.checkForUpdates();
      setAppVersion(info.currentVersion);
      setInstallMode(info.installMode);
      setAvailableUpdate(info);
      if (info.hasUpdate) {
        if (!silent) {
          setUpdateModalOpen(true);
        }
      } else if (!silent) {
        notify(`当前已是最新版本 (v${info.currentVersion})`);
      }
    } catch (e) {
      if (!silent) {
        notify(`检查更新失败：${String(e)}`, true);
      }
    } finally {
      setCheckingUpdate(false);
    }
  }

  useEffect(() => {
    api
      .getAppVersion()
      .then(([ver, mode]) => {
        setAppVersion(ver);
        setInstallMode(mode);
      })
      .catch(() => {});

    const timer = window.setTimeout(() => {
      handleCheckUpdates(true);
    }, 3000);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function scheduleToastDismiss(id: number, delayMs = 4000) {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, delayMs);
  }

  function notify(
    message: string,
    isError = false,
    options?: {
      durationMs?: number;
      action?: Toast["action"];
    }
  ) {
    const id = Date.now();
    const durationMs = options?.durationMs ?? 4000;
    setToast({
      id,
      message,
      isError,
      durationMs,
      action: options?.action,
    });
    scheduleToastDismiss(id, durationMs);
  }

  function handleToggleReducedMotion(val: boolean) {
    setReducedMotion(val);
    saveReducedMotion(val);
    notify(val ? "已开启精简动效模式" : "已恢复完整动效");
  }

  async function refreshAll() {
    const seq = ++runningSeqRef.current;
    try {
      const [gList, colList, st, running, jList, pendingList] =
        await Promise.all([
          api.listGames(),
          api.listCollections(),
          api.getSettings(),
          api.getRunningGames(),
          api.listJournalEntries(),
          api.listPendingScreenshots().catch(() => [] as PendingScreenshot[]),
        ]);
      setGames(gList);
      setCollections(colList);
      setSettings(st);
      if (seq === runningSeqRef.current) {
        setRunningGames(running);
      }
      setJournalEntries(jList);
      setPendingScreenshots(pendingList);
    } catch (err) {
      notify(`加载数据失败: ${String(err)}`, true);
    }
  }

  async function runCoverSync(silent: boolean) {
    setSyncingCovers(true);
    try {
      const summary = await api.syncMissingCovers();
      if (summary.updated > 0) {
        notify(
          `已自动补全 ${summary.updated} 张缺失封面${
            summary.failed > 0 ? `（${summary.failed} 张未匹配）` : ""
          }`
        );
      } else if (!silent) {
        notify(
          summary.missing === 0
            ? "所有游戏封面均已完整缓存到本地"
            : `检测到 ${summary.missing} 张缺失封面，但未能匹配到在线图片`
        );
      }
    } catch (err) {
      if (!silent) notify(String(err), true);
    } finally {
      setSyncingCovers(false);
    }
  }

  useEffect(() => {
    document.documentElement.dataset.reducedMotion = reducedMotion
      ? "true"
      : "false";
  }, [reducedMotion]);

  useEffect(() => {
    const syncTheme = () => {
      const effective = resolveEffectiveTheme(settings.theme || "slate");
      if (document.documentElement.dataset.theme !== effective) {
        document.documentElement.dataset.theme = effective;
      }
      void api.setWindowTheme(effective).catch(() => {});
    };
    syncTheme();

    if (settings.theme !== "system" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const handleChange = () => syncTheme();
    mq.addEventListener("change", handleChange);
    return () => mq.removeEventListener("change", handleChange);
  }, [settings.theme]);

  useEffect(() => {
    const initSeq = ++runningSeqRef.current;
    (async () => {
      try {
        const [gList, colList, st, running, jList, pendingList] =
        await Promise.all([
          api.listGames(),
          api.listCollections(),
          api.getSettings(),
          api.getRunningGames(),
          api.listJournalEntries(),
          api.listPendingScreenshots().catch(() => [] as PendingScreenshot[]),
        ]);
        setGames(gList);
        setCollections(colList);
        setSettings(st);
        if (initSeq === runningSeqRef.current) {
          setRunningGames(running);
        }
        setJournalEntries(jList);
        setPendingScreenshots(pendingList);
        setActiveNav(st.startupPage === "all" ? "all" : "home");
        const effectiveTheme = resolveEffectiveTheme(st.theme || "slate");
        document.documentElement.dataset.theme = effectiveTheme;
        void api.setWindowTheme(effectiveTheme).catch(() => {});
        if (st.autoFetchCovers) {
          runCoverSync(true);
        }
      } catch (err) {
        notify(`加载数据失败: ${String(err)}`, true);
      }
    })();

    const unlistenSession = listen<SessionEndedPayload>(
      "game-session-ended",
      (event) => {
        const { gameId, durationSeconds, saved, error } = event.payload;
        refreshAll();
        const gameTitle =
          gamesRef.current.find((g) => g.id === gameId)?.title ?? "这部作品";
        if (saved === false) {
          notify(
            `记录「${gameTitle}」本次游玩时长失败${error ? `：${error}` : ""}`,
            true
          );
          return;
        }
        if (durationSeconds === 0) {
          if (error) {
            notify(error, false);
          }
          return;
        }
        void api
          .listPendingScreenshots(gameId)
          .then((gamePending) => {
            if (gamePending.length > 0) {
              notify(
                `刚结束了「${gameTitle}」的游玩（+${formatPlayTime(
                  durationSeconds
                )}），本局暂存了 ${gamePending.length} 张截图，要挑选整理成履历吗？`,
                false,
                {
                  durationMs: 12000,
                  action: {
                    label: `挑选截图 (${gamePending.length})`,
                    onClick: () => {
                      setPendingModalState({
                        initialGameId: gameId,
                        defaultDuration: durationSeconds,
                      });
                    },
                  },
                }
              );
              return;
            }
            if (
              durationSeconds >= 5 &&
              settingsRef.current.postSessionJournalPrompt !== false
            ) {
              notify(
                `刚结束了「${gameTitle}」的游玩（+${formatPlayTime(
                  durationSeconds
                )}），要顺手记一笔吗？`,
                false,
                {
                  durationMs: 8000,
                  action: {
                    label: "记一笔",
                    onClick: () => {
                      setJournalEditorState({
                        defaultGameId: gameId,
                        defaultDuration: durationSeconds,
                      });
                    },
                  },
                }
              );
            }
          })
          .catch(() => {});
      }
    );

    const unlistenPendingShots = listen("pending-screenshots-updated", () => {
      api
        .listPendingScreenshots()
        .then(setPendingScreenshots)
        .catch(() => {});
    });

    const unlistenJournal = listen("journal-updated", () => {
      api
        .listJournalEntries()
        .then((list) => {
          setJournalEntries(list);
          setJournalLightbox((prev) => {
            if (!prev) return null;
            const refreshed = list.find((e) => e.id === prev.entry.id);
            return refreshed ? { ...prev, entry: refreshed } : null;
          });
        })
        .catch(() => {});
    });

    const unlistenCover = listen<CoverUpdatedPayload>(
      "cover-updated",
      (event) => {
        const { gameId, coverPath } = event.payload;
        setGames((prev) =>
          prev.map((g) => (g.id === gameId ? { ...g, coverPath } : g))
        );
      }
    );

    const unlistenMetadata = listen<MetadataUpdatedPayload>(
      "game-metadata-updated",
      (event) => {
        const { game } = event.payload;
        setGames((prev) => prev.map((g) => (g.id === game.id ? game : g)));
      }
    );

    const unlistenClose = listen<string>("app-close-requested", (event) => {
      const source = event.payload;
      const curSettings = settingsRef.current;
      const hasRunning = runningGamesRef.current.length > 0;

      if (source === "tray-quit") {
        if (hasRunning) {
          setCloseModalMode("running-exit");
        } else {
          api.exitApp().catch(() => {});
        }
        return;
      }

      if (curSettings.closeAction === "tray") {
        api.hideToTray().catch(() => {});
        return;
      }
      if (curSettings.closeAction === "exit") {
        if (hasRunning) {
          setCloseModalMode("running-exit");
        } else {
          api.exitApp().catch(() => {});
        }
        return;
      }
      // closeAction === "ask"：首次点叉弹出选择框
      setCloseModalMode("ask");
    });

    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      unlistenSession.then((fn) => fn());
      unlistenPendingShots.then((fn) => fn());
      unlistenJournal.then((fn) => fn());
      unlistenCover.then((fn) => fn());
      unlistenMetadata.then((fn) => fn());
      unlistenClose.then((fn) => fn());
    };
  }, []);

  // 全局分层返回：支持 Gal 玩家右键空白处返回、大众 Esc 返回、以及鼠标侧键后退
  useEffect(() => {
    const isTextEditableInput = (
      target: EventTarget | null
    ): HTMLInputElement | HTMLTextAreaElement | null => {
      if (target instanceof HTMLTextAreaElement) return target;
      if (target instanceof HTMLInputElement) {
        const nonTextTypes = new Set([
          "checkbox",
          "radio",
          "range",
          "color",
          "file",
          "button",
          "submit",
          "reset",
          "hidden",
          "date",
          "time",
          "datetime-local",
        ]);
        if (!nonTextTypes.has(target.type)) return target;
      }
      return null;
    };

    const stepBackOneLevel = () => {
      if (inputContextMenu) {
        setInputContextMenu(null);
        return;
      }
      if (closeModalMode) {
        setCloseModalMode(null);
        return;
      }
      if (contextMenu) {
        setContextMenu(null);
        return;
      }
      if (deletingGame) {
        setDeletingGame(null);
        return;
      }
      if (deletingJournalEntry) {
        setDeletingJournalEntry(null);
        return;
      }
      if (journalEditorState) {
        setJournalEditorState(null);
        return;
      }
      if (journalLightbox) {
        setJournalLightbox(null);
        return;
      }
      if (deletingCollection) {
        setDeletingCollection(null);
        return;
      }
      if (batchDeletingIds && batchDeletingIds.length > 0) {
        setBatchDeletingIds(null);
        return;
      }
      if (collectionModal) {
        setCollectionModal(null);
        return;
      }
      if (onboardingOpen) {
        handleCloseOnboarding();
        return;
      }
      if (batchImportOpen) {
        setBatchImportOpen(false);
        return;
      }
      if (addToCollectionOpen) {
        setAddToCollectionOpen(false);
        return;
      }
      if (modalOpen) {
        setModalOpen(false);
        setEditingGame(null);
        return;
      }
      if (selectedGameId) {
        setSelectedGameId(null);
        return;
      }
      if (selectedIds.size > 0) {
        setSelectedIds(new Set());
      }
    };

    const handleGlobalContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      const textInput = isTextEditableInput(e.target);
      if (textInput) {
        setContextMenu(null);
        setInputContextMenu({
          target: textInput,
          x: e.clientX,
          y: e.clientY,
        });
        return;
      }
      const el = e.target as HTMLElement | null;
      if (
        el &&
        (el.tagName === "INPUT" ||
          el.tagName === "TEXTAREA" ||
          el.isContentEditable)
      ) {
        return;
      }
      setInputContextMenu(null);
      stepBackOneLevel();
    };

    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // 如果已被子弹窗（如补录时长、编辑弹窗、确认弹窗、右键菜单）优先拦截处理，则不再穿透退一级
      if (e.defaultPrevented) return;
      if (
        inputContextMenu ||
        closeModalMode ||
        contextMenu ||
        deletingGame ||
        deletingJournalEntry ||
        journalEditorState ||
        journalLightbox ||
        deletingCollection ||
        (batchDeletingIds && batchDeletingIds.length > 0) ||
        collectionModal ||
        onboardingOpen ||
        batchImportOpen ||
        addToCollectionOpen ||
        modalOpen
      ) {
        if (collectionModal) setCollectionModal(null);
        return;
      }
      if (selectedGameId) {
        setSelectedGameId(null);
        return;
      }
      if (selectedIds.size > 0) {
        setSelectedIds(new Set());
      }
    };

    const handleMouseBackButton = (e: MouseEvent) => {
      // 鼠标侧键「后退」(button === 3)
      if (e.button === 3) {
        e.preventDefault();
        stepBackOneLevel();
      }
    };

    window.addEventListener("contextmenu", handleGlobalContextMenu);
    window.addEventListener("keydown", handleGlobalKeyDown);
    window.addEventListener("mouseup", handleMouseBackButton);
    return () => {
      window.removeEventListener("contextmenu", handleGlobalContextMenu);
      window.removeEventListener("keydown", handleGlobalKeyDown);
      window.removeEventListener("mouseup", handleMouseBackButton);
    };
  }, [
    inputContextMenu,
    closeModalMode,
    contextMenu,
    deletingGame,
    deletingJournalEntry,
    journalEditorState,
    journalLightbox,
    deletingCollection,
    batchDeletingIds,
    collectionModal,
    onboardingOpen,
    batchImportOpen,
    addToCollectionOpen,
    modalOpen,
    selectedGameId,
    selectedIds,
  ]);

  const runningIds = useMemo(
    () => new Set(runningGames.map((r) => r.gameId)),
    [runningGames]
  );

  const runningMap = useMemo(
    () => new Map(runningGames.map((r) => [r.gameId, r])),
    [runningGames]
  );

  const selectedGame = useMemo(
    () => games.find((g) => g.id === selectedGameId) ?? null,
    [games, selectedGameId]
  );

  const activeCollection = useMemo(
    () => collections.find((c) => c.id === activeCollectionId) ?? null,
    [collections, activeCollectionId]
  );

  const showStatusFilter = Boolean(activeCollection) || activeNav === "all";
  const activeFilterCount = useMemo(
    () => countActiveFilters(libraryFilters, showStatusFilter),
    [libraryFilters, showStatusFilter]
  );
  const hasActiveFilters = activeFilterCount > 0;

  // 当前导航/收藏夹的基础范围列表（用于为筛选器统计社团与标签候选项）
  const navScopedGames = useMemo(() => {
    const colSet = activeCollection ? new Set(activeCollection.gameIds) : null;
    return games.filter((g) => {
      if (colSet) {
        return colSet.has(g.id);
      }
      if (
        activeNav === "playing" ||
        activeNav === "completed" ||
        activeNav === "unplayed" ||
        activeNav === "shelved"
      ) {
        return g.status === activeNav;
      }
      return true;
    });
  }, [games, activeNav, activeCollection]);

  const filteredGames = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    let list = navScopedGames.filter((g) => {
      if (
        showStatusFilter &&
        libraryFilters.statuses.length > 0 &&
        !libraryFilters.statuses.includes(g.status)
      ) {
        return false;
      }
      if (
        libraryFilters.developer &&
        g.developer.trim() !== libraryFilters.developer
      ) {
        return false;
      }
      if (libraryFilters.tags.length > 0) {
        const gameTagSet = new Set(g.tags.map((t) => t.trim()));
        if (!libraryFilters.tags.every((t) => gameTagSet.has(t))) {
          return false;
        }
      }
      if (
        libraryFilters.launchType !== "all" &&
        g.launchType !== libraryFilters.launchType
      ) {
        return false;
      }
      if (!q) return true;
      return (
        g.title.toLowerCase().includes(q) ||
        g.originalTitle.toLowerCase().includes(q) ||
        g.developer.toLowerCase().includes(q) ||
        g.tags.some((t) => t.toLowerCase().includes(q))
      );
    });

    const orderMap = activeCollection
      ? new Map(activeCollection.gameIds.map((id, idx) => [id, idx]))
      : null;

    list = [...list].sort((a, b) => {
      switch (sortBy) {
        case "custom":
          if (orderMap) {
            return (
              (orderMap.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
              (orderMap.get(b.id) ?? Number.MAX_SAFE_INTEGER)
            );
          }
          return 0;
        case "playtime":
          return b.playTimeSeconds - a.playTimeSeconds;
        case "rating":
          return b.rating - a.rating;
        case "releaseDate": {
          const aKey = normalizeReleaseDateKey(a.releaseDate);
          const bKey = normalizeReleaseDateKey(b.releaseDate);
          if (!aKey && !bKey) return a.title.localeCompare(b.title, "zh-CN");
          if (!aKey) return 1;
          if (!bKey) return -1;
          const cmp = bKey.localeCompare(aKey);
          return cmp !== 0 ? cmp : a.title.localeCompare(b.title, "zh-CN");
        }
        case "added":
          return b.createdAt.localeCompare(a.createdAt);
        case "title":
          return a.title.localeCompare(b.title, "zh-CN");
        case "recent":
        default: {
          const aTime = a.lastPlayedAt || a.createdAt;
          const bTime = b.lastPlayedAt || b.createdAt;
          return bTime.localeCompare(aTime);
        }
      }
    });

    return list;
  }, [
    navScopedGames,
    activeCollection,
    showStatusFilter,
    libraryFilters,
    searchQuery,
    sortBy,
  ]);

  async function handleLaunchGame(game: Game) {
    try {
      const info = await api.launchGame(game.id);
      runningSeqRef.current += 1;
      setRunningGames((prev) => [
        ...prev.filter((r) => r.gameId !== info.gameId),
        info,
      ]);
      if (game.launchType === "steam") {
        notify(`已通过 Steam 唤起「${game.title}」，游戏启动后将自动统计游玩时长`);
      } else {
        notify(`已启动「${game.title}」，开始自动统计游玩时长`);
      }
    } catch (err) {
      notify(String(err), true);
    }
  }

  async function handleStopGame(gameId: string) {
    try {
      await api.stopGame(gameId);
      // 保留运行/结算中标记，等待后端写入时长并触发 game-session-ended 后再移除，
      // 避免用户刚点停止就立即关窗退出导致丢掉本局时长。
      notify("已发送停止请求，正在同步状态");
    } catch (err) {
      notify(String(err), true);
    }
  }

  function handleRequestDeleteGame(game: Game) {
    if (isContextBatch) {
      setBatchDeletingIds(Array.from(selectedIds));
      return;
    }
    setDeletingGame(game);
  }

  async function handleConfirmBatchDeleteGames() {
    if (!batchDeletingIds || batchDeletingIds.length === 0) return;
    const ids = batchDeletingIds;
    setBatchDeletingIds(null);
    let removed = 0;
    const removedSet = new Set<string>();
    for (const id of ids) {
      try {
        await api.deleteGame(id);
        removed += 1;
        removedSet.add(id);
      } catch {
        // ignore single failure
      }
    }
    if (removed > 0) {
      setGames((prev) => prev.filter((g) => !removedSet.has(g.id)));
      setJournalEntries((prev) => prev.filter((e) => !removedSet.has(e.gameId)));
      if (selectedGameId && removedSet.has(selectedGameId)) {
        setSelectedGameId(null);
      }
      setSelectedIds(new Set());
      notify(`已将 ${removed} 部作品从游戏库移出（未删除本地文件）`);
    } else {
      notify("批量移出失败", true);
    }
  }

  async function handleConfirmDeleteGame() {
    if (!deletingGame) return;
    const target = deletingGame;
    setDeletingGame(null);
    try {
      await api.deleteGame(target.id);
      setGames((prev) => prev.filter((g) => g.id !== target.id));
      setJournalEntries((prev) => prev.filter((e) => e.gameId !== target.id));
      if (selectedGameId === target.id) setSelectedGameId(null);
      notify(`已移除「${target.title}」`);
    } catch (err) {
      notify(`删除失败: ${String(err)}`, true);
    }
  }

  async function handleConfirmDeleteJournalEntry() {
    if (!deletingJournalEntry) return;
    const target = deletingJournalEntry;
    setDeletingJournalEntry(null);
    try {
      await api.deleteJournalEntry(target.id);
      setJournalEntries((prev) => prev.filter((e) => e.id !== target.id));
      if (journalLightbox?.entry.id === target.id) {
        setJournalLightbox(null);
      }
      notify("已删除该条游玩履历");
    } catch (err) {
      notify(`删除履历失败: ${String(err)}`, true);
    }
  }

  async function handleToggleNsfwBlur() {
    const next = !settings.nsfwBlur;
    setSettings((prev) => ({ ...prev, nsfwBlur: next }));
    try {
      const saved = await api.saveSettings({
        lePath: settings.lePath,
        magpiePath: settings.magpiePath,
        defaultMagpie: settings.defaultMagpie,
        nsfwBlur: next,
        autoFetchCovers: settings.autoFetchCovers,
        preferredSource: settings.preferredSource,
        theme: settings.theme,
        startupPage: settings.startupPage,
      });
      setSettings(saved);
    } catch {
      // ignore
    }
  }

  function handleGameSaved(saved: Game) {
    const wasEditingNonCompleted =
      Boolean(editingGame) && editingGame?.status !== "completed";
    setGames((prev) => {
      const exists = prev.some((g) => g.id === saved.id);
      if (exists) return prev.map((g) => (g.id === saved.id ? saved : g));
      return [saved, ...prev];
    });
    setModalOpen(false);
    setEditingGame(null);
    if (wasEditingNonCompleted && saved.status === "completed") {
      notify(`已保存「${saved.title}」，并已自动生成通关里程碑`);
    } else {
      notify(`已保存「${saved.title}」`);
    }
  }

  function handleGameUpdated(updated: Game) {
    setGames((prev) => prev.map((g) => (g.id === updated.id ? updated : g)));
  }

  function handleCloseOnboarding() {
    try {
      localStorage.setItem("galmanager.onboardingSeen", "1");
    } catch {
      // ignore
    }
    setOnboardingOpen(false);
  }

  async function handleSelectThemeQuick(
    nextTheme: ThemeId,
    origin?: { clientX: number; clientY: number }
  ) {
    applyThemeWithRipple(nextTheme, origin);
    setSettings((prev) => ({ ...prev, theme: nextTheme }));
    try {
      const saved = await api.saveSettings({
        lePath: settings.lePath,
        magpiePath: settings.magpiePath,
        defaultMagpie: settings.defaultMagpie,
        nsfwBlur: settings.nsfwBlur,
        autoFetchCovers: settings.autoFetchCovers,
        preferredSource: settings.preferredSource,
        theme: nextTheme,
        startupPage: settings.startupPage,
      });
      setSettings(saved);
    } catch {
      // ignore
    }
  }

  function handleBatchImported(imported: Game[], skipped: number) {
    setBatchImportOpen(false);
    if (imported.length === 0) {
      notify(
        skipped > 0
          ? "所选作品已跳过（可能已在库中）"
          : "没有新导入的作品"
      );
      return;
    }
    setGames((prev) => [...imported, ...prev]);
    notify(
      `已成功导入 ${imported.length} 部作品${
        skipped > 0 ? `（跳过 ${skipped} 部）` : ""
      }`
    );
  }

  function handleCardClick(game: Game, e: React.MouseEvent) {
    if (e.shiftKey && lastSelectedId) {
      const idxA = filteredGames.findIndex((g) => g.id === lastSelectedId);
      const idxB = filteredGames.findIndex((g) => g.id === game.id);
      if (idxA !== -1 && idxB !== -1) {
        const [from, to] = idxA < idxB ? [idxA, idxB] : [idxB, idxA];
        setSelectedIds((prev) => {
          const next = new Set(prev);
          for (let i = from; i <= to; i++) {
            next.add(filteredGames[i].id);
          }
          return next;
        });
        return;
      }
    }

    if (e.ctrlKey || e.metaKey || selectedIds.size > 0) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(game.id)) {
          next.delete(game.id);
        } else {
          next.add(game.id);
        }
        return next;
      });
      setLastSelectedId(game.id);
      return;
    }

    setLastSelectedId(game.id);
    setSelectedGameId(game.id);
  }

  async function runBatchUpdate(
    ids: string[],
    payload: {
      status?: GameStatus;
      useLocaleEmulator?: boolean;
      useMagpie?: boolean;
      nsfw?: boolean;
    },
    successMsg: string
  ) {
    try {
      await api.batchUpdateGames({ ids, ...payload });
      const idSet = new Set(ids);
      setGames((prev) =>
        prev.map((g) =>
          idSet.has(g.id)
            ? {
                ...g,
                status: payload.status ?? g.status,
                useLocaleEmulator:
                  payload.useLocaleEmulator ?? g.useLocaleEmulator,
                useMagpie: payload.useMagpie ?? g.useMagpie,
                nsfw: payload.nsfw ?? g.nsfw,
              }
            : g
        )
      );
      notify(successMsg);
    } catch (err) {
      notify(`批量更新失败: ${String(err)}`, true);
    }
  }

  const isContextBatch =
    contextMenu !== null &&
    selectedIds.size > 1 &&
    selectedIds.has(contextMenu.game.id);

  async function handleQuickToggleLe(game: Game) {
    if (isContextBatch) {
      const ids = Array.from(selectedIds);
      const targetVal = !game.useLocaleEmulator;
      await runBatchUpdate(
        ids,
        { useLocaleEmulator: targetVal },
        `已为 ${ids.length} 部作品${targetVal ? "开启" : "关闭"} LE 转区`
      );
      return;
    }
    try {
      const updated = await api.updateGameQuick({
        id: game.id,
        useLocaleEmulator: !game.useLocaleEmulator,
      });
      handleGameUpdated(updated);
      notify(
        `已${updated.useLocaleEmulator ? "开启" : "关闭"}「${game.title}」的 LE 转区启动`
      );
    } catch (err) {
      notify(`更新失败: ${String(err)}`, true);
    }
  }

  async function handleQuickToggleMagpie(game: Game) {
    if (isContextBatch) {
      const ids = Array.from(selectedIds);
      const targetVal = !game.useMagpie;
      await runBatchUpdate(
        ids,
        { useMagpie: targetVal },
        `已为 ${ids.length} 部作品${targetVal ? "开启" : "关闭"} Magpie 超分`
      );
      return;
    }
    try {
      const updated = await api.updateGameQuick({
        id: game.id,
        useMagpie: !game.useMagpie,
      });
      handleGameUpdated(updated);
      notify(
        `已${updated.useMagpie ? "开启" : "关闭"}「${game.title}」的 Magpie 超分`
      );
    } catch (err) {
      notify(`更新失败: ${String(err)}`, true);
    }
  }

  async function handleQuickStatus(game: Game, status: GameStatus) {
    if (isContextBatch) {
      const ids = Array.from(selectedIds);
      await runBatchUpdate(
        ids,
        { status },
        `已将 ${ids.length} 部作品标记为「${STATUS_META[status].label}」`
      );
      setSelectedIds(new Set());
      return;
    }
    const wasCompleted = game.status === "completed";
    try {
      const updated = await api.updateGameQuick({ id: game.id, status });
      handleGameUpdated(updated);
      if (!wasCompleted && status === "completed") {
        notify("已标记为已通关，已自动记录到游玩履历");
      }
    } catch (err) {
      notify(`更新状态失败: ${String(err)}`, true);
    }
  }

  async function handleQuickToggleNsfw(game: Game) {
    if (isContextBatch) {
      const ids = Array.from(selectedIds);
      const targetVal = !game.nsfw;
      await runBatchUpdate(
        ids,
        { nsfw: targetVal },
        `已为 ${ids.length} 部作品${targetVal ? "开启" : "取消"} NSFW 模糊`
      );
      return;
    }
    try {
      const updated = await api.updateGameQuick({
        id: game.id,
        nsfw: !game.nsfw,
      });
      handleGameUpdated(updated);
      notify(
        `已${updated.nsfw ? "标记" : "取消"}「${game.title}」的 NSFW 模糊`
      );
    } catch (err) {
      notify(`更新失败: ${String(err)}`, true);
    }
  }

  async function handleChangeLocalCover(game: Game) {
    const picked = await pickImageFile(`为「${game.title}」选择新封面`);
    if (!picked) return;
    try {
      const updated = await api.setLocalCover(game.id, picked);
      handleGameUpdated(updated);
      notify(`已更新「${game.title}」的封面`);
    } catch (err) {
      notify(`更换封面失败: ${String(err)}`, true);
    }
  }

  async function handleRefetchCover(game: Game) {
    const srcLabel =
      settings.preferredSource === "bangumi" ? "Bangumi" : "VNDB";
    notify(`正在从 ${srcLabel} 重新拉取「${game.title}」封面...`);
    try {
      const updated = await api.refetchGameCover(game.id);
      handleGameUpdated(updated);
      notify(`已刷新「${game.title}」的封面`);
    } catch (err) {
      notify(String(err), true);
    }
  }

  async function handleOpenPath(path: string, label: string) {
    if (!path) {
      notify(`尚未配置${label}`, true);
      return;
    }
    try {
      await api.openFolder(path);
    } catch (err) {
      notify(`打开${label}失败: ${String(err)}`, true);
    }
  }

  async function handleSubmitCollectionModal(e: React.FormEvent) {
    e.preventDefault();
    const name = collectionNameInput.trim();
    if (!name || !collectionModal) return;
    try {
      if (collectionModal.mode === "create") {
        const created = await api.createCollection(name);
        setCollections((prev) => [...prev, created]);
        notify(`已创建收藏夹「${created.name}」`);
      } else if (collectionModal.target) {
        const updated = await api.renameCollection(
          collectionModal.target.id,
          name
        );
        setCollections((prev) =>
          prev.map((c) => (c.id === updated.id ? updated : c))
        );
        notify(`已重命名为「${updated.name}」`);
      }
      setCollectionModal(null);
      setCollectionNameInput("");
    } catch (err) {
      notify(String(err), true);
    }
  }

  async function handleConfirmDeleteCollection() {
    if (!deletingCollection) return;
    const target = deletingCollection;
    setDeletingCollection(null);
    try {
      await api.deleteCollection(target.id);
      setCollections((prev) => prev.filter((c) => c.id !== target.id));
      if (activeCollectionId === target.id) {
        setActiveCollectionId(null);
        setActiveNav("all");
      }
      notify(`已删除收藏夹「${target.name}」`);
    } catch (err) {
      notify(`删除收藏夹失败: ${String(err)}`, true);
    }
  }

  async function handleToggleGameCollection(
    game: Game,
    collectionId: string,
    include: boolean
  ) {
    const ids = isContextBatch ? Array.from(selectedIds) : [game.id];
    const col = collections.find((c) => c.id === collectionId);
    try {
      const updated = await api.setGamesInCollection({
        collectionId,
        gameIds: ids,
        include,
      });
      setCollections((prev) =>
        prev.map((c) => (c.id === updated.id ? updated : c))
      );
      notify(
        ids.length > 1
          ? `已将 ${ids.length} 部作品${include ? "加入" : "移出"}「${col?.name ?? "收藏夹"}」`
          : `已将「${game.title}」${include ? "加入" : "移出"}「${col?.name ?? "收藏夹"}」`
      );
    } catch (err) {
      notify(`更新收藏夹失败: ${String(err)}`, true);
    }
  }

  async function handleReorderActiveCollection(orderedIds: string[]) {
    if (!activeCollection) return;
    // 乐观更新，拖拽松手零延迟丝滑落位
    setCollections((prev) =>
      prev.map((c) =>
        c.id === activeCollection.id ? { ...c, gameIds: orderedIds } : c
      )
    );
    try {
      const updated = await api.reorderCollectionGames(
        activeCollection.id,
        orderedIds
      );
      setCollections((prev) =>
        prev.map((c) => (c.id === updated.id ? updated : c))
      );
    } catch (err) {
      notify(`保存排序失败: ${String(err)}`, true);
    }
  }

  async function handleRemoveFromActiveCollection(ids: string[]) {
    if (!activeCollection || ids.length === 0) return;
    try {
      const updated = await api.setGamesInCollection({
        collectionId: activeCollection.id,
        gameIds: ids,
        include: false,
      });
      setCollections((prev) =>
        prev.map((c) => (c.id === updated.id ? updated : c))
      );
      setSelectedIds(new Set());
      notify(
        ids.length > 1
          ? `已将 ${ids.length} 部作品移出「${activeCollection.name}」`
          : `已移出「${activeCollection.name}」`
      );
    } catch (err) {
      notify(`移出收藏夹失败: ${String(err)}`, true);
    }
  }

  async function handleConfirmAddToActiveCollection(gameIds: string[]) {
    if (!activeCollection || gameIds.length === 0) return;
    try {
      const updated = await api.setGamesInCollection({
        collectionId: activeCollection.id,
        gameIds,
        include: true,
      });
      setCollections((prev) =>
        prev.map((c) => (c.id === updated.id ? updated : c))
      );
      setAddToCollectionOpen(false);
      notify(
        `已向「${activeCollection.name}」添加 ${gameIds.length} 部作品`
      );
    } catch (err) {
      notify(`添加失败: ${String(err)}`, true);
    }
  }

  async function persistCloseAction(nextAction: "tray" | "exit") {
    const cur = settingsRef.current;
    try {
      const updated = await api.saveSettings({
        lePath: cur.lePath,
        magpiePath: cur.magpiePath,
        defaultMagpie: cur.defaultMagpie,
        nsfwBlur: cur.nsfwBlur,
        autoFetchCovers: cur.autoFetchCovers,
        preferredSource: cur.preferredSource,
        theme: cur.theme,
        startupPage: cur.startupPage,
        closeAction: nextAction,
      });
      setSettings(updated);
    } catch {
      // ignore persistence error and still execute requested action
    }
  }

  async function handleCloseToTray(remember: boolean) {
    setCloseModalMode(null);
    if (remember) {
      await persistCloseAction("tray");
    }
    try {
      await api.hideToTray();
    } catch (err) {
      notify(`最小化到托盘失败: ${String(err)}`, true);
    }
  }

  async function handleCloseExitApp(remember: boolean) {
    setCloseModalMode(null);
    if (remember) {
      await persistCloseAction("exit");
    }
    await api.exitApp();
  }

  function handleToggleSelectGame(game: Game) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(game.id)) {
        next.delete(game.id);
      } else {
        next.add(game.id);
      }
      return next;
    });
    setLastSelectedId(game.id);
  }

  async function handleOpenExternalUrl(url: string) {
    try {
      await openUrl(url);
    } catch (err) {
      notify(`打开网页失败: ${String(err)}`, true);
    }
  }

  const isLibraryNav =
    activeNav === "all" ||
    activeNav === "playing" ||
    activeNav === "completed" ||
    activeNav === "unplayed" ||
    activeNav === "shelved";

  const mainViewKey = selectedGame
    ? `detail-${selectedGame.id}`
    : activeCollectionId
      ? `col-${activeCollectionId}`
      : activeNav;

  return (
    <MotionConfig reducedMotion={reducedMotion ? "always" : "user"}>
      <div className="flex h-screen w-screen overflow-hidden bg-zinc-950 text-zinc-100">
        <Sidebar
          activeNav={activeNav}
          activeCollectionId={activeCollectionId}
          collections={collections}
          onSelectNav={(nav) => {
            if (nav === "stats") setStatsPeriod("month");
            if (sortBy === "custom") setSortBy("recent");
            libraryScrollTopRef.current = 0;
            setActiveNav(nav);
            setActiveCollectionId(null);
            setSelectedGameId(null);
            setSelectedIds(new Set());
            setLibraryFilters(EMPTY_LIBRARY_FILTERS);
          }}
          onSelectCollection={(id) => {
            libraryScrollTopRef.current = 0;
            setActiveCollectionId(id);
            setActiveNav("all");
            setSortBy("custom");
            setSelectedGameId(null);
            setSelectedIds(new Set());
            setLibraryFilters(EMPTY_LIBRARY_FILTERS);
          }}
          onCreateCollection={() => {
            setCollectionNameInput("");
            setCollectionModal({ mode: "create" });
          }}
          onRenameCollection={(col) => {
            setCollectionNameInput(col.name);
            setCollectionModal({ mode: "rename", target: col });
          }}
          onDeleteCollection={(col) => setDeletingCollection(col)}
          games={games}
          journalCount={journalEntries.length}
          runningGames={runningGames}
          nsfwBlur={settings.nsfwBlur}
          onToggleNsfwBlur={handleToggleNsfwBlur}
          onSelectGame={(id) => setSelectedGameId(id)}
          onStopGame={handleStopGame}
          availableUpdate={availableUpdate}
          onOpenUpdateModal={() => setUpdateModalOpen(true)}
        />

        <main className="relative flex flex-1 flex-col overflow-hidden bg-zinc-950">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={mainViewKey}
              initial={
                selectedGame
                  ? { opacity: 0, y: 12 }
                  : { opacity: 0, y: 6 }
              }
              animate={{ opacity: 1, y: 0 }}
              exit={
                selectedGame
                  ? { opacity: 0, y: 6 }
                  : { opacity: 0, y: -4 }
              }
              transition={
                selectedGame
                  ? { duration: 0.22, ease: EASE_OUT }
                  : PAGE_TRANSITION
              }
              className="flex flex-1 flex-col overflow-hidden"
            >
              {selectedGame ? (
                <GameDetail
                  game={selectedGame}
                  isRunning={runningIds.has(selectedGame.id)}
                  runningStartedAt={runningMap.get(selectedGame.id)?.startedAt}
                  nsfwBlur={settings.nsfwBlur}
                  journalEntries={journalEntries.filter(
                    (e) => e.gameId === selectedGame.id
                  )}
                  pendingScreenshotsCount={
                    pendingScreenshots.filter(
                      (s) => s.gameId === selectedGame.id
                    ).length
                  }
                  onOpenPendingScreenshots={(gid) =>
                    setPendingModalState({ initialGameId: gid })
                  }
                  onCreateJournal={(gid) =>
                    setJournalEditorState({ defaultGameId: gid })
                  }
                  onOpenJournalEntry={(entry, imageIndex) =>
                    setJournalLightbox({ entry, imageIndex })
                  }
                  onGoAllJournal={(gid) => {
                    setJournalFilterGameId(gid);
                    setSelectedGameId(null);
                    setActiveCollectionId(null);
                    setActiveNav("journal");
                  }}
                  onBack={() => setSelectedGameId(null)}
                  onLaunch={handleLaunchGame}
                  onStop={handleStopGame}
                  onEdit={(g) => {
                    setEditingGame(g);
                    setModalOpen(true);
                  }}
                  onDelete={handleRequestDeleteGame}
                  onGameUpdated={handleGameUpdated}
                  onNotify={notify}
                  onContextMenuGame={(g, x, y) => setContextMenu({ game: g, x, y })}
                />
              ) : activeNav === "home" ? (
                <HomeView
                  games={games}
                  runningIds={runningIds}
                  nsfwBlur={settings.nsfwBlur}
                  contextMenuGameId={contextMenu?.game.id ?? null}
                  onSelectGame={(g) => setSelectedGameId(g.id)}
                  onLaunchGame={handleLaunchGame}
                  onStopGame={handleStopGame}
                  onGoStats={(period) => {
                    setStatsPeriod(period ?? "month");
                    setActiveNav("stats");
                  }}
                  onGoLibrary={() => setActiveNav("all")}
                  onAddGame={() => {
                    setEditingGame(null);
                    setModalOpen(true);
                  }}
                  onBatchImport={() => setBatchImportOpen(true)}
                  onContextMenuGame={(g, x, y) => setContextMenu({ game: g, x, y })}
                  onCloseContextMenu={() => setContextMenu(null)}
                />
              ) : activeNav === "journal" ? (
                <JournalView
                  entries={journalEntries}
                  games={games}
                  nsfwBlur={settings.nsfwBlur}
                  initialGameFilter={journalFilterGameId}
                  onClearInitialGameFilter={() => setJournalFilterGameId(null)}
                  pendingScreenshotsCount={pendingScreenshots.length}
                  onOpenPendingScreenshots={(gid) =>
                    setPendingModalState({ initialGameId: gid ?? null })
                  }
                  onCreateEntry={(gid) =>
                    setJournalEditorState({ defaultGameId: gid ?? null })
                  }
                  onOpenEntry={(entry, imageIndex) =>
                    setJournalLightbox({ entry, imageIndex })
                  }
                  onEditEntry={(entry) =>
                    setJournalEditorState({ editing: entry })
                  }
                  onDeleteEntry={(entry) => setDeletingJournalEntry(entry)}
                  onSelectGame={(gid) => setSelectedGameId(gid)}
                />
              ) : activeNav === "stats" ? (
                <StatsView
                  games={games}
                  nsfwBlur={settings.nsfwBlur}
                  initialPeriod={statsPeriod}
                  onSelectGame={(g) => setSelectedGameId(g.id)}
                />
              ) : activeNav === "settings" ? (
                <SettingsView
                  settings={settings}
                  syncingCovers={syncingCovers}
                  reducedMotion={reducedMotion}
                  onToggleReducedMotion={handleToggleReducedMotion}
                  onSettingsUpdated={setSettings}
                  onPreviewTheme={(t: ThemeId, origin) => {
                    applyThemeWithRipple(t, origin);
                    setSettings((prev) => ({ ...prev, theme: t }));
                  }}
                  onSyncMissingCovers={() => runCoverSync(false)}
                  onOpenOnboarding={() => setOnboardingOpen(true)}
                  onDataDirChanged={refreshAll}
                  onNotify={notify}
                  appVersion={appVersion}
                  installMode={installMode}
                  checkingUpdate={checkingUpdate}
                  availableUpdate={availableUpdate}
                  onCheckUpdates={() => handleCheckUpdates(false)}
                  onOpenUpdateModal={() => setUpdateModalOpen(true)}
                />
              ) : (
                isLibraryNav && (
                  <>
                    {/* 顶部工具栏 */}
                    <header className="relative z-30 flex flex-wrap items-center justify-between gap-4 px-6 py-5">
                      <div className="flex items-baseline gap-3">
                        <h2 className="text-xl font-bold tracking-tight text-zinc-100">
                          {activeCollection
                            ? activeCollection.name
                            : NAV_TITLES[activeNav]}
                        </h2>
                        <span className="text-xs text-zinc-500">
                          共 {filteredGames.length} 部作品
                          {activeCollection &&
                            sortBy === "custom" &&
                            !searchQuery.trim() &&
                            !hasActiveFilters &&
                            filteredGames.length > 1 && (
                              <span className="ml-2 text-fuchsia-400/80">
                                · 可拖动封面排序
                              </span>
                            )}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5">
                        {/* 搜索框 */}
                        <div className="relative">
                          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                          <input
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="搜索游戏名 / 社团 / 标签..."
                            className="w-56 rounded-xl border border-zinc-800 bg-zinc-900/90 py-2 pr-3 pl-9 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-fuchsia-500/60 transition"
                          />
                        </div>

                        {/* 筛选开关按钮 */}
                        <button
                          type="button"
                          onClick={() => setFilterBarOpen((v) => !v)}
                          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition active:scale-[0.98] cursor-pointer ${
                            filterBarOpen || hasActiveFilters
                              ? "border-fuchsia-500/45 bg-fuchsia-500/15 text-fuchsia-200 shadow-[0_0_12px_-3px_rgba(217,70,239,0.35)]"
                              : "border-zinc-800 bg-zinc-900/90 text-zinc-200 hover:border-zinc-700 hover:bg-zinc-800/80"
                          }`}
                          title="按状态、社团、标签或来源筛选"
                        >
                          <Filter className="h-3.5 w-3.5 text-fuchsia-400" />
                          <span>筛选</span>
                          {activeFilterCount > 0 && (
                            <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-fuchsia-500/30 px-1 text-[10px] font-semibold text-fuchsia-200">
                              {activeFilterCount}
                            </span>
                          )}
                        </button>

                        {/* 排序（收藏夹下默认提供“自定义顺序”） */}
                        <CustomSelect<SortOption>
                          value={sortBy}
                          icon={<SlidersHorizontal className="h-3.5 w-3.5" />}
                          options={[
                            ...(activeCollection
                              ? [{ value: "custom" as const, label: "自定义顺序" }]
                              : []),
                            { value: "recent", label: "最近游玩" },
                            { value: "playtime", label: "游玩时长" },
                            { value: "rating", label: "个人评分" },
                            { value: "releaseDate", label: "发售日期" },
                            { value: "added", label: "添加时间" },
                            { value: "title", label: "名称排序" },
                          ]}
                          onChange={(val) => setSortBy(val)}
                          className="w-32"
                        />

                        {/* 视图切换（方案 A 柔和光晕 + 方案 C 指尖微光波纹） */}
                        <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-900/90 p-0.5">
                          <RippleButton
                            onClick={() => setViewMode("grid")}
                            className={`rounded-lg border p-1.5 transition-all duration-200 active:scale-95 cursor-pointer ${
                              viewMode === "grid"
                                ? "border-fuchsia-500/30 bg-fuchsia-500/15 text-fuchsia-300 shadow-[0_0_12px_-3px_rgba(217,70,239,0.35)]"
                                : "border-transparent text-zinc-500 hover:bg-zinc-800/70 hover:text-zinc-300"
                            }`}
                            title="海报墙视图"
                          >
                            <LayoutGrid className="relative z-10 h-4 w-4" />
                          </RippleButton>
                          <RippleButton
                            onClick={() => setViewMode("list")}
                            className={`rounded-lg border p-1.5 transition-all duration-200 active:scale-95 cursor-pointer ${
                              viewMode === "list"
                                ? "border-fuchsia-500/30 bg-fuchsia-500/15 text-fuchsia-300 shadow-[0_0_12px_-3px_rgba(217,70,239,0.35)]"
                                : "border-transparent text-zinc-500 hover:bg-zinc-800/70 hover:text-zinc-300"
                            }`}
                            title="列表视图"
                          >
                            <List className="relative z-10 h-4 w-4" />
                          </RippleButton>
                        </div>

                        {/* 普通库视图显示“扫描导入”，收藏夹视图不需要外部扫描 */}
                        {!activeCollection && (
                          <button
                            onClick={() => setBatchImportOpen(true)}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700/80 bg-zinc-900/90 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:border-fuchsia-500/40 hover:bg-zinc-800 active:scale-[0.98] transition cursor-pointer"
                            title="扫描本地文件夹或本机 Steam 游戏批量导入"
                          >
                            <FolderSearch className="h-4 w-4 text-fuchsia-400" />
                            扫描导入
                          </button>
                        )}

                        {/* 添加按钮：收藏夹内直接从当前游戏库批量挑选添加 */}
                        <button
                          onClick={() => {
                            if (activeCollection) {
                              setAddToCollectionOpen(true);
                            } else {
                              setEditingGame(null);
                              setModalOpen(true);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-4 py-2 text-xs font-medium text-white shadow-lg shadow-fuchsia-500/20 hover:brightness-110 active:scale-[0.98] transition cursor-pointer"
                        >
                          <Plus className="h-4 w-4" />
                          添加游戏
                        </button>
                      </div>
                    </header>

                    {/* 顶部多维筛选条（状态 / 社团 / 标签 / 启动来源） */}
                    <LibraryFilterBar
                      open={filterBarOpen}
                      games={navScopedGames}
                      filters={libraryFilters}
                      showStatusFilter={showStatusFilter}
                      onChange={setLibraryFilters}
                      onReset={() => setLibraryFilters(EMPTY_LIBRARY_FILTERS)}
                    />

                    <GameGrid
                      games={filteredGames}
                      totalGameCount={games.length}
                      activeNavLabel={
                        activeCollection
                          ? activeCollection.name
                          : NAV_TITLES[activeNav]
                      }
                      isCollectionView={Boolean(activeCollection)}
                      reorderable={
                        Boolean(activeCollection) &&
                        sortBy === "custom" &&
                        !searchQuery.trim() &&
                        !hasActiveFilters
                      }
                      searchQuery={searchQuery}
                      hasActiveFilters={hasActiveFilters}
                      viewMode={viewMode}
                      nsfwBlur={settings.nsfwBlur}
                      runningIds={runningIds}
                      selectedIds={selectedIds}
                      contextMenuGameId={contextMenu?.game.id ?? null}
                      initialScrollTop={libraryScrollTopRef.current}
                      onScrollTopChange={(top) => {
                        libraryScrollTopRef.current = top;
                      }}
                      onSelectGame={handleCardClick}
                      onLaunchGame={handleLaunchGame}
                      onStopGame={handleStopGame}
                      onAddGame={() => {
                        if (activeCollection) {
                          setAddToCollectionOpen(true);
                        } else {
                          setEditingGame(null);
                          setModalOpen(true);
                        }
                      }}
                      onBatchImport={() => setBatchImportOpen(true)}
                      onClearSearch={() => setSearchQuery("")}
                      onClearFilters={() => setLibraryFilters(EMPTY_LIBRARY_FILTERS)}
                      onGoAllGames={() => {
                        if (sortBy === "custom") setSortBy("recent");
                        libraryScrollTopRef.current = 0;
                        setActiveCollectionId(null);
                        setActiveNav("all");
                        setSearchQuery("");
                        setLibraryFilters(EMPTY_LIBRARY_FILTERS);
                      }}
                      onContextMenuGame={(g, x, y) =>
                        setContextMenu({ game: g, x, y })
                      }
                      onCloseContextMenu={() => setContextMenu(null)}
                      onReorderGames={handleReorderActiveCollection}
                    />
                  </>
                )
              )}
            </motion.div>
          </AnimatePresence>

          {/* 隐形多选底部悬浮操作条（弹簧滑入/滑出） */}
          <AnimatePresence>
            {isLibraryNav && !selectedGame && selectedIds.size > 0 && (
              <motion.div
                initial={{ opacity: 0, y: 24, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 20, scale: 0.96 }}
                transition={SPRING_GENTLE}
                className="fixed bottom-6 left-1/2 z-40 -translate-x-1/2 flex flex-wrap items-center gap-2.5 rounded-2xl border border-fuchsia-500/35 bg-zinc-900/95 px-4 py-2.5 shadow-2xl shadow-black/70 backdrop-blur-xl"
              >
                <span className="text-xs font-semibold text-fuchsia-200">
                  已选 {selectedIds.size} 部
                </span>

                {(() => {
                  const allFilteredSelected =
                    filteredGames.length > 0 &&
                    filteredGames.every((g) => selectedIds.has(g.id));
                  return (
                    <button
                      onClick={() => {
                        if (allFilteredSelected) {
                          setSelectedIds(new Set());
                        } else {
                          setSelectedIds(
                            new Set(filteredGames.map((g) => g.id))
                          );
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800/80 px-2.5 py-1 text-xs text-zinc-200 hover:bg-zinc-700 transition cursor-pointer"
                    >
                      {allFilteredSelected ? (
                        <>
                          <Square className="h-3.5 w-3.5 text-zinc-400" />
                          取消全选
                        </>
                      ) : (
                        <>
                          <CheckSquare className="h-3.5 w-3.5 text-fuchsia-400" />
                          全选
                        </>
                      )}
                    </button>
                  );
                })()}

                <button
                  onClick={() => {
                    setSelectedIds((prev) => {
                      const next = new Set<string>();
                      for (const g of filteredGames) {
                        if (!prev.has(g.id)) next.add(g.id);
                      }
                      return next;
                    });
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800/80 px-2.5 py-1 text-xs text-zinc-200 hover:bg-zinc-700 transition cursor-pointer"
                  title="反选当前列表"
                >
                  <ArrowLeftRight className="h-3.5 w-3.5 text-indigo-400" />
                  反选
                </button>

                <div className="h-4 w-px bg-zinc-800" />

                <CustomSelect<GameStatus>
                  value=""
                  placeholder="批量改状态"
                  openUp
                  options={(Object.keys(STATUS_META) as GameStatus[]).map(
                    (st) => ({
                      value: st,
                      label: STATUS_META[st].label,
                      dotClass: STATUS_META[st].dotClass,
                    })
                  )}
                  onChange={(val) => {
                    const ids = Array.from(selectedIds);
                    runBatchUpdate(
                      ids,
                      { status: val },
                      `已将 ${ids.length} 部作品标记为「${STATUS_META[val].label}」`
                    ).then(() => setSelectedIds(new Set()));
                  }}
                  buttonClassName="py-1 px-2.5 rounded-lg"
                />

                {collections.length > 0 && (
                  <CustomSelect
                    value=""
                    placeholder="加入收藏夹"
                    openUp
                    options={collections.map((c) => ({
                      value: c.id,
                      label: c.name,
                    }))}
                    onChange={async (colId) => {
                      const ids = Array.from(selectedIds);
                      const col = collections.find((c) => c.id === colId);
                      try {
                        const updated = await api.setGamesInCollection({
                          collectionId: colId,
                          gameIds: ids,
                          include: true,
                        });
                        setCollections((prev) =>
                          prev.map((c) => (c.id === updated.id ? updated : c))
                        );
                        notify(
                          `已将 ${ids.length} 部作品加入「${col?.name ?? "收藏夹"}」`
                        );
                        setSelectedIds(new Set());
                      } catch (err) {
                        notify(`加入收藏夹失败: ${String(err)}`, true);
                      }
                    }}
                    buttonClassName="py-1 px-2.5 rounded-lg"
                  />
                )}

                <button
                  onClick={() => {
                    const ids = Array.from(selectedIds);
                    const anyOff = games.some(
                      (g) => selectedIds.has(g.id) && !g.useLocaleEmulator
                    );
                    runBatchUpdate(
                      ids,
                      { useLocaleEmulator: anyOff },
                      `已为 ${ids.length} 部作品${anyOff ? "开启" : "关闭"} LE 转区`
                    );
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800/80 px-2.5 py-1 text-xs text-zinc-200 hover:bg-zinc-700 transition cursor-pointer"
                  title="批量开启/关闭 LE 转区"
                >
                  <Globe className="h-3.5 w-3.5 text-indigo-400" />
                  LE
                </button>

                <button
                  onClick={() => {
                    const ids = Array.from(selectedIds);
                    const anyOff = games.some(
                      (g) => selectedIds.has(g.id) && !g.useMagpie
                    );
                    runBatchUpdate(
                      ids,
                      { useMagpie: anyOff },
                      `已为 ${ids.length} 部作品${anyOff ? "开启" : "关闭"} Magpie`
                    );
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800/80 px-2.5 py-1 text-xs text-zinc-200 hover:bg-zinc-700 transition cursor-pointer"
                  title="批量开启/关闭 Magpie 超分"
                >
                  <Maximize2 className="h-3.5 w-3.5 text-fuchsia-400" />
                  Magpie
                </button>

                <button
                  onClick={() => {
                    const ids = Array.from(selectedIds);
                    const anyOff = games.some(
                      (g) => selectedIds.has(g.id) && !g.nsfw
                    );
                    runBatchUpdate(
                      ids,
                      { nsfw: anyOff },
                      `已为 ${ids.length} 部作品${anyOff ? "开启" : "取消"} NSFW 模糊`
                    );
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800/80 px-2.5 py-1 text-xs text-zinc-200 hover:bg-zinc-700 transition cursor-pointer"
                  title="批量标记/取消 NSFW"
                >
                  <EyeOff className="h-3.5 w-3.5 text-zinc-300" />
                  NSFW
                </button>

                <div className="h-4 w-px bg-zinc-800" />

                {activeCollection && (
                  <button
                    onClick={() =>
                      handleRemoveFromActiveCollection(Array.from(selectedIds))
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-500/15 px-2.5 py-1 text-xs text-amber-200 hover:bg-amber-500/30 transition cursor-pointer"
                    title={`仅从「${activeCollection.name}」移出，不从游戏库删除`}
                  >
                    <FolderMinus className="h-3.5 w-3.5" />
                    移出收藏夹
                  </button>
                )}

                <button
                  onClick={() => setBatchDeletingIds(Array.from(selectedIds))}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/15 px-2.5 py-1 text-xs text-rose-300 hover:bg-rose-600 hover:text-white transition cursor-pointer"
                  title="仅从游戏库移出管理记录，不删除本地游戏文件"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  移出库
                </button>

                <button
                  onClick={() => setSelectedIds(new Set())}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100 transition cursor-pointer"
                  title="取消多选 (Esc)"
                >
                  <X className="h-3.5 w-3.5" />
                  取消
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Toast 提示（滑入滑出 + 悬停暂停 + 倒计时进度细条） */}
          <AnimatePresence>
            {toast && (
              <motion.div
                key={toast.id}
                initial={{ opacity: 0, y: 16, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 10, scale: 0.96 }}
                transition={SPRING_GENTLE}
                onMouseEnter={() => {
                  if (toastTimerRef.current) {
                    window.clearTimeout(toastTimerRef.current);
                    toastTimerRef.current = null;
                  }
                }}
                onMouseLeave={() => scheduleToastDismiss(toast.id, 1600)}
                onClick={() => setToast(null)}
                className={`fixed right-6 bottom-6 z-50 max-w-md overflow-hidden rounded-2xl border px-4 py-3 text-xs font-medium shadow-2xl backdrop-blur-xl cursor-pointer ${
                  toast.isError
                    ? "border-rose-500/40 bg-rose-950/90 text-rose-200"
                    : "border-emerald-500/35 bg-zinc-900/95 text-emerald-200"
                }`}
              >
                <div className="flex items-center gap-3">
                  <span className="leading-relaxed">{toast.message}</span>
                  {toast.action && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        const fn = toast.action?.onClick;
                        setToast(null);
                        fn?.();
                      }}
                      className="shrink-0 rounded-lg bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-2.5 py-1 text-[11px] font-semibold text-white shadow hover:brightness-110 transition cursor-pointer"
                    >
                      {toast.action.label}
                    </button>
                  )}
                </div>
                <div
                  style={{
                    animationDuration: `${toast.durationMs ?? 4000}ms`,
                  }}
                  className={`animate-toast-progress absolute inset-x-0 bottom-0 h-0.5 ${
                    toast.isError ? "bg-rose-400/70" : "bg-emerald-400/70"
                  }`}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </main>

        <AnimatePresence>
          {onboardingOpen && (
            <OnboardingModal
              currentTheme={settings.theme}
              onSelectTheme={handleSelectThemeQuick}
              onStartBatchImport={() => {
                handleCloseOnboarding();
                setBatchImportOpen(true);
              }}
              onClose={handleCloseOnboarding}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {addToCollectionOpen && activeCollection && (
            <AddToCollectionModal
              collection={activeCollection}
              games={games}
              nsfwBlur={settings.nsfwBlur}
              onClose={() => setAddToCollectionOpen(false)}
              onConfirmAdd={handleConfirmAddToActiveCollection}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {updateModalOpen && availableUpdate && (
            <UpdateModal
              updateInfo={availableUpdate}
              onClose={() => setUpdateModalOpen(false)}
              onNotify={notify}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {batchImportOpen && (
            <BatchImportModal
              existingGames={games}
              defaultMagpie={settings.defaultMagpie}
              defaultSource={settings.preferredSource}
              defaultTitleLanguage={settings.titleLanguage}
              onClose={() => setBatchImportOpen(false)}
              onImported={handleBatchImported}
              onNotify={notify}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {modalOpen && (
            <GameModal
              initialGame={editingGame}
              defaultSource={settings.preferredSource}
              defaultTitleLanguage={settings.titleLanguage}
              onClose={() => {
                setModalOpen(false);
                setEditingGame(null);
              }}
              onSaved={handleGameSaved}
              onNotify={notify}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {contextMenu && (
            <GameContextMenu
              menu={contextMenu}
              isRunning={runningIds.has(contextMenu.game.id)}
              batchCount={isContextBatch ? selectedIds.size : 1}
              canMultiSelect={isLibraryNav && !selectedGame}
              isSelected={selectedIds.has(contextMenu.game.id)}
              onToggleSelect={handleToggleSelectGame}
              collections={collections}
              activeCollectionName={activeCollection?.name ?? null}
              onRemoveFromActiveCollection={(g) =>
                handleRemoveFromActiveCollection(
                  isContextBatch ? Array.from(selectedIds) : [g.id]
                )
              }
              onClose={() => setContextMenu(null)}
              onLaunch={handleLaunchGame}
              onStop={handleStopGame}
              onToggleLe={handleQuickToggleLe}
              onToggleMagpie={handleQuickToggleMagpie}
              onChangeStatus={handleQuickStatus}
              onToggleCollection={handleToggleGameCollection}
              onCreateCollection={() => {
                setCollectionNameInput("");
                setCollectionModal({ mode: "create" });
              }}
              onEdit={(g) => {
                setEditingGame(g);
                setModalOpen(true);
              }}
              onChangeLocalCover={handleChangeLocalCover}
              onRefetchCover={handleRefetchCover}
              onToggleNsfw={handleQuickToggleNsfw}
              onOpenGameDir={(g) => handleOpenPath(g.exePath, "游戏目录")}
              onOpenSaveDir={(g) => handleOpenPath(g.saveDir, "存档目录")}
              onOpenUrl={handleOpenExternalUrl}
              onDelete={handleRequestDeleteGame}
            />
          )}
        </AnimatePresence>

        {/* 新建 / 重命名收藏夹弹窗 */}
        <AnimatePresence>
          {collectionModal && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16, ease: EASE_OUT }}
              onClick={() => setCollectionModal(null)}
              className="fixed inset-0 z-[110] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.95, y: 8 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, y: 6 }}
                transition={SPRING_GENTLE}
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-sm rounded-3xl border border-zinc-800 bg-zinc-950 p-6 shadow-2xl"
              >
                <div className="mb-4 flex items-center justify-between">
                  <h3 className="text-base font-semibold text-zinc-100">
                    {collectionModal.mode === "create"
                      ? "新建收藏夹"
                      : "重命名收藏夹"}
                  </h3>
                  <button
                    onClick={() => setCollectionModal(null)}
                    className="rounded-lg p-1 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200 transition cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <form
                  onSubmit={handleSubmitCollectionModal}
                  className="space-y-4"
                >
                  <input
                    autoFocus
                    value={collectionNameInput}
                    onChange={(e) => setCollectionNameInput(e.target.value)}
                    placeholder="例如：柚子社、神作、纯爱废萌..."
                    className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-500 outline-none focus:border-fuchsia-500"
                  />
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setCollectionModal(null)}
                      className="rounded-xl border border-zinc-800 px-4 py-2 text-xs text-zinc-300 hover:bg-zinc-900 transition cursor-pointer"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      disabled={!collectionNameInput.trim()}
                      className="rounded-xl bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-5 py-2 text-xs font-medium text-white shadow-lg shadow-fuchsia-500/20 hover:brightness-110 transition disabled:opacity-40 cursor-pointer"
                    >
                      确认
                    </button>
                  </div>
                </form>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence>
          {deletingCollection && (
            <ConfirmDialog
              title="删除收藏夹"
              description={`确定要删除收藏夹「${deletingCollection.name}」吗？仅删除该分类，里面的游戏不会被移除。`}
              confirmText="确认删除"
              onConfirm={handleConfirmDeleteCollection}
              onCancel={() => setDeletingCollection(null)}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {batchDeletingIds && batchDeletingIds.length > 0 && (
            <ConfirmDialog
              title="批量移出游戏库"
              description={`确定要将选中的 ${batchDeletingIds.length} 部作品从游戏库移出吗？此操作仅清除管理记录，绝不会删除本地硬盘中的游戏文件。`}
              confirmText={`确认移出 (${batchDeletingIds.length} 部)`}
              onConfirm={handleConfirmBatchDeleteGames}
              onCancel={() => setBatchDeletingIds(null)}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {closeModalMode && (
            <CloseConfirmModal
              mode={closeModalMode}
              runningGames={runningGames}
              onMinimizeToTray={handleCloseToTray}
              onExitApp={handleCloseExitApp}
              onCancel={() => setCloseModalMode(null)}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {deletingGame && (
            <ConfirmDialog
              title="从游戏库移除"
              description={`确定要将「${deletingGame.title}」从游戏库移除吗？此操作仅清除管理记录，不会删除本地硬盘中的游戏文件。`}
              confirmText="确认移除"
              onConfirm={handleConfirmDeleteGame}
              onCancel={() => setDeletingGame(null)}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {journalLightbox && (
            <JournalLightboxModal
              entry={journalLightbox.entry}
              game={games.find((g) => g.id === journalLightbox.entry.gameId)}
              initialImageIndex={journalLightbox.imageIndex}
              nsfwBlur={settings.nsfwBlur}
              onClose={() => setJournalLightbox(null)}
              onEdit={(entry) => {
                setJournalLightbox(null);
                setJournalEditorState({ editing: entry });
              }}
              onDelete={(entry) => setDeletingJournalEntry(entry)}
              onOpenGame={(gid) => {
                setJournalLightbox(null);
                setSelectedGameId(gid);
              }}
              onNotify={notify}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {pendingModalState && (
            <PendingScreenshotsModal
              games={games}
              screenshots={pendingScreenshots}
              initialGameId={pendingModalState.initialGameId}
              defaultDurationSeconds={pendingModalState.defaultDuration}
              onStartCompose={({
                gameId,
                selectedShots,
                sessionDurationSeconds,
              }) => {
                setPendingModalState(null);
                setJournalEditorState({
                  defaultGameId: gameId,
                  defaultDuration: sessionDurationSeconds,
                  defaultImages: selectedShots.map((s) => ({
                    imagePath: s.imagePath,
                    caption: "",
                    spoiler: false,
                  })),
                  pendingSourceShots: selectedShots.map((s) => ({
                    id: s.id,
                    imagePath: s.imagePath,
                  })),
                });
              }}
              onDeleted={async () => {
                const next = await api.listPendingScreenshots().catch(() => []);
                setPendingScreenshots(next);
              }}
              onClose={() => setPendingModalState(null)}
              onNotify={notify}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {journalEditorState && (
            <JournalEditorModal
              games={games}
              existingEntries={journalEntries}
              initialEntry={journalEditorState.editing}
              defaultGameId={journalEditorState.defaultGameId}
              defaultSessionDurationSeconds={journalEditorState.defaultDuration}
              defaultImages={journalEditorState.defaultImages}
              onSaved={(saved) => {
                setJournalEntries((prev) => {
                  const exists = prev.some((e) => e.id === saved.id);
                  const next = exists
                    ? prev.map((e) => (e.id === saved.id ? saved : e))
                    : [saved, ...prev];
                  return next.sort((a, b) =>
                    b.createdAt.localeCompare(a.createdAt)
                  );
                });
                const sourceShots = journalEditorState.pendingSourceShots ?? [];
                if (sourceShots.length > 0) {
                  const normPath = (p: string) =>
                    p.replace(/\\/g, "/").toLowerCase();
                  const savedPathSet = new Set(
                    saved.images.map((img) => normPath(img.imagePath))
                  );
                  const consumedIds = sourceShots
                    .filter((s) => savedPathSet.has(normPath(s.imagePath)))
                    .map((s) => s.id);
                  if (consumedIds.length > 0) {
                    void api
                      .deletePendingScreenshots(consumedIds, false)
                      .then(() => api.listPendingScreenshots())
                      .then(setPendingScreenshots)
                      .catch(() => {});
                  }
                }
                setJournalEditorState(null);
                notify("游玩履历已保存");
              }}
              onClose={() => setJournalEditorState(null)}
              onNotify={notify}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {inputContextMenu && (
            <InputContextMenu
              menu={inputContextMenu}
              onClose={() => setInputContextMenu(null)}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {deletingJournalEntry && (
            <ConfirmDialog
              title="删除游玩履历"
              description="确定要删除这条游玩履历及其附带截图吗？此操作不可恢复。"
              confirmText="确认删除"
              onConfirm={handleConfirmDeleteJournalEntry}
              onCancel={() => setDeletingJournalEntry(null)}
            />
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}

export default App;
