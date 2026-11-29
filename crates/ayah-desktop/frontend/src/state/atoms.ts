import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import {
  type BookEntry,
  type BootstrapPayload,
  type MushafPageData,
  type SearchResult,
  tauriInvoke,
} from "@/lib/tauri";

/** Effect atom that loads initial app bootstrap payload from Rust/Tauri. */
export const bootstrapAtom = Atom.make(
  Effect.tryPromise({
    try: () => tauriInvoke<BootstrapPayload>("get_bootstrap"),
    catch: (err) => new Error(String(err)),
  })
);

/** Memoized Effect atom family for Mushaf pages (1..=604). */
export const pageAtomFamily = Atom.family((pageNumber: number) =>
  Atom.make(
    Effect.tryPromise({
      try: () => tauriInvoke<MushafPageData>("get_page", { pageNumber }),
      catch: (err) => new Error(String(err)),
    })
  )
);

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
  bookId: string;
  verseId: number | null;
  pageNumber: number;
  version: number;
}

/** Writable Effect atom driving the reactive Tafsir query. */
export const tafsirQueryAtom = Atom.make<TafsirQuery>({
  bookId: "ar-mokhtasar",
  verseId: null,
  pageNumber: 1,
  version: 0,
});

/** Derived async Effect atom loading Tafsir entries for the active book + verse/page. */
export const tafsirEntriesAtom = Atom.make((get) => {
  const q = get(tafsirQueryAtom);
  return Effect.tryPromise({
    try: () =>
      tauriInvoke<BookEntry[]>("get_tafsir", {
        bookId: q.bookId,
        verseId: q.verseId,
        pageNumber: q.pageNumber,
      }),
    catch: (err) => new Error(String(err)),
  });
});
