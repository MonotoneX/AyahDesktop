import { getVersion } from "@tauri-apps/api/app";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { create } from "zustand";

export type UpdateStatus =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "ready"
  | "up-to-date"
  | "error";

export interface AvailableUpdateInfo {
  version: string;
  body: string | null;
  date: string | null;
}

interface UpdaterStoreState {
  status: UpdateStatus;
  currentVersion: string | null;
  availableUpdate: AvailableUpdateInfo | null;
  downloadedBytes: number;
  totalBytes: number | null;
  progressPercent: number;
  error: string | null;

  loadCurrentVersion: () => Promise<void>;
  checkForUpdates: (options?: { silent?: boolean }) => Promise<boolean>;
  downloadAndInstallUpdate: () => Promise<void>;
  restartToApplyUpdate: () => Promise<void>;
}

let pendingUpdate: Update | null = null;

function isTauriRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    ("__TAURI_INTERNALS__" in window || "__TAURI__" in window)
  );
}

export function formatMegabytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb.toFixed(1);
}

export const useUpdaterStore = create<UpdaterStoreState>((set, get) => ({
  status: "idle",
  currentVersion: null,
  availableUpdate: null,
  downloadedBytes: 0,
  totalBytes: null,
  progressPercent: 0,
  error: null,

  loadCurrentVersion: async () => {
    if (get().currentVersion) return;
    if (!isTauriRuntime()) {
      set({ currentVersion: "0.1.2" });
      return;
    }
    try {
      const version = await getVersion();
      set({ currentVersion: version });
    } catch {
      set({ currentVersion: "0.1.2" });
    }
  },

  checkForUpdates: async (options) => {
    const silent = options?.silent ?? false;
    const current = get().status;
    if (current === "checking" || current === "downloading") {
      return false;
    }

    // Never run real updater checks in dev mode or outside Tauri runtime
    if (import.meta.env.DEV || !isTauriRuntime()) {
      if (!silent) {
        set({
          status: "up-to-date",
          error: null,
          availableUpdate: null,
        });
      }
      return false;
    }

    set({
      status: silent ? current : "checking",
      error: null,
    });

    try {
      const update = await check();
      if (update) {
        pendingUpdate = update;
        set({
          status: "available",
          availableUpdate: {
            version: update.version,
            body: update.body ?? null,
            date: update.date ?? null,
          },
          downloadedBytes: 0,
          totalBytes: null,
          progressPercent: 0,
          error: null,
        });
        return true;
      }

      pendingUpdate = null;
      set({
        status: silent ? "idle" : "up-to-date",
        availableUpdate: null,
        error: null,
      });
      return false;
    } catch {
      if (silent) {
        set({ status: "idle", error: null });
      } else {
        set({
          status: "error",
          error:
            "تعذر التحقق من التحديثات. تأكد من اتصالك بالإنترنت وحاول مجددًا.",
        });
      }
      return false;
    }
  },

  downloadAndInstallUpdate: async () => {
    if (!pendingUpdate || get().status === "downloading") return;

    set({
      status: "downloading",
      downloadedBytes: 0,
      totalBytes: null,
      progressPercent: 0,
      error: null,
    });

    try {
      let downloaded = 0;
      let total: number | null = null;

      await pendingUpdate.downloadAndInstall((event) => {
        if (event.event === "Started") {
          total = event.data.contentLength ?? null;
          set({
            downloadedBytes: 0,
            totalBytes: total,
            progressPercent: 0,
          });
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          const pct =
            total && total > 0
              ? Math.min(100, Math.round((downloaded / total) * 100))
              : 0;
          set({
            downloadedBytes: downloaded,
            totalBytes: total,
            progressPercent: pct,
          });
        } else if (event.event === "Finished") {
          set({
            downloadedBytes: total ?? downloaded,
            totalBytes: total,
            progressPercent: 100,
          });
        }
      });

      set({ status: "ready", progressPercent: 100, error: null });
    } catch {
      set({
        status: "error",
        error: "فشل تحميل التحديث أو تثبيته. يرجى المحاولة مرة أخرى لاحقًا.",
      });
    }
  },

  restartToApplyUpdate: async () => {
    try {
      await relaunch();
    } catch {
      set({
        status: "error",
        error: "تعذرت إعادة تشغيل التطبيق تلقائيًا. يرجى إعادة فتحه يدويًا.",
      });
    }
  },
}));
