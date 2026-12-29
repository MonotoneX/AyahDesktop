import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import {
  type BookEntry,
  type BootstrapPayload,
  type MushafLayout,
  type SearchResult,
  tauriInvoke,
} from "@/lib/tauri";
import { getPageData, pageCacheKey } from "@/lib/pageCache";

/** Effect atom that loads initial app bootstrap payload from Rust/Tauri. */
export const bootstrapAtom = Atom.make(
  Effect.tryPromise({
    try: () => tauriInvoke<BootstrapPayload>("get_bootstrap"),
    catch: (err) => new Error(String(err)),
  })
);

export function pageAtomKey(layout: MushafLayout, pageNumber: number): string {
  return pageCacheKey(layout, pageNumber);
}

/** Memoized Effect atom family for Mushaf pages keyed by `"${layout}:${page}"`. */
export const pageAtomFamily = Atom.family((key: string) => {
  const [rawLayout, rawPage] = key.split(":");
  const layout: MushafLayout =
    rawLayout === "king_fahd_1405" ? "king_fahd_1405" : "king_abdullah";
  const pageNumber = Math.max(1, Math.min(604, parseInt(rawPage, 10) || 1));
  return Atom.make(
    Effect.tryPromise({
      try: () => getPageData(pageNumber, layout),
      catch: (err) => new Error(String(err)),
    })
  );
});

/** Writable Effect atom for universal Quran search input. */
export const searchQueryAtom = Atom.make<string>("");

/** Derived async Effect atom for Quran verse search results. */
export const searchResultsAtom = Atom.make((get) => {
  const q = get(searchQueryAtom).trim();
  if (q.length < 2) {
    return Effect.succeed<SearchResult[]>([]);
  }
  return Effect.tryPromise({
    try: () => tauriInvoke<SearchResult[]>("search_verses", { query: q, limit: 80 }),
    catch: (err) => new Error(String(err)),
  });
});

export interface TafsirQuery {
  bookIds: string[];
  verseId: number | null;
  pageNumber: number;
  layout: MushafLayout;
  version: number;
}

export interface TafsirBookSection {
  bookId: string;
  entries: BookEntry[];
}

/** Writable Effect atom driving reactive multi-Tafsir queries in user-chosen order. */
export const tafsirQueryAtom = Atom.make<TafsirQuery>({
  bookIds: ["ar-mokhtasar"],
  verseId: null,
  pageNumber: 1,
  layout: "king_abdullah",
  version: 0,
});

/** Derived async Effect atom loading all selected Tafsir books in order. */
export const tafsirEntriesAtom = Atom.make((get) => {
  const q = get(tafsirQueryAtom);
  if (q.bookIds.length === 0) {
    return Effect.succeed<TafsirBookSection[]>([]);
  }
  return Effect.all(
    q.bookIds.map((bookId) =>
      Effect.tryPromise({
        try: async () => {
          const entries = await tauriInvoke<BookEntry[]>("get_tafsir", {
            bookId,
            verseId: q.verseId,
            pageNumber: q.pageNumber,
          });
          return { bookId, entries };
        },
        catch: (err) => new Error(String(err)),
      })
    )
  );
});
