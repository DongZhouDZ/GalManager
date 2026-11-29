import { useEffect, useRef, useState } from "react";

interface FadeImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src: string;
}

/**
 * 封面/背景图柔和淡入组件：
 * - 已缓存或已加载过的图片即时显示，切换本地缓存路径时不闪黑
 * - 加载失败时安全兜底，避免卡在永久透明状态
 */
export function FadeImage({
  src,
  className = "",
  onLoad,
  onError,
  ...rest
}: FadeImageProps) {
  const imgRef = useRef<HTMLImageElement>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  useEffect(() => {
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth > 0) {
      setLoadedSrc(src);
    }
  }, [src]);

  const isVisible = loadedSrc === src || (loadedSrc !== null && failedSrc !== src);

  if (failedSrc === src) {
    return null;
  }

  return (
    <img
      ref={imgRef}
      src={src}
      loading="lazy"
      onLoad={(e) => {
        setLoadedSrc(src);
        onLoad?.(e);
      }}
      onError={(e) => {
        setFailedSrc(src);
        onError?.(e);
      }}
      className={`${className} transition-opacity duration-300 ${
        isVisible ? "opacity-100" : "opacity-0"
      }`}
      {...rest}
    />
  );
}
