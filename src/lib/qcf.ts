import {
  assetBaseUrl,
  type QcfPageData,
  type QcfVersion,
  tauriInvoke,
} from "./tauri";

const loadedFonts = new Set<string>();
const inFlightFonts = new Map<string, Promise<string>>();
const pageDataCache = new Map<string, QcfPageData>();
const inFlightPageData = new Map<string, Promise<QcfPageData>>();

export function qcfFontFamily(version: QcfVersion, pageNumber: number): string {
  return `QCF_${version}_p${pageNumber}`;
}

export function isQcfFontLoaded(
  version: QcfVersion,
  pageNumber: number
): boolean {
  return loadedFonts.has(qcfFontFamily(version, pageNumber));
}

export function getCachedQcfPageData(
  version: QcfVersion,
  pageNumber: number
): QcfPageData | null {
  return pageDataCache.get(`${version}:${pageNumber}`) ?? null;
}

export function fetchQcfPageData(
  version: QcfVersion,
  pageNumber: number
): Promise<QcfPageData> {
  const key = `${version}:${pageNumber}`;
  const cached = pageDataCache.get(key);
  if (cached) return Promise.resolve(cached);

  const existing = inFlightPageData.get(key);
  if (existing) return existing;

  const promise = tauriInvoke<QcfPageData>("get_qcf_page", {
    version,
    pageNumber,
  })
    .then((data) => {
      pageDataCache.set(key, data);
      inFlightPageData.delete(key);
      return data;
    })
    .catch((err) => {
      inFlightPageData.delete(key);
      throw err;
    });

  inFlightPageData.set(key, promise);
  return promise;
}

/**
 * Ensures the per-page QCF WOFF2 font is cached locally on disk via the Rust backend,
 * then loads it into `document.fonts` via `FontFace` served over the `ayah://` asset protocol.
 */
export function loadQcfPageFont(
  version: QcfVersion,
  pageNumber: number
): Promise<string> {
  const family = qcfFontFamily(version, pageNumber);
  if (loadedFonts.has(family)) {
    return Promise.resolve(family);
  }

  const existing = inFlightFonts.get(family);
  if (existing) return existing;

  const promise = (async () => {
    await tauriInvoke<boolean>("ensure_qcf_font", {
      version,
      pageNumber,
    });

    const url = `${assetBaseUrl()}/qcf-fonts/${version}/p${pageNumber}.woff2`;
    const face = new FontFace(family, `url("${url}") format("woff2")`, {
      display: "block",
    });
    const loaded = await face.load();
    document.fonts.add(loaded);
    loadedFonts.add(family);
    return family;
  })().finally(() => {
    inFlightFonts.delete(family);
  });

  inFlightFonts.set(family, promise);
  return promise;
}

/** Preloads both QCF layout rows and WOFF2 font for an adjacent page in the background. */
export function preloadQcfPage(version: QcfVersion, pageNumber: number): void {
  if (pageNumber < 1 || pageNumber > 604) return;
  void fetchQcfPageData(version, pageNumber).catch(() => {});
  void loadQcfPageFont(version, pageNumber).catch(() => {});
}
