import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import type {
  AppSettings,
  BackupManifest,
  BatchImportItem,
  BatchImportSummary,
  CaptureFormat,
  CaptureMode,
  Collection,
  CoverSyncSummary,
  DailyPlayStat,
  EnrichMetadataSummary,
  ExportBackupSummary,
  Game,
  GameInput,
  GameStatus,
  ImportBackupSummary,
  JournalEntry,
  JournalEntryInput,
  PendingScreenshot,
  PlaySession,
  QuickNotePayload,
  RunningGameInfo,
  ScannedGameCandidate,
  ScraperResult,
  SilentScreenshotMode,
  TitleLanguage,
  TitleSyncSummary,
  UpdateInfo,
} from "./types";

export const api = {
  listGames: () => invoke<Game[]>("list_games"),
  saveGame: (input: GameInput) => invoke<Game>("save_game", { input }),
  deleteGame: (id: string) => invoke<void>("delete_game", { id }),
  listCollections: () => invoke<Collection[]>("list_collections"),
  createCollection: (name: string) =>
    invoke<Collection>("create_collection", { name }),
  renameCollection: (id: string, name: string) =>
    invoke<Collection>("rename_collection", { id, name }),
  deleteCollection: (id: string) => invoke<void>("delete_collection", { id }),
  setGamesInCollection: (params: {
    collectionId: string;
    gameIds: string[];
    include: boolean;
  }) => invoke<Collection>("set_games_in_collection", params),
  reorderCollectionGames: (collectionId: string, orderedGameIds: string[]) =>
    invoke<Collection>("reorder_collection_games", {
      collectionId,
      orderedGameIds,
    }),
  updateGameQuick: (params: {
    id: string;
    status?: GameStatus;
    rating?: number;
    notes?: string;
    useLocaleEmulator?: boolean;
    useMagpie?: boolean;
    nsfw?: boolean;
  }) => invoke<Game>("update_game_quick", params),
  batchUpdateGames: (params: {
    ids: string[];
    status?: GameStatus;
    useLocaleEmulator?: boolean;
    useMagpie?: boolean;
    nsfw?: boolean;
  }) => invoke<number>("batch_update_games", params),
  setLocalCover: (gameId: string, sourcePath: string) =>
    invoke<Game>("set_local_cover", { gameId, sourcePath }),
  refetchGameCover: (gameId: string) =>
    invoke<Game>("refetch_game_cover", { gameId }),
  listPlaySessions: (gameId: string) =>
    invoke<PlaySession[]>("list_play_sessions", { gameId }),
  listAllPlaySessions: () => invoke<PlaySession[]>("list_all_play_sessions"),
  addManualPlaySession: (params: {
    gameId: string;
    startedAt: string;
    endedAt: string;
    durationSeconds: number;
  }) => invoke<Game>("add_manual_play_session", params),
  deletePlaySession: (sessionId: number) =>
    invoke<Game>("delete_play_session", { sessionId }),
  listDailyPlayStats: () => invoke<DailyPlayStat[]>("list_daily_play_stats"),
  getSettings: () => invoke<AppSettings>("get_settings"),
  saveSettings: (params: {
    lePath: string;
    magpiePath: string;
    defaultMagpie: boolean;
    nsfwBlur: boolean;
    autoFetchCovers: boolean;
    preferredSource?: "vndb" | "bangumi";
    titleLanguage?: TitleLanguage;
    theme: string;
    startupPage: string;
    closeAction?: "ask" | "tray" | "exit";
    hotkeyEnabled?: boolean;
    screenshotHotkey?: string;
    quickNoteHotkey?: string;
    captureMode?: CaptureMode;
    captureFormat?: CaptureFormat;
    silentScreenshotMode?: SilentScreenshotMode;
    postSessionJournalPrompt?: boolean;
  }) => invoke<AppSettings>("save_settings", params),
  getHotkeyWarnings: () => invoke<string[]>("get_hotkey_warnings"),
  getRouteColors: () => invoke<Record<string, string>>("get_route_colors"),
  setRouteColor: (gameId: string, route: string, color: string) =>
    invoke<Record<string, string>>("set_route_color", { gameId, route, color }),
  getPendingQuickNote: () =>
    invoke<QuickNotePayload | null>("get_pending_quick_note"),
  stashQuickNoteWindow: () => invoke<void>("stash_quick_note_window"),
  hideQuickNoteWindow: (cleanupImages?: string | string[]) => {
    const list = Array.isArray(cleanupImages)
      ? cleanupImages.filter(Boolean)
      : cleanupImages
        ? [cleanupImages]
        : [];
    return invoke<void>("hide_quick_note_window", {
      cleanupImagePath: list.length === 1 ? list[0] : null,
      cleanupImagePaths: list.length > 0 ? list : null,
    });
  },
  testCaptureToast: () => invoke<void>("test_capture_toast"),
  hideToTray: () => invoke<void>("hide_to_tray"),
  exitApp: () => invoke<void>("exit_app"),
  syncMissingCovers: () => invoke<CoverSyncSummary>("sync_missing_covers"),
  syncGameTitles: (titleLanguage?: TitleLanguage) =>
    invoke<TitleSyncSummary>("sync_game_titles", { titleLanguage }),
  getRunningGames: () => invoke<RunningGameInfo[]>("get_running_games"),
  launchGame: (gameId: string) =>
    invoke<RunningGameInfo>("launch_game", { gameId }),
  stopGame: (gameId: string) => invoke<void>("stop_game", { gameId }),
  scrapeMetadata: (
    source: "vndb" | "bangumi",
    query: string,
    titleLanguage?: TitleLanguage
  ) => invoke<ScraperResult[]>("scrape_metadata", { source, query, titleLanguage }),
  downloadCoverImage: (url: string) =>
    invoke<string>("download_cover_image", { url }),
  openFolder: (path: string) => invoke<void>("open_folder", { path }),
  revealInExplorer: (path: string) =>
    invoke<void>("reveal_in_explorer", { path }),
  saveFileCopy: (sourcePath: string, destPath: string) =>
    invoke<void>("save_file_copy", { sourcePath, destPath }),
  changeDataDir: (newDir: string) =>
    invoke<AppSettings>("change_data_dir", { newDir }),
  scanLocalFolder: (rootDir: string) =>
    invoke<ScannedGameCandidate[]>("scan_local_folder", { rootDir }),
  scanSteamGames: () => invoke<ScannedGameCandidate[]>("scan_steam_games"),
  batchImportGames: (items: BatchImportItem[]) =>
    invoke<BatchImportSummary>("batch_import_games", { items }),
  enrichGamesMetadata: (
    gameIds: string[],
    preferredSource: "vndb" | "bangumi"
  ) =>
    invoke<EnrichMetadataSummary>("enrich_games_metadata", {
      gameIds,
      preferredSource,
    }),
  getAppVersion: () =>
    invoke<[string, "installer" | "portable"]>("get_app_version"),
  checkForUpdates: () => invoke<UpdateInfo>("check_for_updates"),
  downloadAndInstallUpdate: (params: {
    downloadUrl: string;
    assetName: string;
    installMode: "installer" | "portable";
  }) => invoke<void>("download_and_install_update", params),
  exportBackupBundle: (params: {
    destPath: string;
    includeCovers: boolean;
    includeSaves: boolean;
    includeJournalImages?: boolean;
  }) => invoke<ExportBackupSummary>("export_backup_bundle", params),
  inspectBackupBundle: (zipPath: string) =>
    invoke<BackupManifest>("inspect_backup_bundle", { zipPath }),
  importBackupBundle: (params: {
    zipPath: string;
    restoreDb: boolean;
    restoreSaves: boolean;
  }) => invoke<ImportBackupSummary>("import_backup_bundle", params),
  listJournalEntries: (gameId?: string) =>
    invoke<JournalEntry[]>("list_journal_entries", {
      gameId: gameId || null,
    }),
  saveJournalEntry: (input: JournalEntryInput) =>
    invoke<JournalEntry>("save_journal_entry", { input }),
  deleteJournalEntry: (id: string) =>
    invoke<void>("delete_journal_entry", { id }),
  importJournalImageFile: (sourcePath: string) =>
    invoke<string>("import_journal_image_file", { sourcePath }),
  saveJournalImageBytes: (bytes: number[], ext: string) =>
    invoke<string>("save_journal_image_bytes", { bytes, ext }),
  cleanupUnusedJournalImages: (paths: string[]) =>
    invoke<void>("cleanup_unused_journal_images", { paths }),
  saveJournalThumbnail: (originalPath: string, bytes: number[]) =>
    invoke<string>("save_journal_thumbnail", { originalPath, bytes }),
  setWindowTheme: (theme: string) => invoke<void>("set_window_theme", { theme }),
  listPendingScreenshots: (gameId?: string) =>
    invoke<PendingScreenshot[]>("list_pending_screenshots", {
      gameId: gameId || null,
    }),
  deletePendingScreenshots: (ids: string[], deleteFiles = true) =>
    invoke<number>("delete_pending_screenshots", { ids, deleteFiles }),
  captureQuickNoteExtraShot: () =>
    invoke<PendingScreenshot>("capture_quick_note_extra_shot"),
};

export async function openExternalUrl(url: string) {
  await openUrl(url);
}

export async function pickExeFile(title = "选择游戏可执行文件 (.exe)") {
  const res = await open({
    title,
    multiple: false,
    filters: [{ name: "可执行文件", extensions: ["exe", "bat", "lnk"] }],
  });
  return typeof res === "string" ? res : null;
}

export async function pickImageFile(title = "选择图片") {
  const res = await open({
    title,
    multiple: false,
    filters: [
      { name: "图片文件", extensions: ["png", "jpg", "jpeg", "webp", "gif"] },
    ],
  });
  return typeof res === "string" ? res : null;
}

export async function pickImageFiles(title = "选择截图") {
  const res = await open({
    title,
    multiple: true,
    filters: [
      {
        name: "图片文件",
        extensions: ["png", "jpg", "jpeg", "webp", "gif", "bmp"],
      },
    ],
  });
  if (Array.isArray(res)) return res;
  return typeof res === "string" ? [res] : [];
}

export async function pickFolder(title = "选择文件夹") {
  const res = await open({
    title,
    directory: true,
    multiple: false,
  });
  return typeof res === "string" ? res : null;
}

export async function pickBackupSavePath(defaultFileName: string) {
  const res = await save({
    title: "选择备份包保存位置",
    defaultPath: defaultFileName,
    filters: [{ name: "GalManager 备份包 (.zip)", extensions: ["zip"] }],
  });
  return typeof res === "string" ? res : null;
}

export async function pickImageSavePath(defaultFileName: string) {
  const ext = defaultFileName.split(".").pop()?.toLowerCase() || "png";
  const res = await save({
    title: "另存为图片",
    defaultPath: defaultFileName,
    filters: [{ name: "图片文件", extensions: [ext, "png", "jpg", "webp"] }],
  });
  return typeof res === "string" ? res : null;
}

export async function pickBackupZipFile() {
  const res = await open({
    title: "选择 GalManager 备份包 (.zip)",
    multiple: false,
    filters: [{ name: "GalManager 备份包 (.zip)", extensions: ["zip"] }],
  });
  return typeof res === "string" ? res : null;
}

export function resolveImageSrc(path: string | undefined | null): string {
  if (!path) return "";
  if (
    path.startsWith("http://") ||
    path.startsWith("https://") ||
    path.startsWith("data:")
  ) {
    return path;
  }
  return convertFileSrc(path);
}

export function formatPlayTime(seconds: number): string {
  if (!seconds || seconds < 60) {
    return seconds > 0 ? `${seconds} 秒` : "未游玩";
  }
  const hours = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (hours === 0) return `${mins} 分钟`;
  if (mins === 0) return `${hours} 小时`;
  return `${hours} 小时 ${mins} 分钟`;
}

export function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return "从未游玩";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function guessTitleFromExePath(exePath: string): string {
  const normalized = exePath.replace(/\\/g, "/");
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length >= 2) {
    const folder = parts[parts.length - 2];
    if (
      !["bin", "game", "system", "release", "win64"].includes(
        folder.toLowerCase()
      )
    ) {
      return folder;
    }
  }
  const file = parts[parts.length - 1] || "";
  return file.replace(/\.[^.]+$/, "");
}
