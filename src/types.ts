export type GameStatus = "none" | "unplayed" | "playing" | "completed" | "shelved";
export type LaunchType = "local" | "steam";
export type ResolvedThemeId = "slate" | "sakura" | "forest" | "midnight";
export type ThemeId = "system" | ResolvedThemeId;
export type StartupPage = "home" | "all";
export type CloseAction = "ask" | "tray" | "exit";
export type MetadataSource = "vndb" | "bangumi";
export type TitleLanguage = "zh" | "ja";

export const THEME_PRESETS: {
  id: ThemeId;
  name: string;
  desc: string;
  swatches: [string, string, string];
}[] = [
  {
    id: "system",
    name: "跟随系统",
    desc: "自动随系统浅色 / 深色模式切换配色",
    swatches: ["#faf6f8", "#13161f", "#818cf8"],
  },
  {
    id: "slate",
    name: "柔和暮蓝",
    desc: "低对比度护眼深灰蓝，久看不累眼",
    swatches: ["#13161f", "#1b202d", "#818cf8"],
  },
  {
    id: "sakura",
    name: "樱雪浅色",
    desc: "柔和暖白底 + 樱粉点缀，日间清透",
    swatches: ["#faf6f8", "#ffffff", "#ec4899"],
  },
  {
    id: "forest",
    name: "森影墨绿",
    desc: "深松绿暗调 + 翡翠青，沉稳护眼",
    swatches: ["#0e1613", "#15221d", "#10b981"],
  },
  {
    id: "midnight",
    name: "暗夜霓虹",
    desc: "经典纯黑高对比 + 霓虹紫光",
    swatches: ["#09090b", "#18181b", "#d946ef"],
  },
];

export interface Game {
  id: string;
  title: string;
  originalTitle: string;
  developer: string;
  releaseDate: string;
  description: string;
  coverPath: string;
  backgroundPath: string;
  exePath: string;
  saveDir: string;
  status: GameStatus;
  rating: number;
  tags: string[];
  playTimeSeconds: number;
  lastPlayedAt: string | null;
  useLocaleEmulator: boolean;
  leProfile: string;
  useMagpie: boolean;
  launchType: LaunchType;
  steamAppId: string;
  vndbId: string;
  bangumiId: string;
  nsfw: boolean;
  notes: string;
  createdAt: string;
}

export interface GameInput {
  id?: string;
  title: string;
  originalTitle: string;
  developer: string;
  releaseDate: string;
  description: string;
  coverPath: string;
  backgroundPath: string;
  exePath: string;
  saveDir: string;
  status: GameStatus;
  rating: number;
  tags: string[];
  useLocaleEmulator: boolean;
  leProfile: string;
  useMagpie: boolean;
  launchType: LaunchType;
  steamAppId: string;
  vndbId: string;
  bangumiId: string;
  nsfw: boolean;
  notes: string;
}

export interface PlaySession {
  id: number;
  gameId: string;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
}

export interface DailyPlayStat {
  date: string;
  durationSeconds: number;
}

export interface Collection {
  id: string;
  name: string;
  gameIds: string[];
  createdAt: string;
}

export type CaptureMode = "auto" | "window" | "screen";
export type CaptureFormat = "jpg" | "png";
export type SilentScreenshotMode = "inbox" | "instant";

export interface PendingScreenshot {
  id: string;
  gameId: string;
  imagePath: string;
  width: number;
  height: number;
  usedMagpie: boolean;
  createdAt: string;
}

export interface AppSettings {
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
  dataDir: string;
  hotkeyEnabled: boolean;
  screenshotHotkey: string;
  quickNoteHotkey: string;
  captureMode: CaptureMode;
  captureFormat: CaptureFormat;
  silentScreenshotMode?: SilentScreenshotMode;
  postSessionJournalPrompt: boolean;
}

export interface QuickNotePayload {
  imagePath: string;
  gameId: string;
  width: number;
  height: number;
  usedMagpie: boolean;
  theme: string;
}

export interface CaptureToastPayload {
  title: string;
  subtitle: string;
  theme: string;
}

export interface CoverSyncSummary {
  missing: number;
  updated: number;
  failed: number;
}

export interface CoverUpdatedPayload {
  gameId: string;
  coverPath: string;
  current: number;
  total: number;
}

export interface ScraperResult {
  source: "vndb" | "bangumi";
  sourceId: string;
  title: string;
  originalTitle: string;
  titleZh?: string;
  titleJa?: string;
  developer: string;
  releaseDate: string;
  description: string;
  coverUrl: string;
  rating: number;
  tags: string[];
  nsfw: boolean;
}

export interface RunningGameInfo {
  gameId: string;
  title: string;
  startedAt: string;
}

export interface SessionEndedPayload {
  gameId: string;
  durationSeconds: number;
  totalPlayTimeSeconds: number;
  saved?: boolean;
  error?: string;
}

export interface ScannedGameCandidate {
  title: string;
  folderName: string;
  folderPath: string;
  exePath: string;
  exeCandidates: string[];
  launchType: LaunchType;
  steamAppId: string;
  alreadyImported: boolean;
}

export interface BatchImportItem {
  title: string;
  originalTitle?: string;
  developer?: string;
  releaseDate?: string;
  description?: string;
  coverUrl?: string;
  tags?: string[];
  vndbId?: string;
  bangumiId?: string;
  nsfw?: boolean;
  exePath: string;
  launchType: LaunchType;
  steamAppId: string;
  status: GameStatus;
  useLocaleEmulator: boolean;
  useMagpie: boolean;
  allowDuplicate?: boolean;
}

export interface BatchImportSummary {
  imported: Game[];
  skipped: number;
}

export interface MetadataUpdatedPayload {
  game: Game;
  current: number;
  total: number;
}

export interface EnrichMetadataSummary {
  total: number;
  matched: number;
  failed: number;
}

export interface TitleSyncSummary {
  total: number;
  updated: number;
  skipped: number;
  failed: number;
}

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseName: string;
  releaseNotes: string;
  releaseUrl: string;
  publishedAt: string;
  installMode: "installer" | "portable";
  downloadUrl: string | null;
  assetName: string | null;
  assetSize: number | null;
  isPrerelease?: boolean;
}

export interface UpdateDownloadProgress {
  downloaded: number;
  total: number | null;
  percent: number;
  stage: "downloading" | "applying";
}

export interface BackupSaveEntry {
  gameId: string;
  title: string;
  originalSaveDir: string;
  portableSaveDir: string | null;
  resolvedTargetDir?: string;
  fileCount: number;
  totalBytes: number;
}

export interface FailedSaveItem {
  gameId: string;
  title: string;
  reason: string;
}

export interface BackupManifest {
  formatVersion: number;
  appVersion: string;
  createdAt: string;
  gameCount: number;
  coverCount: number;
  hasDatabase: boolean;
  saves: BackupSaveEntry[];
  journalEntryCount?: number;
  journalImageCount?: number;
}

export interface ExportBackupSummary {
  outputPath: string;
  gameCount: number;
  coverCount: number;
  savesExported: number;
  savesSkipped: number;
  totalBytes: number;
  journalImageCount?: number;
}

export interface ImportBackupSummary {
  dbRestored: boolean;
  coversRestored: number;
  savesRestored: number;
  savesFallback: number;
  fallbackDir: string | null;
  clearedPaths: number;
  journalImagesRestored?: number;
  failedSaves?: FailedSaveItem[];
}

export type NavSection =
  | "home"
  | "all"
  | "playing"
  | "completed"
  | "unplayed"
  | "shelved"
  | "journal"
  | "stats"
  | "settings";

export type JournalEntryType = "note" | "milestone" | "review";
export type JournalViewMode = "gallery" | "tracks";
export type JournalWaveGroupBy = "month" | "game";

export interface JournalImage {
  id: string;
  entryId: string;
  imagePath: string;
  thumbPath?: string;
  caption: string;
  spoiler: boolean;
  sortOrder: number;
  createdAt: string;
}

export interface JournalImageInput {
  id?: string;
  imagePath: string;
  caption: string;
  spoiler: boolean;
}

export interface JournalEntry {
  id: string;
  gameId: string;
  entryType: JournalEntryType;
  route: string;
  title: string;
  content: string;
  tags: string[];
  spoiler: boolean;
  sessionDurationSeconds: number;
  createdAt: string;
  updatedAt: string;
  images: JournalImage[];
}

export interface JournalEntryInput {
  id?: string;
  gameId: string;
  entryType: JournalEntryType;
  route?: string;
  title: string;
  content: string;
  tags: string[];
  spoiler: boolean;
  sessionDurationSeconds?: number;
  createdAt?: string;
  images: JournalImageInput[];
}

export const JOURNAL_TYPE_META: Record<
  JournalEntryType,
  { label: string; badgeClass: string; dotClass: string }
> = {
  note: {
    label: "图文日记",
    badgeClass: "bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/30",
    dotClass: "bg-fuchsia-400",
  },
  review: {
    label: "长篇感想",
    badgeClass: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30",
    dotClass: "bg-indigo-400",
  },
  milestone: {
    label: "里程碑",
    badgeClass: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    dotClass: "bg-emerald-400",
  },
};

export const JOURNAL_PRESET_TAGS = [
  "名台词",
  "泪目",
  "神回",
  "日常",
  "吐槽",
  "CG收藏",
  "共通线",
  "个人线",
  "TE",
];

export type SortOption =
  | "custom"
  | "recent"
  | "playtime"
  | "rating"
  | "releaseDate"
  | "added"
  | "title";
export type ViewMode = "grid" | "list";
export type StatsPeriodMode = "day" | "week" | "month" | "year" | "lifetime";

export const MARKED_STATUSES: Exclude<GameStatus, "none">[] = [
  "unplayed",
  "playing",
  "completed",
  "shelved",
];

export const STATUS_META: Record<
  GameStatus,
  { label: string; badgeClass: string; dotClass: string }
> = {
  none: {
    label: "未标记",
    badgeClass: "bg-zinc-800/70 text-zinc-400 border-zinc-700/60",
    dotClass: "bg-zinc-500",
  },
  unplayed: {
    label: "未开始",
    badgeClass: "bg-zinc-500/20 text-zinc-300 border-zinc-500/30",
    dotClass: "bg-zinc-400",
  },
  playing: {
    label: "正在游玩",
    badgeClass: "bg-sky-500/20 text-sky-300 border-sky-500/30",
    dotClass: "bg-sky-400",
  },
  completed: {
    label: "已通关",
    badgeClass: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
    dotClass: "bg-emerald-400",
  },
  shelved: {
    label: "已搁置",
    badgeClass: "bg-amber-500/20 text-amber-300 border-amber-500/30",
    dotClass: "bg-amber-400",
  },
};
