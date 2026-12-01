import { api, resolveImageSrc } from "./api";

const pendingThumbs = new Set<string>();
const resolvedThumbCache = new Map<string, string>();

export function getCachedThumbPath(originalPath: string): string | undefined {
  return resolvedThumbCache.get(originalPath);
}

/**
 * 异步为原图生成轻量 WebP 缩略图（最大宽度 640px，不裁切、不放大），
 * 写入本地 data/journal/thumbs/ 缓存，供照片墙高频渲染使用。
 */
export async function ensureJournalThumbnail(
  originalPath: string,
  existingThumbPath?: string
): Promise<string | null> {
  if (existingThumbPath) {
    resolvedThumbCache.set(originalPath, existingThumbPath);
    return existingThumbPath;
  }
  const cached = resolvedThumbCache.get(originalPath);
  if (cached) return cached;
  if (!originalPath || pendingThumbs.has(originalPath)) return null;

  pendingThumbs.add(originalPath);
  try {
    const src = resolveImageSrc(originalPath);
    const img = new Image();
    img.crossOrigin = "anonymous";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("load failed"));
      img.src = src;
    });

    const nw = img.naturalWidth || img.width;
    const nh = img.naturalHeight || img.height;
    if (nw <= 0 || nh <= 0) return null;

    const maxWidth = 640;
    const scale = nw > maxWidth ? maxWidth / nw : 1;
    const tw = Math.max(1, Math.round(nw * scale));
    const th = Math.max(1, Math.round(nh * scale));

    const canvas = document.createElement("canvas");
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, tw, th);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", 0.82)
    );
    if (!blob) return null;

    const buf = await blob.arrayBuffer();
    const bytes = Array.from(new Uint8Array(buf));
    const savedThumbPath = await api.saveJournalThumbnail(originalPath, bytes);
    resolvedThumbCache.set(originalPath, savedThumbPath);
    return savedThumbPath;
  } catch {
    return null;
  } finally {
    pendingThumbs.delete(originalPath);
  }
}
