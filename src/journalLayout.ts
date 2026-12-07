import { resolveRouteColorPreset } from "./routeColors";
import type { Game, JournalEntry } from "./types";

export type JournalCardVariant =
  | "milestone-banner"
  | "collage"
  | "single-photo"
  | "quote-note";

export type NormalizedJournalViewMode = "gallery" | "tracks";

export function normalizeJournalViewMode(
  raw: string | null | undefined
): NormalizedJournalViewMode {
  return raw === "tracks" || raw === "wave" ? "tracks" : "gallery";
}

export function classifyJournalCard(entry: JournalEntry): JournalCardVariant {
  if (entry.entryType === "milestone") return "milestone-banner";
  if (entry.images.length >= 2) return "collage";
  if (entry.images.length === 1) return "single-photo";
  return "quote-note";
}

export interface JournalMonthGroup {
  key: string;
  label: string;
  entryCount: number;
  imageCount: number;
  entries: JournalEntry[];
}

export function groupJournalByMonth(entries: JournalEntry[]): JournalMonthGroup[] {
  const groups = new Map<string, JournalMonthGroup>();

  for (const entry of entries) {
    const date = new Date(entry.createdAt);
    const validDate = !Number.isNaN(date.getTime());
    const year = String(date.getFullYear()).padStart(4, "0");
    const month = date.getMonth() + 1;
    const key = validDate ? `${year}-${String(month).padStart(2, "0")}` : "unknown";
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        label: validDate ? `${year} 年 ${month} 月` : "未知时间",
        entryCount: 0,
        imageCount: 0,
        entries: [],
      };
      groups.set(key, group);
    }

    group.entries.push(entry);
    group.entryCount += 1;
    group.imageCount += entry.images.length;
  }

  return Array.from(groups.values());
}

export interface JournalGameTrack {
  gameId: string;
  game?: Game;
  latestAt: string;
  entryCount: number;
  imageCount: number;
  routeCount: number;
  distinctRoutes: string[];
  entries: JournalEntry[];
  gradientCss: string;
}

function compareCreatedAt(left: string, right: string): number {
  if (left === right) return 0;

  const leftTime = Date.parse(left);
  const rightTime = Date.parse(right);
  if (Number.isNaN(leftTime)) return Number.isNaN(rightTime) ? 0 : -1;
  if (Number.isNaN(rightTime)) return 1;
  if (leftTime !== rightTime) return leftTime - rightTime;

  // Journal timestamps from the backend can carry sub-millisecond precision.
  const subMillisecond = /\.\d{3}(\d+)(?:Z|[+-]\d{2}:?\d{2})?$/i;
  const leftFraction = left.match(subMillisecond)?.[1] ?? "0";
  const rightFraction = right.match(subMillisecond)?.[1] ?? "0";
  return Number(`0.${leftFraction}`) - Number(`0.${rightFraction}`);
}

function buildTrackGradient(colors: string[]): string {
  const indigo = "var(--color-indigo-500)";
  if (colors.length === 0) {
    return `linear-gradient(90deg, var(--color-fuchsia-400), ${indigo})`;
  }
  if (colors.length === 1) {
    return `linear-gradient(90deg, ${colors[0]}, ${indigo})`;
  }

  const stops = colors.map((color, index) => `${color} ${(index * 100) / (colors.length - 1)}%`);
  return `linear-gradient(90deg, ${stops.join(", ")})`;
}

export function groupJournalByGameTrack(
  entries: JournalEntry[],
  gameMap: Map<string, Game>,
  routeColors: Record<string, string>
): JournalGameTrack[] {
  const entriesByGame = new Map<string, JournalEntry[]>();

  for (const entry of entries) {
    const gameEntries = entriesByGame.get(entry.gameId);
    if (gameEntries) {
      gameEntries.push(entry);
    } else {
      entriesByGame.set(entry.gameId, [entry]);
    }
  }

  const tracks: JournalGameTrack[] = [];
  for (const [gameId, gameEntries] of entriesByGame) {
    // 胶片轨内部按时间倒序排列（最新记录在最左侧，方便一眼看到最近进展）
    gameEntries.sort((left, right) => compareCreatedAt(right.createdAt, left.createdAt));

    let imageCount = 0;
    const routes = new Set<string>();
    const colors: string[] = [];
    for (const entry of gameEntries) {
      imageCount += entry.images.length;
      const route = entry.route.trim();
      if (!route) continue;

      routes.add(route);
      const { dotColor } = resolveRouteColorPreset(routeColors, gameId, route);
      if (dotColor && dotColor !== colors[colors.length - 1]) colors.push(dotColor);
    }

    tracks.push({
      gameId,
      game: gameMap.get(gameId),
      latestAt: gameEntries[0].createdAt,
      entryCount: gameEntries.length,
      imageCount,
      routeCount: routes.size,
      distinctRoutes: Array.from(routes),
      entries: gameEntries,
      gradientCss: buildTrackGradient(colors),
    });
  }

  return tracks.sort((left, right) => compareCreatedAt(right.latestAt, left.latestAt));
}

export function computeGalleryColumns(scalePercent: number, containerWidth: number): number {
  const scale = Math.min(130, Math.max(70, scalePercent));

  if (containerWidth < 640) return 1;
  if (containerWidth < 960) return scale >= 115 ? 1 : 2;
  if (containerWidth < 1320) {
    if (scale <= 82) return 3;
    if (scale >= 118 || (containerWidth < 1080 && scale > 105)) return 2;
    return 3;
  }
  if (scale <= 85) return 4;
  return scale >= 115 ? 2 : 3;
}

export type MonthSegment =
  | { kind: "milestone"; entry: JournalEntry }
  | { kind: "grid"; entries: JournalEntry[] };

/**
 * 将单月履历按「普通卡片段」与「全宽里程碑横幅」切分，
 * 避免跨列横幅在多列网格中把同行剩余列逼出大空洞。
 */
export function segmentMonthEntries(entries: JournalEntry[]): MonthSegment[] {
  const segments: MonthSegment[] = [];
  let bucket: JournalEntry[] = [];

  for (const entry of entries) {
    if (classifyJournalCard(entry) === "milestone-banner") {
      if (bucket.length > 0) {
        segments.push({ kind: "grid", entries: bucket });
        bucket = [];
      }
      segments.push({ kind: "milestone", entry });
    } else {
      bucket.push(entry);
    }
  }
  if (bucket.length > 0) {
    segments.push({ kind: "grid", entries: bucket });
  }
  return segments;
}

function estimateCardWeight(entry: JournalEntry): number {
  const variant = classifyJournalCard(entry);
  let h = 90; // 底部时间、元数据与内边距基线
  if (variant === "collage") {
    h += entry.images.length === 2 ? 170 : 270;
  } else if (variant === "single-photo") {
    h += 210;
  } else {
    h += 75;
  }
  if (entry.title.trim()) h += 26;
  const contentLen = entry.content.trim().length;
  if (contentLen > 0) {
    h += Math.min(95, Math.ceil(contentLen / 24) * 20);
  }
  if (entry.tags.length > 0) h += 26;
  return h;
}

/**
 * 最短列优先的轻量瀑布流分栏（保持整体阅读大致从上到下，同时彻底消灭列间空洞）
 */
export function distributeToMasonryColumns(
  entries: JournalEntry[],
  columnCount: number
): { entry: JournalEntry; orderIndex: number }[][] {
  const count = Math.max(1, Math.min(4, Math.floor(columnCount)));
  const cols: { entry: JournalEntry; orderIndex: number }[][] = Array.from(
    { length: count },
    () => []
  );
  const heights = new Array<number>(count).fill(0);

  entries.forEach((entry, orderIndex) => {
    let shortest = 0;
    for (let i = 1; i < count; i += 1) {
      if (heights[i] < heights[shortest]) shortest = i;
    }
    cols[shortest].push({ entry, orderIndex });
    heights[shortest] += estimateCardWeight(entry);
  });

  return cols;
}
