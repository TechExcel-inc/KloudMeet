'use client';

import React from 'react';

/** 进程级图片解码缓存，保留 HTMLImageElement 引用避免浏览器提前回收已解码位图 */
const CACHE_LIMIT = 24;
const imageCache = new Map<string, HTMLImageElement>();
const decodedSet = new Set<string>();
const pendingMap = new Map<string, Promise<boolean>>();

function evictIfNeeded(): void {
  while (imageCache.size > CACHE_LIMIT) {
    const oldest = imageCache.keys().next().value;
    if (!oldest) break;
    imageCache.delete(oldest);
    decodedSet.delete(oldest);
  }
}

/**
 * isShotDecoded — 判断指定截图 URL 是否已完成下载和解码
 *
 * @param url 截图地址
 */
export function isShotDecoded(url: string): boolean {
  if (decodedSet.has(url)) return true;
  const cached = imageCache.get(url);
  if (cached && cached.complete && cached.naturalWidth > 0) {
    decodedSet.add(url);
    return true;
  }
  return false;
}

/**
 * preloadShot — 提前下载并解码一张截图，解码完成后解析为 true
 *
 * @param url 截图地址
 */
export function preloadShot(url: string): Promise<boolean> {
  if (!url || typeof window === 'undefined') return Promise.resolve(false);
  if (isShotDecoded(url)) {
    // 刷新 LRU 顺序
    const existing = imageCache.get(url);
    if (existing) {
      imageCache.delete(url);
      imageCache.set(url, existing);
    }
    return Promise.resolve(true);
  }
  const inflight = pendingMap.get(url);
  if (inflight) return inflight;

  const img = new window.Image();
  img.decoding = 'sync';
  imageCache.set(url, img);
  evictIfNeeded();

  const promise = new Promise<boolean>((resolve) => {
    const finish = (ok: boolean) => {
      if (ok) {
        decodedSet.add(url);
      } else {
        imageCache.delete(url);
      }
      pendingMap.delete(url);
      resolve(ok);
    };

    const handleLoaded = () => {
      if (typeof img.decode === 'function') {
        img.decode().then(() => finish(true)).catch(() => finish(img.naturalWidth > 0));
      } else {
        finish(img.naturalWidth > 0);
      }
    };

    img.onload = handleLoaded;
    img.onerror = () => finish(false);
    img.src = url;
    if (img.complete && img.naturalWidth > 0) {
      handleLoaded();
    }
  });

  pendingMap.set(url, promise);
  return promise;
}

/**
 * useShotCache — 预加载并解码目标截图和接下来的缓存列表，返回当前可直接无闪烁显示的 URL
 *
 * @param activeUrl   当前时间点应该显示的截图 URL（没有则为 null）
 * @param preloadUrls 接下来要预缓存的截图 URL 列表
 */
export function useShotCache(activeUrl: string | null, preloadUrls: readonly string[]): string | null {
  const [settledUrl, setSettledUrl] = React.useState<string | null>(() =>
    activeUrl && isShotDecoded(activeUrl) ? activeUrl : activeUrl,
  );
  const preloadKey = preloadUrls.join('\n');

  // 提前下载并解码接下来的截图
  React.useEffect(() => {
    if (!preloadKey) return;
    for (const url of preloadKey.split('\n')) {
      if (url) void preloadShot(url);
    }
  }, [preloadKey]);

  // 当前截图已解码则立刻切换；未解码完成时保留上一张已显示图垫底，避免闪黑
  React.useEffect(() => {
    if (!activeUrl) {
      setSettledUrl(null);
      return;
    }
    if (isShotDecoded(activeUrl)) {
      setSettledUrl(activeUrl);
      return;
    }
    let cancelled = false;
    void preloadShot(activeUrl).then((ok) => {
      if (!cancelled && ok) setSettledUrl(activeUrl);
    });
    return () => {
      cancelled = true;
    };
  }, [activeUrl]);

  if (!activeUrl) return null;
  if (isShotDecoded(activeUrl)) return activeUrl;
  return settledUrl ?? activeUrl;
}
