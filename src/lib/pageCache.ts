import { type MushafPageData, tauriInvoke } from "@/lib/tauri";

const PAGE_CACHE_LIMIT = 80;
const pageDataCache = new Map<number, MushafPageData>();
const inFlightPages = new Map<number, Promise<MushafPageData>>();

function setCachedPage(pageNum: number, data: MushafPageData) {
  if (pageDataCache.has(pageNum)) {
    pageDataCache.delete(pageNum);
  } else if (pageDataCache.size >= PAGE_CACHE_LIMIT) {
    const oldest = pageDataCache.keys().next().value;
    if (oldest !== undefined) {
      pageDataCache.delete(oldest);
    }
  }
  pageDataCache.set(pageNum, data);
}

/** Synchronous lookup for already-loaded/preloaded page metadata (touches LRU). */
export function getCachedPageSync(pageNumber: number): MushafPageData | undefined {
  const clamped = Math.max(1, Math.min(604, pageNumber));
  const hit = pageDataCache.get(clamped);
  if (hit) {
    pageDataCache.delete(clamped);
    pageDataCache.set(clamped, hit);
  }
  return hit;
}

/** Deduplicated, LRU-cached page metadata fetch backed by Rust's async cached `get_page`. */
export function getPageData(pageNumber: number): Promise<MushafPageData> {
  const clamped = Math.max(1, Math.min(604, pageNumber));
  const cached = getCachedPageSync(clamped);
  if (cached) {
    return Promise.resolve(cached);
  }

  const existing = inFlightPages.get(clamped);
  if (existing) {
    return existing;
  }

  const promise = tauriInvoke<MushafPageData>("get_page", {
    pageNumber: clamped,
  })
    .then((data) => {
      setCachedPage(clamped, data);
      inFlightPages.delete(clamped);
      return data;
    })
    .catch((err) => {
      inFlightPages.delete(clamped);
      throw err;
    });

  inFlightPages.set(clamped, promise);
  return promise;
}

/**
 * Batch-preloads multiple Mushaf pages in ONE single IPC call (`get_pages`)
 * and populates the shared JS cache read by both `pageAtomFamily` and `MushafPageCard`.
 */
export function preloadPagesData(pageNumbers: number[]): Promise<void> {
  const missing: number[] = [];
  for (const raw of pageNumbers) {
    if (raw < 1 || raw > 604) continue;
    if (!pageDataCache.has(raw) && !inFlightPages.has(raw) && !missing.includes(raw)) {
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
    const perPage = batchPromise
      .then((list) => {
        const found = list.find((item) => item.info.number === p);
        if (!found) {
          throw new Error(`Page ${p} missing from batch response`);
        }
        setCachedPage(p, found);
        inFlightPages.delete(p);
        return found;
      })
      .catch((err) => {
        inFlightPages.delete(p);
        throw err;
      });
    inFlightPages.set(p, perPage);
    void perPage.catch(() => {});
  }

  return batchPromise
    .then((list) => {
      for (const item of list) {
        setCachedPage(item.info.number, item);
      }
    })
    .catch(() => {});
}
