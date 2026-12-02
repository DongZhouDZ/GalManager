import { useEffect, useState } from "react";
import { motion } from "motion/react";
import {
  Download,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import {
  api,
  guessTitleFromExePath,
  pickExeFile,
  pickFolder,
  pickImageFile,
  resolveImageSrc,
} from "../api";
import {
  STATUS_META,
  type Game,
  type GameInput,
  type GameStatus,
  type ScannedGameCandidate,
  type ScraperResult,
  type TitleLanguage,
} from "../types";
import { EASE_OUT, SPRING_GENTLE } from "../motion";
import { CustomSelect } from "./CustomSelect";

interface GameModalProps {
  initialGame?: Game | null;
  defaultSource?: "vndb" | "bangumi";
  defaultTitleLanguage?: TitleLanguage;
  onClose: () => void;
  onSaved: (game: Game) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function GameModal({
  initialGame,
  defaultSource = "vndb",
  defaultTitleLanguage = "zh",
  onClose,
  onSaved,
  onNotify,
}: GameModalProps) {
  const [title, setTitle] = useState(initialGame?.title ?? "");
  const [originalTitle, setOriginalTitle] = useState(
    initialGame?.originalTitle ?? ""
  );
  const [developer, setDeveloper] = useState(initialGame?.developer ?? "");
  const [releaseDate, setReleaseDate] = useState(
    initialGame?.releaseDate ?? ""
  );
  const [description, setDescription] = useState(
    initialGame?.description ?? ""
  );
  const [coverPath, setCoverPath] = useState(initialGame?.coverPath ?? "");
  const [exePath, setExePath] = useState(initialGame?.exePath ?? "");
  const [saveDir, setSaveDir] = useState(initialGame?.saveDir ?? "");
  const [status, setStatus] = useState<GameStatus>(
    initialGame?.status ?? "none"
  );
  const rating = initialGame?.rating ?? 0;
  const [tagsText, setTagsText] = useState(
    initialGame?.tags.join(", ") ?? ""
  );
  const [useLocaleEmulator, setUseLocaleEmulator] = useState(
    initialGame?.useLocaleEmulator ?? false
  );
  const [leProfile, setLeProfile] = useState(initialGame?.leProfile ?? "");
  const [useMagpie, setUseMagpie] = useState(initialGame?.useMagpie ?? false);
  const [launchType, setLaunchType] = useState<"local" | "steam">(
    initialGame?.launchType ?? "local"
  );
  const [steamAppId, setSteamAppId] = useState(initialGame?.steamAppId ?? "");
  const [vndbId, setVndbId] = useState(initialGame?.vndbId ?? "");
  const [bangumiId, setBangumiId] = useState(initialGame?.bangumiId ?? "");
  const [nsfw, setNsfw] = useState(initialGame?.nsfw ?? false);
  const notes = initialGame?.notes ?? "";

  // 刮削器状态（默认遵循全局优先数据源与标题语言）
  const [scraperSource, setScraperSource] = useState<"vndb" | "bangumi">(
    defaultSource
  );
  const [titleLanguage, setTitleLanguage] = useState<TitleLanguage>(
    defaultTitleLanguage
  );
  const [scraperQuery, setScraperQuery] = useState(initialGame?.title ?? "");
  const [scraping, setScraping] = useState(false);
  const [applyingCover, setApplyingCover] = useState(false);
  const [results, setResults] = useState<ScraperResult[]>([]);
  const [saving, setSaving] = useState(false);

  // 本机 Steam 游戏快捷挑选
  const [steamPickerOpen, setSteamPickerOpen] = useState(false);
  const [steamGames, setSteamGames] = useState<ScannedGameCandidate[]>([]);
  const [loadingSteam, setLoadingSteam] = useState(false);
  const [steamFilter, setSteamFilter] = useState("");

  async function handleOpenSteamPicker() {
    if (steamPickerOpen) {
      setSteamPickerOpen(false);
      return;
    }
    setSteamPickerOpen(true);
    if (steamGames.length > 0) return;
    setLoadingSteam(true);
    try {
      const list = await api.scanSteamGames();
      setSteamGames(list);
      if (list.length === 0) {
        onNotify("未检测到本机已安装的 Steam 游戏", true);
      }
    } catch (err) {
      onNotify(`扫描 Steam 游戏失败: ${String(err)}`, true);
    } finally {
      setLoadingSteam(false);
    }
  }

  function handlePickSteamGame(item: ScannedGameCandidate) {
    setSteamAppId(item.steamAppId);
    if (!title.trim()) {
      setTitle(item.title);
    }
    if (!scraperQuery.trim()) {
      setScraperQuery(item.title);
    }
    if (!exePath.trim() && item.exePath) {
      setExePath(item.exePath);
    }
    setSteamPickerOpen(false);
  }

  async function handlePickExe() {
    const picked = await pickExeFile();
    if (picked) {
      setExePath(picked);
      if (!title.trim()) {
        const guessed = guessTitleFromExePath(picked);
        setTitle(guessed);
        setScraperQuery(guessed);
      }
    }
  }

  async function handlePickCover() {
    const picked = await pickImageFile("选择游戏封面");
    if (picked) setCoverPath(picked);
  }

  async function handlePickSaveDir() {
    const picked = await pickFolder("选择存档目录");
    if (picked) setSaveDir(picked);
  }

  async function handleSearchMetadata() {
    const q = (scraperQuery || title).trim();
    if (!q) {
      onNotify("请输入要搜索的游戏名", true);
      return;
    }
    setScraping(true);
    setResults([]);
    try {
      const list = await api.scrapeMetadata(scraperSource, q, titleLanguage);
      setResults(list);
      if (list.length === 0) {
        onNotify("未找到匹配条目，可尝试切换数据源或使用原名搜索", true);
      }
    } catch (err) {
      onNotify(`刮削请求失败: ${String(err)}`, true);
    } finally {
      setScraping(false);
    }
  }

  function pickTitlesForLang(
    item: ScraperResult,
    lang: TitleLanguage
  ): { primary: string; secondary: string } {
    const zh = (item.titleZh || "").trim();
    const ja = (item.titleJa || "").trim();
    if (lang === "ja") {
      const primary = ja || item.title || zh;
      const secondary = zh && zh !== primary ? zh : item.originalTitle && item.originalTitle !== primary ? item.originalTitle : "";
      return { primary, secondary };
    }
    const primary = zh || ja || item.title;
    const secondary = ja && ja !== primary ? ja : item.originalTitle && item.originalTitle !== primary ? item.originalTitle : "";
    return { primary, secondary };
  }

  async function handleApplyResult(item: ScraperResult) {
    const { primary, secondary } = pickTitlesForLang(item, titleLanguage);
    setTitle(primary || title);
    if (secondary) setOriginalTitle(secondary);
    if (item.developer) setDeveloper(item.developer);
    if (item.releaseDate) setReleaseDate(item.releaseDate);
    if (item.description) setDescription(item.description);
    if (item.tags.length > 0) setTagsText(item.tags.join(", "));
    if (item.source === "vndb") setVndbId(item.sourceId);
    if (item.source === "bangumi") setBangumiId(item.sourceId);
    setNsfw(item.nsfw);

    if (item.coverUrl) {
      setApplyingCover(true);
      try {
        const localPath = await api.downloadCoverImage(item.coverUrl);
        setCoverPath(localPath);
        onNotify("已应用元数据并缓存高清封面到本地");
      } catch {
        setCoverPath(item.coverUrl);
        onNotify("已应用元数据（封面暂用在线链接）");
      } finally {
        setApplyingCover(false);
      }
    } else {
      onNotify("已应用元数据");
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      onNotify("请填写游戏名称", true);
      return;
    }
    const trimmedSteamId = steamAppId.trim();
    if (launchType === "steam" && (!trimmedSteamId || !/^\d+$/.test(trimmedSteamId))) {
      onNotify("Steam 启动模式请填写纯数字 App ID（例如 1234560）", true);
      return;
    }
    setSaving(true);
    try {
      const tags = tagsText
        .split(/[,，]/)
        .map((s) => s.trim())
        .filter(Boolean);

      const input: GameInput = {
        id: initialGame?.id,
        title: title.trim(),
        originalTitle: originalTitle.trim(),
        developer: developer.trim(),
        releaseDate: releaseDate.trim(),
        description: description.trim(),
        coverPath: coverPath.trim(),
        backgroundPath: "",
        exePath: exePath.trim(),
        saveDir: saveDir.trim(),
        status,
        rating,
        tags,
        useLocaleEmulator,
        leProfile: leProfile.trim(),
        useMagpie,
        launchType,
        steamAppId: steamAppId.trim(),
        vndbId: vndbId.trim(),
        bangumiId: bangumiId.trim(),
        nsfw,
        notes,
      };

      const saved = await api.saveGame(input);
      onSaved(saved);
    } catch (err) {
      onNotify(`保存失败: ${String(err)}`, true);
    } finally {
      setSaving(false);
    }
  }

  const previewCover = resolveImageSrc(coverPath);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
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
      transition={{ duration: 0.16, ease: EASE_OUT }}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97, y: 8 }}
        transition={SPRING_GENTLE}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-zinc-800 bg-zinc-950 shadow-2xl"
      >
        {/* 顶栏 */}
        <div className="flex items-center justify-between border-b border-zinc-800/80 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-5 w-5 text-fuchsia-400" />
            <h2 className="text-base font-semibold text-zinc-100">
              {initialGame ? "编辑游戏 & 刮削元数据" : "添加新游戏"}
            </h2>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200 transition cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* 双栏内容：左侧表单，右侧在线刮削 */}
        <div className="grid flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-12">
          {/* 左侧表单 */}
          <form
            id="game-form"
            onSubmit={handleSubmit}
            className="space-y-4 border-b border-zinc-800/80 p-6 lg:col-span-7 lg:border-r lg:border-b-0"
          >
            {/* 可执行文件 */}
            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                游戏可执行文件 (.exe)
              </label>
              <div className="flex gap-2">
                <input
                  value={exePath}
                  onChange={(e) => setExePath(e.target.value)}
                  placeholder="例如 D:\Galgame\千恋万花\SenrenBanka.exe"
                  className="flex-1 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:border-fuchsia-500"
                />
                <button
                  type="button"
                  onClick={handlePickExe}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-800 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-700 transition cursor-pointer"
                >
                  <FolderOpen className="h-4 w-4 text-fuchsia-400" />
                  浏览
                </button>
              </div>
            </div>

            {/* 标题与原名 */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                  游戏名称 *
                </label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="中文名或常用名"
                  required
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:border-fuchsia-500"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                  原名 / 日文名
                </label>
                <input
                  value={originalTitle}
                  onChange={(e) => setOriginalTitle(e.target.value)}
                  placeholder="例如 千恋＊万花"
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:border-fuchsia-500"
                />
              </div>
            </div>

            {/* 开发商、发售日、状态 */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                  开发商 / 社团
                </label>
                <input
                  value={developer}
                  onChange={(e) => setDeveloper(e.target.value)}
                  placeholder="例如 Yuzusoft"
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:border-fuchsia-500"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                  发售日期
                </label>
                <input
                  value={releaseDate}
                  onChange={(e) => setReleaseDate(e.target.value)}
                  placeholder="YYYY-MM-DD"
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:border-fuchsia-500"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                  游玩状态
                </label>
                <CustomSelect
                  value={status}
                  options={(Object.keys(STATUS_META) as GameStatus[]).map((st) => ({
                    value: st,
                    label: STATUS_META[st].label,
                    dotClass: STATUS_META[st].dotClass,
                  }))}
                  onChange={(val) => setStatus(val)}
                  className="w-full"
                  buttonClassName="py-2 text-sm"
                />
              </div>
            </div>

            {/* 封面与存档目录 */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                  封面图片（本地路径或 URL）
                </label>
                <div className="flex gap-2">
                  <input
                    value={coverPath}
                    onChange={(e) => setCoverPath(e.target.value)}
                    placeholder="刮削自动填入或本地选择"
                    className="flex-1 min-w-0 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 placeholder-zinc-600 outline-none focus:border-fuchsia-500"
                  />
                  <button
                    type="button"
                    onClick={handlePickCover}
                    className="rounded-xl border border-zinc-700 bg-zinc-800 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-700 transition cursor-pointer"
                    title="选择本地封面"
                  >
                    <ImageIcon className="h-4 w-4 text-fuchsia-400" />
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                  存档目录（可选）
                </label>
                <div className="flex gap-2">
                  <input
                    value={saveDir}
                    onChange={(e) => setSaveDir(e.target.value)}
                    placeholder="方便详情页一键打开"
                    className="flex-1 min-w-0 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 placeholder-zinc-600 outline-none focus:border-fuchsia-500"
                  />
                  <button
                    type="button"
                    onClick={handlePickSaveDir}
                    className="rounded-xl border border-zinc-700 bg-zinc-800 px-3 py-2 text-xs text-zinc-200 hover:bg-zinc-700 transition cursor-pointer"
                    title="选择存档目录"
                  >
                    <FolderOpen className="h-4 w-4 text-indigo-400" />
                  </button>
                </div>
              </div>
            </div>

            {/* 标签 */}
            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                标签（逗号分隔）
              </label>
              <input
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="例如 废萌, 纯爱, 校园, 柚子社"
                className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:border-fuchsia-500"
              />
            </div>

            {/* 简介 */}
            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                作品简介
              </label>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
                placeholder="可留空或通过右侧刮削器自动填充..."
                className="w-full resize-none rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:border-fuchsia-500"
              />
            </div>

            {/* 选项开关 */}
            <div className="flex flex-wrap items-center gap-5 pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={useLocaleEmulator}
                  onChange={(e) => setUseLocaleEmulator(e.target.checked)}
                  className="h-4 w-4 rounded accent-fuchsia-500"
                />
                使用 LE 日区转区
              </label>

              <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={useMagpie}
                  onChange={(e) => setUseMagpie(e.target.checked)}
                  className="h-4 w-4 rounded accent-fuchsia-500"
                />
                联动 Magpie 超分
              </label>

              <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={nsfw}
                  onChange={(e) => setNsfw(e.target.checked)}
                  className="h-4 w-4 rounded accent-fuchsia-500"
                />
                NSFW 隐私模糊
              </label>

              <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={launchType === "steam"}
                  onChange={(e) =>
                    setLaunchType(e.target.checked ? "steam" : "local")
                  }
                  className="h-4 w-4 rounded accent-sky-500"
                />
                Steam 启动
              </label>
            </div>

            {launchType === "steam" && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-medium text-zinc-400">
                    Steam 游戏（免手动查 ID）
                  </label>
                  <button
                    type="button"
                    onClick={handleOpenSteamPicker}
                    className="inline-flex items-center gap-1 rounded-lg border border-sky-500/30 bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-200 hover:bg-sky-500/25 transition cursor-pointer"
                  >
                    {loadingSteam ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Search className="h-3 w-3" />
                    )}
                    {steamPickerOpen ? "收起列表" : "从本机 Steam 挑选"}
                  </button>
                </div>

                <input
                  value={steamAppId}
                  onChange={(e) => setSteamAppId(e.target.value)}
                  placeholder="点右上角直接选本机 Steam 游戏，或手动输入 App ID"
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 placeholder-zinc-600 outline-none focus:border-sky-500"
                />

                {steamPickerOpen && (
                  <div className="rounded-2xl border border-zinc-800 bg-zinc-900/90 p-2.5 space-y-2">
                    <input
                      value={steamFilter}
                      onChange={(e) => setSteamFilter(e.target.value)}
                      placeholder="搜索本机已安装的 Steam 游戏..."
                      className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-600 outline-none focus:border-sky-500"
                    />
                    <div className="max-h-40 overflow-y-auto space-y-1">
                      {loadingSteam ? (
                        <div className="py-4 text-center text-xs text-zinc-500">
                          正在读取本机 Steam 库...
                        </div>
                      ) : steamGames.filter((g) => {
                          const q = steamFilter.trim().toLowerCase();
                          return (
                            !q ||
                            g.title.toLowerCase().includes(q) ||
                            g.steamAppId.includes(q)
                          );
                        }).length === 0 ? (
                        <div className="py-4 text-center text-xs text-zinc-500">
                          未找到匹配的 Steam 游戏
                        </div>
                      ) : (
                        steamGames
                          .filter((g) => {
                            const q = steamFilter.trim().toLowerCase();
                            return (
                              !q ||
                              g.title.toLowerCase().includes(q) ||
                              g.steamAppId.includes(q)
                            );
                          })
                          .map((item) => (
                            <button
                              key={item.steamAppId}
                              type="button"
                              onClick={() => handlePickSteamGame(item)}
                              className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-zinc-200 hover:bg-sky-500/15 hover:text-sky-100 transition cursor-pointer"
                            >
                              <span className="truncate font-medium">
                                {item.title}
                              </span>
                              <span className="shrink-0 text-[10px] text-zinc-500">
                                ID: {item.steamAppId}
                              </span>
                            </button>
                          ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {useLocaleEmulator && (
              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-400">
                  LE 配置文件 GUID / 名称（可选，留空默认使用 -run）
                </label>
                <input
                  value={leProfile}
                  onChange={(e) => setLeProfile(e.target.value)}
                  placeholder="通常留空即可"
                  className="w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-100 placeholder-zinc-600 outline-none focus:border-fuchsia-500"
                />
              </div>
            )}
          </form>

          {/* 右侧在线刮削器 */}
          <div className="flex flex-col bg-zinc-900/40 p-6 lg:col-span-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-zinc-200">
                在线元数据刮削
              </h3>
              <div className="flex items-center gap-1.5">
                <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-950 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setScraperSource("vndb")}
                    className={`rounded-lg px-2 py-1 transition cursor-pointer ${
                      scraperSource === "vndb"
                        ? "bg-indigo-500/20 text-indigo-300 font-medium"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    VNDB
                  </button>
                  <button
                    type="button"
                    onClick={() => setScraperSource("bangumi")}
                    className={`rounded-lg px-2 py-1 transition cursor-pointer ${
                      scraperSource === "bangumi"
                        ? "bg-fuchsia-500/20 text-fuchsia-300 font-medium"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    Bangumi
                  </button>
                </div>
                <div
                  className="inline-flex rounded-xl border border-zinc-800 bg-zinc-950 p-0.5 text-xs"
                  title="标题语言偏好（中文优先 / 日文优先）"
                >
                  <button
                    type="button"
                    onClick={() => setTitleLanguage("zh")}
                    className={`rounded-lg px-2 py-1 transition cursor-pointer ${
                      titleLanguage === "zh"
                        ? "bg-fuchsia-500/20 text-fuchsia-200 font-medium"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    中
                  </button>
                  <button
                    type="button"
                    onClick={() => setTitleLanguage("ja")}
                    className={`rounded-lg px-2 py-1 transition cursor-pointer ${
                      titleLanguage === "ja"
                        ? "bg-fuchsia-500/20 text-fuchsia-200 font-medium"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    日
                  </button>
                </div>
              </div>
            </div>

            <div className="flex gap-2 mb-4">
              <input
                value={scraperQuery}
                onChange={(e) => setScraperQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleSearchMetadata();
                  }
                }}
                placeholder="输入游戏名搜索..."
                className="flex-1 rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:border-fuchsia-500"
              />
              <button
                type="button"
                onClick={handleSearchMetadata}
                disabled={scraping}
                className="inline-flex items-center gap-1.5 rounded-xl bg-fuchsia-500/20 border border-fuchsia-500/30 px-3.5 py-2 text-xs font-medium text-fuchsia-200 hover:bg-fuchsia-500/30 transition disabled:opacity-50 cursor-pointer"
              >
                {scraping ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Search className="h-4 w-4" />
                )}
                搜索
              </button>
            </div>

            {/* 当前封面预览 */}
            {previewCover && (
              <div className="mb-4 flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950/70 p-2.5">
                <img
                  src={previewCover}
                  alt="封面预览"
                  className="h-16 w-12 rounded-lg object-cover bg-zinc-800"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-zinc-200">
                    当前已选封面
                  </div>
                  <div className="truncate text-[11px] text-zinc-500">
                    {coverPath}
                  </div>
                </div>
              </div>
            )}

            {/* 搜索结果列表 */}
            <div className="flex-1 space-y-2.5 overflow-y-auto max-h-80 pr-1">
              {applyingCover && (
                <div className="flex items-center gap-2 rounded-xl border border-fuchsia-500/30 bg-fuchsia-500/10 px-3 py-2 text-xs text-fuchsia-200">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  正在下载并缓存高清封面到本地...
                </div>
              )}

              {results.length === 0 && !scraping ? (
                <div className="rounded-2xl border border-dashed border-zinc-800 p-6 text-center text-xs text-zinc-500 leading-relaxed">
                  输入中文名或日文原名后点击搜索，即可一键拉取封面、开发商、发售日、简介与标签。
                </div>
              ) : (
                results.map((item) => (
                  <div
                    key={`${item.source}-${item.sourceId}`}
                    className="flex gap-3 rounded-xl border border-zinc-800/80 bg-zinc-950/70 p-2.5 transition hover:border-fuchsia-500/40"
                  >
                    <div className="h-20 w-14 shrink-0 overflow-hidden rounded-lg bg-zinc-800">
                      {item.coverUrl && (
                        <img
                          src={item.coverUrl}
                          alt={item.title}
                          className="h-full w-full object-cover"
                        />
                      )}
                    </div>
                    <div className="min-w-0 flex-1 flex flex-col justify-between">
                      <div>
                        <div className="line-clamp-1 text-xs font-semibold text-zinc-100">
                          {item.title}
                        </div>
                        {item.originalTitle && item.originalTitle !== item.title && (
                          <div className="line-clamp-1 text-[11px] text-zinc-500">
                            {item.originalTitle}
                          </div>
                        )}
                        <div className="mt-1 text-[11px] text-zinc-400">
                          {item.developer || "未知社团"}
                          {item.releaseDate ? ` · ${item.releaseDate}` : ""}
                        </div>
                      </div>
                      <div className="mt-2 flex items-center justify-between">
                        <span className="text-[11px] text-amber-400">
                          {item.rating > 0 ? `★ ${item.rating.toFixed(1)}` : ""}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleApplyResult(item)}
                          disabled={applyingCover}
                          className="inline-flex items-center gap-1 rounded-lg bg-fuchsia-500/20 px-2.5 py-1 text-[11px] font-medium text-fuchsia-200 hover:bg-fuchsia-500 hover:text-white transition cursor-pointer"
                        >
                          <Download className="h-3 w-3" />
                          应用元数据
                        </button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* 底部按钮 */}
        <div className="flex items-center justify-end gap-3 border-t border-zinc-800/80 px-6 py-4 bg-zinc-950">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-zinc-800 px-4 py-2 text-sm text-zinc-300 hover:bg-zinc-900 transition cursor-pointer"
          >
            取消
          </button>
          <button
            type="submit"
            form="game-form"
            disabled={saving}
            className="rounded-xl bg-gradient-to-r from-fuchsia-500 to-indigo-500 px-6 py-2 text-sm font-medium text-white shadow-lg shadow-fuchsia-500/20 hover:brightness-110 transition disabled:opacity-50 cursor-pointer"
          >
            {saving ? "保存中..." : "保存到游戏库"}
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}
