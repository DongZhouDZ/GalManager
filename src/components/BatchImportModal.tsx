import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckSquare,
  ChevronDown,
  FolderSearch,
  Gamepad2,
  Images,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Square,
  X,
} from "lucide-react";
import { api, pickFolder } from "../api";
import { EASE_OUT, SPRING_GENTLE } from "../motion";
import {
  STATUS_META,
  type BatchImportItem,
  type Game,
  type GameStatus,
  type ScannedGameCandidate,
  type ScraperResult,
  type TitleLanguage,
} from "../types";
import { CustomSelect } from "./CustomSelect";

interface BatchImportModalProps {
  existingGames: Game[];
  defaultMagpie: boolean;
  defaultSource?: "vndb" | "bangumi";
  defaultTitleLanguage?: TitleLanguage;
  onClose: () => void;
  onImported: (imported: Game[], skipped: number) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

interface EditableCandidate extends ScannedGameCandidate {
  key: string;
  selected: boolean;
}

interface ReviewItem {
  key: string;
  sourceCandidate: EditableCandidate;
  selected: boolean;
  userTouchedSelect: boolean;
  // 当前采用的作品信息（可直接编辑或点候选覆盖）
  title: string;
  originalTitle: string;
  titleZh: string;
  titleJa: string;
  developer: string;
  releaseDate: string;
  description: string;
  coverUrl: string;
  tags: string[];
  vndbId: string;
  bangumiId: string;
  nsfw: boolean;
  // 匹配状态与候选结果
  matching: boolean;
  matchedSource: "vndb" | "bangumi" | "none";
  candidates: ScraperResult[];
  expanded: boolean;
  searchQuery: string;
  searchSource: "vndb" | "bangumi";
}

type ImportTab = "local" | "steam";
type WizardStep = "scan" | "review";

function fileNameOnly(p: string): string {
  const norm = p.replace(/\\/g, "/");
  const idx = norm.lastIndexOf("/");
  return idx >= 0 ? norm.slice(idx + 1) : norm;
}

function normalizeTitleKey(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\s\-_·・:：!！?？~～「」『』()（）[\]【】,.，。]/g, "");
}

function normalizePathKey(p: string): string {
  return p.trim().replace(/\//g, "\\").toLowerCase();
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (val) => {
        window.clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/** 实时与库里已有游戏查重（支持按 VNDB ID / Bangumi ID / Steam ID / 正式名 / 原名 / 路径比对） */
function findDuplicateInLibrary(
  item: {
    title: string;
    originalTitle: string;
    vndbId: string;
    bangumiId: string;
    steamAppId: string;
    exePath: string;
  },
  existingGames: Game[]
): { game: Game; reason: string } | null {
  const vndb = item.vndbId.trim().toLowerCase();
  const bgm = item.bangumiId.trim().toLowerCase();
  const steam = item.steamAppId.trim();
  const exe = normalizePathKey(item.exePath);
  const titleKey = normalizeTitleKey(item.title);
  const origKey = normalizeTitleKey(item.originalTitle);

  for (const g of existingGames) {
    if (vndb && g.vndbId && g.vndbId.trim().toLowerCase() === vndb) {
      return { game: g, reason: "同作品 (VNDB)" };
    }
    if (bgm && g.bangumiId && g.bangumiId.trim().toLowerCase() === bgm) {
      return { game: g, reason: "同作品 (Bangumi)" };
    }
    if (steam && g.steamAppId && g.steamAppId.trim() === steam) {
      return { game: g, reason: "同 Steam 作品" };
    }
    if (exe && g.exePath && normalizePathKey(g.exePath) === exe) {
      return { game: g, reason: "同启动程序" };
    }
    const gTitleKey = normalizeTitleKey(g.title);
    const gOrigKey = normalizeTitleKey(g.originalTitle);
    if (
      titleKey.length >= 2 &&
      (titleKey === gTitleKey || (gOrigKey.length >= 2 && titleKey === gOrigKey))
    ) {
      return { game: g, reason: "同名作品" };
    }
    if (
      origKey.length >= 2 &&
      (origKey === gTitleKey || (gOrigKey.length >= 2 && origKey === gOrigKey))
    ) {
      return { game: g, reason: "同原名作品" };
    }
  }
  return null;
}

export function BatchImportModal({
  existingGames,
  defaultMagpie,
  defaultSource = "vndb",
  defaultTitleLanguage = "zh",
  onClose,
  onImported,
  onNotify,
}: BatchImportModalProps) {
  const [step, setStep] = useState<WizardStep>("scan");
  const [tab, setTab] = useState<ImportTab>("local");

  // 第一步：扫描状态
  const [localRootDir, setLocalRootDir] = useState("");
  const [localItems, setLocalItems] = useState<EditableCandidate[]>([]);
  const [scanningLocal, setScanningLocal] = useState(false);

  const [steamItems, setSteamItems] = useState<EditableCandidate[]>([]);
  const [steamLoaded, setSteamLoaded] = useState(false);
  const [scanningSteam, setScanningSteam] = useState(false);

  const [filterText, setFilterText] = useState("");
  const [defaultStatus, setDefaultStatus] = useState<GameStatus>("unplayed");
  const [useLe, setUseLe] = useState(false);
  const [useMagpie, setUseMagpie] = useState(defaultMagpie);
  const [preferredSource, setPreferredSource] = useState<"vndb" | "bangumi">(
    defaultSource
  );
  const [titleLanguage, setTitleLanguage] = useState<TitleLanguage>(
    defaultTitleLanguage
  );

  // 第二步：匹配预览 & 选名选封面 & 查重状态
  const [reviewItems, setReviewItems] = useState<ReviewItem[]>([]);
  const [matchProgress, setMatchProgress] = useState({ done: 0, total: 0 });
  const [importing, setImporting] = useState(false);
  const matchRunIdRef = useRef(0);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !importing) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("keydown", handleKey);
      matchRunIdRef.current += 1;
    };
  }, [onClose, importing]);

  useEffect(() => {
    if (tab === "steam" && !steamLoaded && !scanningSteam) {
      runSteamScan();
    }
  }, [tab, steamLoaded, scanningSteam]);

  async function handlePickAndScanLocal() {
    const dir = await pickFolder("选择存放游戏的大文件夹（如 D:\\Galgame）");
    if (!dir) return;
    setLocalRootDir(dir);
    await runLocalScan(dir);
  }

  async function runLocalScan(dir: string) {
    if (!dir) return;
    setScanningLocal(true);
    try {
      const list = await api.scanLocalFolder(dir);
      setLocalItems(
        list.map((c, idx) => ({
          ...c,
          key: `local-${c.folderPath}-${idx}`,
          // 同路径已存在的默认不勾（省去重复联网匹配），但不锁死，想勾随时可勾
          selected: !c.alreadyImported,
        }))
      );
      if (list.length === 0) {
        onNotify("该目录下未扫描到可执行游戏程序", true);
      }
    } catch (err) {
      onNotify(`扫描失败: ${String(err)}`, true);
    } finally {
      setScanningLocal(false);
    }
  }

  async function runSteamScan() {
    setScanningSteam(true);
    try {
      const list = await api.scanSteamGames();
      setSteamItems(
        list.map((c) => ({
          ...c,
          key: `steam-${c.steamAppId}`,
          selected: false,
        }))
      );
      setSteamLoaded(true);
    } catch (err) {
      onNotify(`扫描 Steam 游戏失败: ${String(err)}`, true);
    } finally {
      setScanningSteam(false);
    }
  }

  const currentItems = tab === "local" ? localItems : steamItems;
  const setCurrentItems = tab === "local" ? setLocalItems : setSteamItems;
  const isScanning = tab === "local" ? scanningLocal : scanningSteam;

  const visibleScanItems = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    return currentItems.filter((item) => {
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.folderName.toLowerCase().includes(q) ||
        item.steamAppId.includes(q)
      );
    });
  }, [currentItems, filterText]);

  const scanSelectedItems = useMemo(
    () => currentItems.filter((i) => i.selected && i.title.trim().length > 0),
    [currentItems]
  );

  const allVisibleScanSelected =
    visibleScanItems.length > 0 && visibleScanItems.every((i) => i.selected);

  function toggleSelectAllVisibleScan() {
    const keys = new Set(visibleScanItems.map((i) => i.key));
    const nextVal = !allVisibleScanSelected;
    setCurrentItems((prev) =>
      prev.map((item) =>
        keys.has(item.key) ? { ...item, selected: nextVal } : item
      )
    );
  }

  function updateScanItem(key: string, patch: Partial<EditableCandidate>) {
    setCurrentItems((prev) =>
      prev.map((item) => (item.key === key ? { ...item, ...patch } : item))
    );
  }

  function resolveLangTitles(
    zhRaw: string,
    jaRaw: string,
    fallbackTitle: string,
    fallbackOrig: string,
    lang: TitleLanguage
  ): { primary: string; secondary: string } {
    const zh = zhRaw.trim();
    const ja = jaRaw.trim();
    if (lang === "ja") {
      const primary = ja || fallbackTitle || zh;
      const secondary =
        zh && zh !== primary
          ? zh
          : fallbackOrig && fallbackOrig !== primary
            ? fallbackOrig
            : "";
      return { primary, secondary };
    }
    const primary = zh || ja || fallbackTitle;
    const secondary =
      ja && ja !== primary
        ? ja
        : fallbackOrig && fallbackOrig !== primary
          ? fallbackOrig
          : "";
    return { primary, secondary };
  }

  function handleSwitchTitleLanguage(nextLang: TitleLanguage) {
    setTitleLanguage(nextLang);
    // 在核对步骤中，即时把已匹配条目的主副标题按中/日互换
    setReviewItems((prev) =>
      prev.map((item) => {
        if (item.matchedSource === "none") return item;
        if (!item.titleZh && !item.titleJa) return item;
        const { primary, secondary } = resolveLangTitles(
          item.titleZh,
          item.titleJa,
          item.title,
          item.originalTitle,
          nextLang
        );
        return {
          ...item,
          title: primary || item.title,
          originalTitle: secondary,
        };
      })
    );
  }

  function applyScraperChoice(
    item: ReviewItem,
    choice: ScraperResult,
    lang: TitleLanguage = titleLanguage
  ): Partial<ReviewItem> {
    const zh = (choice.titleZh || "").trim();
    const ja = (choice.titleJa || "").trim();
    const { primary, secondary } = resolveLangTitles(
      zh,
      ja,
      choice.title.trim() || item.sourceCandidate.title,
      choice.originalTitle || "",
      lang
    );
    const nextTitle = primary || item.sourceCandidate.title;
    const nextVndb = choice.source === "vndb" ? choice.sourceId : "";
    const nextBgm = choice.source === "bangumi" ? choice.sourceId : "";
    const dup = findDuplicateInLibrary(
      {
        title: nextTitle,
        originalTitle: secondary,
        vndbId: nextVndb,
        bangumiId: nextBgm,
        steamAppId: item.sourceCandidate.steamAppId,
        exePath: item.sourceCandidate.exePath,
      },
      existingGames
    );

    return {
      title: nextTitle,
      originalTitle: secondary,
      titleZh: zh,
      titleJa: ja,
      developer: choice.developer || "",
      releaseDate: choice.releaseDate || "",
      description: choice.description || "",
      coverUrl: choice.coverUrl || "",
      tags: choice.tags || [],
      vndbId: nextVndb,
      bangumiId: nextBgm,
      nsfw: Boolean(choice.nsfw),
      matchedSource: choice.source,
      // 若用户尚未手动改过勾选状态，且查出库中已有，自动取消勾选防重
      selected: item.userTouchedSelect ? item.selected : !dup,
    };
  }

  /** 进入第二步：3 路并发 + 5.5 秒超时 + 故障源连续失败 2 次自动跳过 */
  async function handleGoReviewStep() {
    if (scanSelectedItems.length === 0) return;

    const runId = ++matchRunIdRef.current;
    const initialReview: ReviewItem[] = scanSelectedItems.map((cand) => {
      const dup = findDuplicateInLibrary(
        {
          title: cand.title,
          originalTitle: "",
          vndbId: "",
          bangumiId: "",
          steamAppId: cand.steamAppId,
          exePath: cand.exePath,
        },
        existingGames
      );
      return {
        key: cand.key,
        sourceCandidate: cand,
        selected: !dup,
        userTouchedSelect: false,
        title: cand.title,
        originalTitle: "",
        titleZh: "",
        titleJa: "",
        developer: "",
        releaseDate: "",
        description: "",
        coverUrl: "",
        tags: [],
        vndbId: "",
        bangumiId: "",
        nsfw: false,
        matching: true,
        matchedSource: "none",
        candidates: [],
        expanded: false,
        searchQuery: cand.title,
        searchSource: preferredSource,
      };
    });

    setReviewItems(initialReview);
    setMatchProgress({ done: 0, total: initialReview.length });
    setStep("review");

    const sources: ("vndb" | "bangumi")[] =
      preferredSource === "bangumi" ? ["bangumi", "vndb"] : ["vndb", "bangumi"];

    // 故障源熔断计数：连续失败/超时 2 次则本轮自动跳过该数据源
    const consecutiveFails: Record<"vndb" | "bangumi", number> = {
      vndb: 0,
      bangumi: 0,
    };
    const disabledSources = new Set<"vndb" | "bangumi">();

    let nextIndex = 0;
    let finishedCount = 0;

    async function worker() {
      while (true) {
        if (matchRunIdRef.current !== runId) return;
        const idx = nextIndex++;
        if (idx >= initialReview.length) return;

        const cur = initialReview[idx];
        let foundList: ScraperResult[] = [];
        let usedSource: "vndb" | "bangumi" = preferredSource;

        for (const src of sources) {
          if (matchRunIdRef.current !== runId) return;
          if (disabledSources.has(src)) continue;
          try {
            const list = await withTimeout(
              api.scrapeMetadata(src, cur.searchQuery, titleLanguage),
              5500
            );
            consecutiveFails[src] = 0;
            if (list.length > 0) {
              foundList = list;
              usedSource = src;
              break;
            }
          } catch {
            consecutiveFails[src] += 1;
            if (consecutiveFails[src] >= 2) {
              disabledSources.add(src);
            }
          }
        }

        if (matchRunIdRef.current !== runId) return;

        finishedCount += 1;
        setReviewItems((prev) =>
          prev.map((item) => {
            if (item.key !== cur.key) return item;
            if (foundList.length > 0) {
              return {
                ...item,
                ...applyScraperChoice(item, foundList[0]),
                matching: false,
                candidates: foundList,
                searchSource: usedSource,
              };
            }
            return {
              ...item,
              matching: false,
              candidates: [],
            };
          })
        );
        setMatchProgress({ done: finishedCount, total: initialReview.length });

        // 两个数据源都熔断时，立刻结束剩余等待，不再白等
        if (disabledSources.size >= 2) {
          matchRunIdRef.current += 1;
          setReviewItems((prev) =>
            prev.map((item) =>
              item.matching ? { ...item, matching: false } : item
            )
          );
          setMatchProgress({
            done: initialReview.length,
            total: initialReview.length,
          });
          onNotify(
            "VNDB 与 Bangumi 当前均连接超时，已自动跳过剩余匹配，可直接导入或稍后手动重搜",
            true
          );
          return;
        }
      }
    }

    const concurrency = Math.min(3, initialReview.length);
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
  }

  function handleStopMatching() {
    matchRunIdRef.current += 1;
    setReviewItems((prev) =>
      prev.map((item) =>
        item.matching ? { ...item, matching: false } : item
      )
    );
    setMatchProgress((prev) => ({ done: prev.total, total: prev.total }));
  }

  /** 在第二步针对某一条目手动改词或切源重搜 */
  async function handleReSearchSingle(
    key: string,
    source: "vndb" | "bangumi",
    query: string
  ) {
    const q = query.trim();
    if (!q) return;
    setReviewItems((prev) =>
      prev.map((item) =>
        item.key === key
          ? { ...item, matching: true, searchSource: source, searchQuery: q }
          : item
      )
    );
    try {
      const list = await withTimeout(
        api.scrapeMetadata(source, q, titleLanguage),
        5500
      );
      setReviewItems((prev) =>
        prev.map((item) => {
          if (item.key !== key) return item;
          if (list.length > 0) {
            return {
              ...item,
              ...applyScraperChoice(item, list[0]),
              matching: false,
              candidates: list,
              expanded: true,
            };
          }
          return { ...item, matching: false, candidates: [], expanded: true };
        })
      );
      if (list.length === 0) {
        onNotify(`未在 ${source.toUpperCase()} 找到「${q}」的匹配结果`, true);
      }
    } catch (err) {
      setReviewItems((prev) =>
        prev.map((item) =>
          item.key === key ? { ...item, matching: false } : item
        )
      );
      onNotify(`搜索失败: ${String(err)}`, true);
    }
  }

  function updateReviewItem(key: string, patch: Partial<ReviewItem>) {
    setReviewItems((prev) =>
      prev.map((item) => (item.key === key ? { ...item, ...patch } : item))
    );
  }

  function resetToFolderTitle(item: ReviewItem) {
    updateReviewItem(item.key, {
      title: item.sourceCandidate.title,
      originalTitle: "",
      titleZh: "",
      titleJa: "",
      developer: "",
      releaseDate: "",
      description: "",
      coverUrl: "",
      tags: [],
      vndbId: "",
      bangumiId: "",
      nsfw: false,
      matchedSource: "none",
    });
  }

  // 实时计算第二步每条的查重状态
  const reviewWithDup = useMemo(() => {
    return reviewItems.map((item) => ({
      item,
      duplicate: findDuplicateInLibrary(
        {
          title: item.title,
          originalTitle: item.originalTitle,
          vndbId: item.vndbId,
          bangumiId: item.bangumiId,
          steamAppId: item.sourceCandidate.steamAppId,
          exePath: item.sourceCandidate.exePath,
        },
        existingGames
      ),
    }));
  }, [reviewItems, existingGames]);

  const reviewSelectedCount = useMemo(
    () => reviewItems.filter((i) => i.selected && i.title.trim()).length,
    [reviewItems]
  );

  const duplicateCount = useMemo(
    () => reviewWithDup.filter((x) => x.duplicate !== null).length,
    [reviewWithDup]
  );

  /** 直接跳过在线匹配，用第一步的结果入库 */
  async function handleDirectImportWithoutMatch() {
    if (scanSelectedItems.length === 0) return;
    setImporting(true);
    try {
      const payload: BatchImportItem[] = scanSelectedItems.map((item) => ({
        title: item.title.trim(),
        exePath: item.exePath,
        launchType: item.launchType,
        steamAppId: item.steamAppId,
        status: defaultStatus,
        useLocaleEmulator: item.launchType === "local" ? useLe : false,
        useMagpie,
        allowDuplicate: true,
      }));
      const summary = await api.batchImportGames(payload);
      onImported(summary.imported, summary.skipped);
    } catch (err) {
      onNotify(`批量导入失败: ${String(err)}`, true);
    } finally {
      setImporting(false);
    }
  }

  /** 第二步最终确认入库（带挑好的正式名、封面与资料） */
  async function handleConfirmReviewImport() {
    const picked = reviewItems.filter((i) => i.selected && i.title.trim());
    if (picked.length === 0) return;

    // 停止可能仍在进行的剩余匹配
    matchRunIdRef.current += 1;
    setImporting(true);
    try {
      const payload: BatchImportItem[] = picked.map((item) => ({
        title: item.title.trim(),
        originalTitle: item.originalTitle,
        developer: item.developer,
        releaseDate: item.releaseDate,
        description: item.description,
        coverUrl: item.coverUrl,
        tags: item.tags,
        vndbId: item.vndbId,
        bangumiId: item.bangumiId,
        nsfw: item.nsfw,
        exePath: item.sourceCandidate.exePath,
        launchType: item.sourceCandidate.launchType,
        steamAppId: item.sourceCandidate.steamAppId,
        status: defaultStatus,
        useLocaleEmulator:
          item.sourceCandidate.launchType === "local" ? useLe : false,
        useMagpie,
        // 用户在第二步看过查重提示并明确勾选，后端尊重用户选择
        allowDuplicate: true,
      }));

      const summary = await api.batchImportGames(payload);
      onImported(summary.imported, summary.skipped);
    } catch (err) {
      onNotify(`导入失败: ${String(err)}`, true);
    } finally {
      setImporting(false);
    }
  }

  const isMatchingAny =
    step === "review" && matchProgress.done < matchProgress.total;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16, ease: EASE_OUT }}
      onClick={() => !importing && onClose()}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.98, y: 6 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.98, y: 6 }}
        transition={SPRING_GENTLE}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-dialog border border-line bg-canvas shadow-dialog"
      >
        {/* 顶栏 + 步骤指示 */}
        <div className="flex items-center justify-between border-b border-line/80 px-6 py-4">
          <div className="flex items-center gap-3">
            <FolderSearch className="h-5 w-5 text-link" />
            <div>
              <div className="flex items-center gap-2.5">
                <h2 className="text-base font-semibold text-ink">
                  批量扫描导入
                </h2>
                <div className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-line bg-surface/90 px-2.5 py-0.5 text-[11px]">
                  <span
                    className={
                      step === "scan"
                        ? "font-semibold text-highlight"
                        : "text-muted"
                    }
                  >
                    1. 选游戏与程序
                  </span>
                  <span className="text-muted">→</span>
                  <span
                    className={
                      step === "review"
                        ? "font-semibold text-highlight"
                        : "text-muted"
                    }
                  >
                    2. 挑名字封面与查重
                  </span>
                </div>
              </div>
              <p className="text-[11px] text-muted mt-0.5">
                {step === "scan"
                  ? "先扫描本地文件夹或本机 Steam 游戏，勾选要导入的作品并核对主程序"
                  : "核对并挑选每部作品的正式名称与封面，自动与库中已有作品查重后再入库"}
              </p>
            </div>
          </div>
          <button
            onClick={() => !importing && onClose()}
            className="rounded-lg p-1.5 text-secondary hover:bg-line hover:text-heading transition cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* ==================== 第一步：扫描与选程序 ==================== */}
        {step === "scan" ? (
          <>
            <div className="border-b border-line/80 bg-surface/40 px-6 py-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex rounded-xl border border-line bg-canvas p-1 text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => {
                      setTab("local");
                      setFilterText("");
                    }}
                    className={`relative overflow-hidden rounded-lg border px-3.5 py-1.5 transition-all duration-200 active:scale-[0.97] cursor-pointer ${
                      tab === "local"
                        ? "border-accent/30 bg-accent/20 text-selected"
                        : "border-transparent text-secondary hover:bg-surface hover:text-heading"
                    }`}
                  >
                    <span className="relative z-10">本地文件夹扫描</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTab("steam");
                      setFilterText("");
                    }}
                    className={`relative overflow-hidden rounded-lg border px-3.5 py-1.5 transition-all duration-200 active:scale-[0.97] cursor-pointer ${
                      tab === "steam"
                        ? "border-sky-500/35 bg-sky-500/20 text-info"
                        : "border-transparent text-secondary hover:bg-surface hover:text-heading"
                    }`}
                  >
                    <span className="relative z-10">本机 Steam 游戏</span>
                  </button>
                </div>

                {tab === "local" ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {localRootDir && (
                      <span
                        className="max-w-xs truncate rounded-lg border border-line bg-canvas/80 px-2.5 py-1.5 text-[11px] text-secondary"
                        title={localRootDir}
                      >
                        {localRootDir}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={handlePickAndScanLocal}
                      disabled={scanningLocal}
                      className="inline-flex items-center gap-1.5 rounded-control bg-action px-3.5 py-1.5 text-xs font-medium text-white hover:brightness-105 active:scale-[0.98] transition disabled:opacity-50 cursor-pointer"
                    >
                      {scanningLocal ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <FolderSearch className="h-3.5 w-3.5" />
                      )}
                      {localRootDir ? "更换文件夹" : "选择文件夹并扫描"}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={runSteamScan}
                    disabled={scanningSteam}
                    className="inline-flex items-center gap-1.5 rounded-control border border-sky-500/30 bg-sky-500/15 px-3.5 py-1.5 text-xs font-medium text-info hover:bg-sky-500/25 active:scale-[0.98] transition disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${scanningSteam ? "animate-spin" : ""}`}
                    />
                    重新扫描本机 Steam
                  </button>
                )}
              </div>

              {currentItems.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={toggleSelectAllVisibleScan}
                      disabled={visibleScanItems.length === 0}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-canvas px-2.5 py-1 text-xs text-body hover:bg-line transition disabled:opacity-40 cursor-pointer"
                    >
                      {allVisibleScanSelected ? (
                        <CheckSquare className="h-3.5 w-3.5 text-link" />
                      ) : (
                        <Square className="h-3.5 w-3.5 text-muted" />
                      )}
                      {allVisibleScanSelected ? "取消全选" : "全选当前列表"}
                    </button>

                    <span className="text-[11px] text-muted">
                      共扫到 {currentItems.length} 部（已勾选{" "}
                      <span className="text-highlight font-medium">
                        {scanSelectedItems.length}
                      </span>{" "}
                      部）
                    </span>
                  </div>

                  <div className="relative">
                    <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                    <input
                      value={filterText}
                      onChange={(e) => setFilterText(e.target.value)}
                      placeholder="快速筛选..."
                      className="w-44 rounded-lg border border-line bg-canvas py-1 pr-2.5 pl-8 text-xs text-ink placeholder-muted outline-none focus:border-accent/60 transition"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* 第一步清单 */}
            <div className="flex-1 overflow-y-auto p-5">
              {isScanning ? (
                <div className="flex flex-col items-center justify-center py-16 text-secondary gap-3">
                  <Loader2 className="h-8 w-8 animate-spin text-link" />
                  <p className="text-xs">
                    {tab === "local"
                      ? "正在扫描文件夹中的游戏主程序..."
                      : "正在自动查找本机已安装的 Steam 游戏..."}
                  </p>
                </div>
              ) : currentItems.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-14 text-center">
                  <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-line bg-surface">
                    <Gamepad2 className="h-7 w-7 text-muted" />
                  </div>
                  {tab === "local" ? (
                    <>
                      <p className="text-sm font-medium text-heading mb-1">
                        选择一个存放游戏的根目录开始扫描
                      </p>
                      <p className="max-w-md text-xs text-muted mb-5">
                        先挑好游戏和启动程序，下一步会帮你在线匹配正式作品名、封面并与库内查重。
                      </p>
                      <button
                        type="button"
                        onClick={handlePickAndScanLocal}
                        className="inline-flex items-center gap-1.5 rounded-control bg-action px-4 py-2 text-xs font-medium text-white hover:brightness-105 transition cursor-pointer"
                      >
                        <FolderSearch className="h-4 w-4" />
                        选择文件夹
                      </button>
                    </>
                  ) : (
                    <>
                      <p className="text-sm font-medium text-heading mb-1">
                        未检测到本机已安装的 Steam 游戏
                      </p>
                      <p className="max-w-md text-xs text-muted">
                        请确认电脑已安装 Steam 客户端且至少安装了一款游戏，或点击右上角重新扫描。
                      </p>
                    </>
                  )}
                </div>
              ) : visibleScanItems.length === 0 ? (
                <div className="py-12 text-center text-xs text-muted">
                  当前筛选条件下没有可显示的作品
                </div>
              ) : (
                <div className="space-y-2">
                  {visibleScanItems.map((item) => (
                    <div
                      key={item.key}
                      onClick={() =>
                        updateScanItem(item.key, { selected: !item.selected })
                      }
                      className={`flex flex-wrap items-center gap-3 rounded-2xl border p-3 transition select-none cursor-pointer ${
                        item.selected
                          ? "border-accent/40 bg-accent/10"
                          : "border-line/80 bg-surface/50 hover:border-edge"
                      }`}
                    >
                      <div
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition ${
                          item.selected
                            ? "border-link bg-action text-white"
                            : "border-edge bg-canvas"
                        }`}
                      >
                        {item.selected && (
                          <Check className="h-3.5 w-3.5 stroke-[3]" />
                        )}
                      </div>

                      <div
                        className="min-w-0 flex-1 space-y-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center gap-2">
                          <input
                            value={item.title}
                            onChange={(e) =>
                              updateScanItem(item.key, {
                                title: e.target.value,
                              })
                            }
                            className="min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-1.5 py-0.5 text-sm font-medium text-ink outline-none hover:border-line focus:border-accent/60 focus:bg-canvas/80"
                          />
                          {item.alreadyImported && (
                            <span
                              className="shrink-0 rounded-full border border-edge bg-line/80 px-2 py-0.5 text-[10px] text-secondary"
                              title="库中已有相同路径或 Steam 记录（下一步还会按正式作品名再次深度查重）"
                            >
                              同路径已存在
                            </span>
                          )}
                          {item.launchType === "steam" && (
                            <span className="shrink-0 rounded-full border border-sky-500/30 bg-sky-500/15 px-2 py-0.5 text-[10px] text-info">
                              Steam
                            </span>
                          )}
                        </div>
                        <div
                          className="truncate px-1.5 text-[11px] text-muted"
                          title={item.folderPath || item.exePath}
                        >
                          {item.launchType === "steam"
                            ? item.folderPath || `Steam 游戏 (${item.steamAppId})`
                            : item.exePath}
                        </div>
                      </div>

                      {item.launchType === "local" &&
                        item.exeCandidates.length > 1 && (
                          <div
                            className="shrink-0"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <CustomSelect
                              value={item.exePath}
                              options={item.exeCandidates.map((p) => ({
                                value: p,
                                label: fileNameOnly(p),
                              }))}
                              onChange={(val) =>
                                updateScanItem(item.key, { exePath: val })
                              }
                              className="w-40"
                              buttonClassName="py-1 px-2.5 text-[11px]"
                            />
                          </div>
                        )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 第一步底栏 */}
            <div className="border-t border-line/80 bg-canvas px-6 py-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-secondary">
                <div className="flex flex-wrap items-center gap-4">
                  <div className="flex items-center gap-1.5">
                    <span>匹配数据源</span>
                    <div className="inline-flex rounded-lg border border-line bg-surface p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setPreferredSource("vndb")}
                        className={`rounded-md px-2 py-0.5 transition cursor-pointer ${
                          preferredSource === "vndb"
                            ? "bg-accent/20 text-selected"
                            : "text-secondary hover:text-heading"
                        }`}
                      >
                        VNDB 优先
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreferredSource("bangumi")}
                        className={`rounded-md px-2 py-0.5 transition cursor-pointer ${
                          preferredSource === "bangumi"
                            ? "bg-accent/20 text-selected"
                            : "text-secondary hover:text-heading"
                        }`}
                      >
                        Bangumi 优先
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span>标题语言</span>
                    <div className="inline-flex rounded-lg border border-line bg-surface p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => handleSwitchTitleLanguage("zh")}
                        className={`rounded-md px-2 py-0.5 transition cursor-pointer ${
                          titleLanguage === "zh"
                            ? "bg-accent/20 text-selected"
                            : "text-secondary hover:text-heading"
                        }`}
                      >
                        中文优先
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSwitchTitleLanguage("ja")}
                        className={`rounded-md px-2 py-0.5 transition cursor-pointer ${
                          titleLanguage === "ja"
                            ? "bg-accent/20 text-selected"
                            : "text-secondary hover:text-heading"
                        }`}
                      >
                        日文优先
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span>初始状态</span>
                    <CustomSelect<GameStatus>
                      value={defaultStatus}
                      openUp
                      options={(Object.keys(STATUS_META) as GameStatus[]).map(
                        (st) => ({
                          value: st,
                          label: STATUS_META[st].label,
                          dotClass: STATUS_META[st].dotClass,
                        })
                      )}
                      onChange={setDefaultStatus}
                      className="w-28"
                      buttonClassName="py-1 px-2.5 text-xs"
                    />
                  </div>

                  {tab === "local" && (
                    <label className="inline-flex items-center gap-1.5 text-body cursor-pointer">
                      <input
                        type="checkbox"
                        checked={useLe}
                        onChange={(e) => setUseLe(e.target.checked)}
                        className="h-3.5 w-3.5 rounded accent-companion"
                      />
                      默认开 LE
                    </label>
                  )}

                  <label className="inline-flex items-center gap-1.5 text-body cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useMagpie}
                      onChange={(e) => setUseMagpie(e.target.checked)}
                      className="h-3.5 w-3.5 rounded accent-accent"
                    />
                    默认开 Magpie
                  </label>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={importing || scanSelectedItems.length === 0}
                    onClick={handleDirectImportWithoutMatch}
                    className="rounded-control border border-line px-3.5 py-2 text-xs text-body hover:bg-surface transition disabled:opacity-40 cursor-pointer"
                  >
                    跳过匹配直接导入
                  </button>
                  <button
                    type="button"
                    disabled={importing || scanSelectedItems.length === 0}
                    onClick={handleGoReviewStep}
                    className="inline-flex items-center gap-1.5 rounded-control bg-action px-4 py-2 text-xs font-medium text-white hover:brightness-105 active:scale-[0.98] transition disabled:opacity-40 cursor-pointer"
                  >
                    <Images className="h-3.5 w-3.5" />
                    下一步：匹配名字与封面 ({scanSelectedItems.length})
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
          </>
        ) : (
          /* ==================== 第二步：挑名字封面 + 实时查重 ==================== */
          <>
            {/* 匹配进度与查重汇总条 */}
            <div className="border-b border-line/80 bg-surface/40 px-6 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs">
                {isMatchingAny ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-link" />
                    <span className="text-heading">
                      正在匹配作品资料与封面（{matchProgress.done} /{" "}
                      {matchProgress.total}）...
                    </span>
                    <button
                      type="button"
                      onClick={handleStopMatching}
                      className="rounded-lg border border-edge bg-line/80 px-2.5 py-0.5 text-[11px] text-heading hover:bg-edge transition cursor-pointer"
                    >
                      停止匹配
                    </button>
                  </>
                ) : (
                  <>
                    <Images className="h-3.5 w-3.5 text-link" />
                    <span className="text-heading">
                      匹配完成，请核对名称与封面（待导入{" "}
                      <span className="font-semibold text-highlight">
                        {reviewSelectedCount}
                      </span>{" "}
                      部）
                    </span>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <div className="flex items-center gap-1.5 text-xs text-secondary">
                  <span>标题</span>
                  <div className="inline-flex rounded-lg border border-line bg-surface p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => handleSwitchTitleLanguage("zh")}
                      className={`rounded-md px-2 py-0.5 transition cursor-pointer ${
                        titleLanguage === "zh"
                          ? "bg-accent/20 text-selected"
                          : "text-secondary hover:text-heading"
                      }`}
                    >
                      中文优先
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSwitchTitleLanguage("ja")}
                      className={`rounded-md px-2 py-0.5 transition cursor-pointer ${
                        titleLanguage === "ja"
                          ? "bg-accent/20 text-selected"
                          : "text-secondary hover:text-heading"
                      }`}
                    >
                      日文优先
                    </button>
                  </div>
                </div>

                {duplicateCount > 0 && (
                  <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/35 bg-amber-500/15 px-3 py-1 text-[11px] text-warning">
                    <AlertTriangle className="h-3.5 w-3.5 text-warning" />
                    检测到 {duplicateCount} 部与库中已有作品重复（已自动取消勾选，如需保留可手动勾回）
                  </div>
                )}
              </div>
            </div>

            {/* 第二步预览挑选列表 */}
            <div className="flex-1 overflow-y-auto p-5 space-y-2.5">
              {reviewWithDup.map(({ item, duplicate }) => (
                <div
                  key={item.key}
                  className={`rounded-2xl border transition ${
                    duplicate && !item.selected
                      ? "border-amber-500/30 bg-amber-500/5"
                      : item.selected
                        ? "border-accent/35 bg-surface/80"
                        : "border-line/70 bg-surface/30 opacity-65"
                  }`}
                >
                  <div className="flex items-center gap-3.5 p-3">
                    {/* 勾选框 */}
                    <button
                      type="button"
                      onClick={() =>
                        updateReviewItem(item.key, {
                          selected: !item.selected,
                          userTouchedSelect: true,
                        })
                      }
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition cursor-pointer ${
                        item.selected
                          ? "border-link bg-action text-white"
                          : "border-edge bg-canvas"
                      }`}
                    >
                      {item.selected && (
                        <Check className="h-3.5 w-3.5 stroke-[3]" />
                      )}
                    </button>

                    {/* 封面预览 */}
                    <div className="relative h-20 w-14 shrink-0 overflow-hidden rounded-xl border border-line bg-canvas">
                      {item.matching ? (
                        <div className="flex h-full w-full items-center justify-center">
                          <Loader2 className="h-4 w-4 animate-spin text-link" />
                        </div>
                      ) : item.coverUrl ? (
                        <img
                          src={item.coverUrl}
                          alt={item.title}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center text-muted">
                          <Gamepad2 className="h-5 w-5" />
                        </div>
                      )}
                    </div>

                    {/* 名称与匹配详情 */}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          value={item.title}
                          onChange={(e) =>
                            updateReviewItem(item.key, { title: e.target.value })
                          }
                          className="min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-1.5 py-0.5 text-sm font-semibold text-ink outline-none hover:border-line focus:border-accent/60 focus:bg-canvas"
                        />
                        {item.matchedSource !== "none" && (
                          <span className="shrink-0 rounded-full border border-accent/30 bg-accent/15 px-2 py-0.5 text-[10px] font-medium text-selected uppercase">
                            {item.matchedSource}
                          </span>
                        )}
                        {duplicate && (
                          <span
                            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-warning"
                            title={`匹配到库中已有作品：${duplicate.game.title}`}
                          >
                            <AlertTriangle className="h-3 w-3 text-warning" />
                            库中已有：{duplicate.game.title}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 px-1.5 text-[11px] text-secondary">
                        {item.developer && <span>{item.developer}</span>}
                        {item.releaseDate && <span>· {item.releaseDate}</span>}
                        <span className="truncate text-muted">
                          原目录：{item.sourceCandidate.folderName}
                        </span>
                      </div>
                    </div>

                    {/* 展开挑选/重搜按钮 */}
                    <button
                      type="button"
                      onClick={() =>
                        updateReviewItem(item.key, { expanded: !item.expanded })
                      }
                      className="inline-flex shrink-0 items-center gap-1 rounded-control border border-line bg-canvas px-3 py-1.5 text-xs text-body hover:border-accent/40 hover:text-selected transition cursor-pointer"
                    >
                      换一条 / 重搜
                      <ChevronDown
                        className={`h-3.5 w-3.5 transition-transform duration-200 ${
                          item.expanded ? "rotate-180 text-link" : ""
                        }`}
                      />
                    </button>
                  </div>

                  {/* 展开区：重新搜索 + 候选封面与名称挑选 */}
                  <AnimatePresence>
                    {item.expanded && (
                      <motion.div
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.18, ease: EASE_OUT }}
                        className="overflow-hidden border-t border-line/80"
                      >
                        <div className="bg-canvas/70 p-3.5 space-y-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              value={item.searchQuery}
                              onChange={(e) =>
                                updateReviewItem(item.key, {
                                  searchQuery: e.target.value,
                                })
                              }
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  handleReSearchSingle(
                                    item.key,
                                    item.searchSource,
                                    item.searchQuery
                                  );
                                }
                              }}
                              placeholder="修改关键词重新搜索..."
                              className="min-w-44 flex-1 rounded-control border border-line bg-surface px-3 py-1.5 text-xs text-ink outline-none focus:border-accent/60"
                            />
                            <button
                              type="button"
                              disabled={item.matching}
                              onClick={() =>
                                handleReSearchSingle(
                                  item.key,
                                  "vndb",
                                  item.searchQuery
                                )
                              }
                              className="rounded-control border border-companion/30 bg-companion/15 px-3 py-1.5 text-xs text-companion-ink hover:bg-companion/25 transition cursor-pointer"
                            >
                              搜 VNDB
                            </button>
                            <button
                              type="button"
                              disabled={item.matching}
                              onClick={() =>
                                handleReSearchSingle(
                                  item.key,
                                  "bangumi",
                                  item.searchQuery
                                )
                              }
                              className="rounded-control border border-accent/30 bg-accent/15 px-3 py-1.5 text-xs text-selected hover:bg-accent/25 transition cursor-pointer"
                            >
                              搜 Bangumi
                            </button>
                            <button
                              type="button"
                              onClick={() => resetToFolderTitle(item)}
                              className="inline-flex items-center gap-1 rounded-control border border-line bg-surface px-2.5 py-1.5 text-xs text-secondary hover:text-heading transition cursor-pointer"
                              title="放弃在线匹配，恢复原文件夹名"
                            >
                              <RotateCcw className="h-3 w-3" />
                              用原名
                            </button>
                          </div>

                          {item.candidates.length === 0 ? (
                            <p className="py-3 text-center text-xs text-muted">
                              暂无候选结果，可尝试输入日文原名或简短关键词重新搜索
                            </p>
                          ) : (
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 max-h-52 overflow-y-auto pr-1">
                              {item.candidates.slice(0, 8).map((cand) => {
                                const isCurrent =
                                  (cand.source === "vndb" &&
                                    item.vndbId === cand.sourceId) ||
                                  (cand.source === "bangumi" &&
                                    item.bangumiId === cand.sourceId);
                                return (
                                  <button
                                    key={`${cand.source}-${cand.sourceId}`}
                                    type="button"
                                    onClick={() =>
                                      updateReviewItem(item.key, {
                                        ...applyScraperChoice(item, cand),
                                        expanded: false,
                                      })
                                    }
                                    className={`flex items-center gap-2.5 rounded-xl border p-2 text-left transition cursor-pointer ${
                                      isCurrent
                                        ? "border-link bg-accent/15"
                                        : "border-line bg-surface/70 hover:border-accent/40"
                                    }`}
                                  >
                                    <div className="h-14 w-10 shrink-0 overflow-hidden rounded-lg bg-canvas">
                                      {cand.coverUrl ? (
                                        <img
                                          src={cand.coverUrl}
                                          alt=""
                                          className="h-full w-full object-cover"
                                        />
                                      ) : (
                                        <div className="flex h-full w-full items-center justify-center text-muted">
                                          <Gamepad2 className="h-4 w-4" />
                                        </div>
                                      )}
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <div className="truncate text-xs font-medium text-ink">
                                        {cand.title}
                                      </div>
                                      {cand.originalTitle &&
                                        cand.originalTitle !== cand.title && (
                                          <div className="truncate text-[10px] text-muted">
                                            {cand.originalTitle}
                                          </div>
                                        )}
                                      <div className="truncate text-[10px] text-secondary mt-0.5">
                                        {cand.developer || "未知社团"}
                                        {cand.releaseDate
                                          ? ` · ${cand.releaseDate}`
                                          : ""}
                                      </div>
                                    </div>
                                    {isCurrent && (
                                      <Check className="h-4 w-4 shrink-0 text-link" />
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              ))}
            </div>

            {/* 第二步底栏 */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/80 bg-canvas px-6 py-4">
              <button
                type="button"
                disabled={importing}
                onClick={() => {
                  matchRunIdRef.current += 1;
                  setStep("scan");
                }}
                className="inline-flex items-center gap-1.5 rounded-control border border-line px-4 py-2 text-xs text-body hover:bg-surface transition cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                上一步
              </button>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={importing}
                  onClick={onClose}
                  className="rounded-control border border-line px-4 py-2 text-xs text-body hover:bg-surface transition cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={importing || reviewSelectedCount === 0}
                  onClick={handleConfirmReviewImport}
                  className="inline-flex items-center gap-1.5 rounded-control bg-action px-5 py-2 text-xs font-medium text-white hover:brightness-105 active:scale-[0.98] transition disabled:opacity-40 cursor-pointer"
                >
                  {importing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {importing
                    ? "正在导入..."
                    : `确认导入游戏库 (${reviewSelectedCount} 部)`}
                </button>
              </div>
            </div>
          </>
        )}
      </motion.div>
    </motion.div>
  );
}
