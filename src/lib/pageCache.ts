import {
  type MushafLayout,
  type MushafPageData,
  tauriInvoke,
} from "@/lib/tauri";

const PAGE_CACHE_LIMIT = 80;
const pageDataCache = new Map<string, MushafPageData>();
const inFlightPages = new Map<string, Promise<MushafPageData>>();

export function pageCacheKey(layout: MushafLayout, pageNumber: number): string {
  const clamped = Math.max(1, Math.min(604, pageNumber));
  return `${layout}:${clamped}`;
}

export function clearPageCache(): void {
  pageDataCache.clear();
  inFlightPages.clear();
}

function setCachedPage(key: string, data: MushafPageData) {
  if (pageDataCache.has(key)) {
    pageDataCache.delete(key);
  } else if (pageDataCache.size >= PAGE_CACHE_LIMIT) {
    const oldest = pageDataCache.keys().next().value;
    if (oldest !== undefined) {
      pageDataCache.delete(oldest);
    }
  }
  pageDataCache.set(key, data);
}

/** Synchronous lookup for already-loaded/preloaded page metadata (touches LRU). */
export function getCachedPageSync(
  pageNumber: number,
  layout: MushafLayout = "king_abdullah"
): MushafPageData | undefined {
  const key = pageCacheKey(layout, pageNumber);
  const hit = pageDataCache.get(key);
  if (hit) {
    pageDataCache.delete(key);
    pageDataCache.set(key, hit);
  }
  return hit;
}

/** Deduplicated, LRU-cached page metadata fetch backed by Rust's async cached `get_page`. */
export function getPageData(
  pageNumber: number,
  layout: MushafLayout = "king_abdullah"
): Promise<MushafPageData> {
  const clamped = Math.max(1, Math.min(604, pageNumber));
  const key = pageCacheKey(layout, clamped);
  const cached = getCachedPageSync(clamped, layout);
  if (cached) {
    return Promise.resolve(cached);
  }

  const existing = inFlightPages.get(key);
  if (existing) {
    return existing;
  }

  const promise = tauriInvoke<MushafPageData>("get_page", {
    pageNumber: clamped,
  })
    .then((data) => {
      setCachedPage(key, data);
      inFlightPages.delete(key);
      return data;
    })
    .catch((err) => {
      inFlightPages.delete(key);
      throw err;
    });

  inFlightPages.set(key, promise);
  return promise;
}

/**
 * Batch-preloads multiple Mushaf pages in ONE single IPC call (`get_pages`)
 * and populates the shared JS cache read by both `pageAtomFamily` and `MushafPageCard`.
 */
export function preloadPagesData(
  pageNumbers: number[],
  layout: MushafLayout = "king_abdullah"
): Promise<void> {
  const missing: number[] = [];
  for (const raw of pageNumbers) {
    if (raw < 1 || raw > 604) continue;
    const key = pageCacheKey(layout, raw);
    if (!pageDataCache.has(key) && !inFlightPages.has(key) && !missing.includes(raw)) {
      missing.push(raw);
    }
  }
  if (missing.length === 0) {
    return Promise.resolve();
  }

  const batchPromise = tauriInvoke<MushafPageData[]>("get_pages", {
    pageNumbers: missing,
  });

  // Register individual in-flight resolvers so concurrent `getPageData()` calls share this batch
  for (const p of missing) {
    const key = pageCacheKey(layout, p);
    const perPage = batchPromise
      .then((list) => {
        const found = list.find((item) => item.info.number === p);
        if (!found) {
          throw new Error(`Page ${p} missing from batch response`);
        }
        setCachedPage(key, found);
        inFlightPages.delete(key);
        return found;
      })
      .catch((err) => {
        inFlightPages.delete(key);
        throw err;
      });
    inFlightPages.set(key, perPage);
    void perPage.catch(() => {});
  }

  return batchPromise
    .then((list) => {
      for (const item of list) {
        setCachedPage(pageCacheKey(layout, item.info.number), item);
      }
    })
    .catch(() => {});
}
