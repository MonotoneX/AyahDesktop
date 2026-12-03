import * as React from "react";
import { listen } from "@tauri-apps/api/event";
import {
  type ImportBackupResult,
  type MushafRenderMode,
  type QcfCacheStatus,
  type QcfDownloadProgress,
  type QcfVersion,
  type ThemeMode,
  tauriInvoke,
} from "@/lib/tauri";
import { cn, toAr } from "@/lib/utils";
import { useAyahStore } from "@/store/useAyahStore";
import { Button } from "./ui/button";
import { Dialog } from "./ui/dialog";
import { Slider } from "./ui/slider";
import { Switch } from "./ui/switch";

export function SettingsDialog() {
  const open = useAyahStore((s) => s.settingsOpen);
  const settings = useAyahStore((s) => s.settings);
  const setSettingsOpen = useAyahStore((s) => s.setSettingsOpen);
  const updateSettings = useAyahStore((s) => s.updateSettings);
  const setFavorites = useAyahStore((s) => s.setFavorites);
  const setNotes = useAyahStore((s) => s.setNotes);
  const showToast = useAyahStore((s) => s.showToast);

  const [qcfStatus, setQcfStatus] = React.useState<QcfCacheStatus | null>(null);
  const [downloadingVer, setDownloadingVer] = React.useState<QcfVersion | null>(
    null
  );
  const [downloadProgress, setDownloadProgress] =
    React.useState<QcfDownloadProgress | null>(null);

  React.useEffect(() => {
    if (!open) return;
    let active = true;
    void tauriInvoke<QcfCacheStatus>("get_qcf_cache_status")
      .then((st) => {
        if (active) setQcfStatus(st);
      })
      .catch(() => {});

    let unlisten: (() => void) | null = null;
    void listen<QcfDownloadProgress>("qcf-download-progress", (event) => {
      if (active) setDownloadProgress(event.payload);
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      active = false;
      if (unlisten) unlisten();
    };
  }, [open]);

  const handleDownloadAllQcf = async (version: QcfVersion) => {
    if (downloadingVer) return;
    setDownloadingVer(version);
    setDownloadProgress({
      version,
      completed:
        version === "v1"
          ? (qcfStatus?.v1_cached ?? 0)
          : (qcfStatus?.v2_cached ?? 0),
      total: 604,
    });
    try {
      const updated = await tauriInvoke<QcfCacheStatus>(
        "download_all_qcf_fonts",
        { version }
      );
      setQcfStatus(updated);
      showToast(`تم تحميل جميع خطوط المصحف (${version.toUpperCase()}) بنجاح`);
    } catch (err) {
      showToast(String(err));
    } finally {
      setDownloadingVer(null);
      setDownloadProgress(null);
    }
  };

  const setFontScale = (val: number) => {
    const clamped = Math.max(0.85, Math.min(1.6, Math.round(val * 20) / 20));
    updateSettings({ font_scale: clamped });
  };

  const setMushafZoom = (val: number) => {
    const clamped = Math.max(0.7, Math.min(1.5, Math.round(val * 20) / 20));
    updateSettings({ mushaf_zoom: clamped });
  };

  const themes: { id: ThemeMode; label: string }[] = [
    { id: "system", label: "النظام" },
    { id: "light", label: "نهاري" },
    { id: "dark", label: "ليلي" },
    { id: "darker_night", label: "ليلي داكن" },
  ];

  const renderModes: { id: MushafRenderMode; label: string }[] = [
    { id: "mushaf_images", label: "صور المصحف" },
    { id: "qcf_v1", label: "خط QCF v1" },
    { id: "qcf_v2", label: "خط QCF v2" },
    { id: "uthmanic_text", label: "النص العثماني" },
  ];

  return (
    <Dialog
      open={open}
      onClose={() => setSettingsOpen(false)}
      title="الإعدادات"
    >
      <div className="flex flex-col gap-4">
        {/* Font Size */}
        <div className="flex items-center justify-between gap-4 border-b border-[var(--border)] pb-4">
          <div className="min-w-0 flex-1">
            <div className="text-[0.94rem] font-bold">حجم الخط</div>
            <div className="text-[0.8rem] text-[var(--text-muted)]">
              تكبير وتصغير نصوص الواجهة والتفسير والنص العثماني
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              size="sm"
              onClick={() => setFontScale((settings.font_scale || 1.05) - 0.05)}
            >
              أ-
            </Button>
            <Slider
              min={0.85}
              max={1.6}
              step={0.05}
              value={settings.font_scale || 1.05}
              onChange={(e) => setFontScale(parseFloat(e.target.value))}
              className="w-28"
            />
            <Button
              size="sm"
              onClick={() => setFontScale((settings.font_scale || 1.05) + 0.05)}
            >
              أ+
            </Button>
            <span className="w-12 text-center text-[0.84rem] font-bold text-[var(--accent)]">
              {toAr(Math.round((settings.font_scale || 1.05) * 100))}٪
            </span>
          </div>
        </div>

        {/* Mushaf Page Zoom */}
        <div className="flex items-center justify-between gap-4 border-b border-[var(--border)] pb-4">
          <div className="min-w-0 flex-1">
            <div className="text-[0.94rem] font-bold">حجم صفحة المصحف</div>
            <div className="text-[0.8rem] text-[var(--text-muted)]">
              تكبير الصفحة مع الحفاظ التام على النسبة الأصلية بدون مطّ
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Slider
              min={0.7}
              max={1.5}
              step={0.05}
              value={settings.mushaf_zoom || 1.0}
              onChange={(e) => setMushafZoom(parseFloat(e.target.value))}
              className="w-36"
            />
            <span className="w-12 text-center text-[0.84rem] font-bold text-[var(--accent)]">
              {toAr(Math.round((settings.mushaf_zoom || 1.0) * 100))}٪
            </span>
          </div>
        </div>

        {/* Theme */}
        <div className="flex items-center justify-between gap-4 border-b border-[var(--border)] pb-4">
          <div className="min-w-0 flex-1">
            <div className="text-[0.94rem] font-bold">المظهر</div>
            <div className="text-[0.8rem] text-[var(--text-muted)]">
              اختر بين الوضع الورقي النهاري أو الليلي المريح للعين
            </div>
          </div>
          <div className="inline-flex rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-1">
            {themes.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => updateSettings({ theme: t.id })}
                className={cn(
                  "cursor-pointer rounded-lg px-3 py-1.5 text-[0.82rem] font-semibold transition-colors",
                  settings.theme === t.id
                    ? "bg-[var(--accent)] text-[var(--accent-text)]"
                    : "text-[var(--text)] hover:bg-[var(--surface)]"
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* Render Mode */}
        <div className="flex flex-col gap-3 border-b border-[var(--border)] pb-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-[0.94rem] font-bold">طريقة عرض المصحف</div>
              <div className="text-[0.8rem] text-[var(--text-muted)]">
                صور مصحف المدينة، أو خطوط مجمع الملك فهد المتجهة (QCF v1 / v2)، أو النص العثماني
              </div>
            </div>
            <div className="inline-flex flex-wrap rounded-xl border border-[var(--border)] bg-[var(--surface-alt)] p-1">
              {renderModes.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => updateSettings({ render_mode: m.id })}
                  className={cn(
                    "cursor-pointer rounded-lg px-2.5 py-1.5 text-[0.8rem] font-semibold transition-colors",
                    settings.render_mode === m.id
                      ? "bg-[var(--accent)] text-[var(--accent-text)]"
                      : "text-[var(--text)] hover:bg-[var(--surface)]"
                  )}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {qcfStatus?.db_available && (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-alt)]/70 p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-[0.82rem] font-bold text-[var(--text)]">
                  خطوط الصفحات المتجهة (QCF WOFF2) للعمل دون إنترنت
                </span>
                <span className="text-[0.76rem] text-[var(--text-muted)]">
                  تُحمَّل تلقائيًا عند التصفح
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[0.8rem]">
                <div className="flex items-center gap-2">
                  <span className="text-[var(--text-muted)]">
                    QCF v1 (1405هـ):{" "}
                    <strong className="text-[var(--text)]">
                      {toAr(qcfStatus.v1_cached)} / {toAr(qcfStatus.total_pages)}
                    </strong>
                  </span>
                  {qcfStatus.v1_cached < qcfStatus.total_pages && (
                    <Button
                      size="sm"
                      disabled={downloadingVer !== null}
                      onClick={() => handleDownloadAllQcf("v1")}
                    >
                      {downloadingVer === "v1" ? "جاري التحميل…" : "تحميل الكل"}
                    </Button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[var(--text-muted)]">
                    QCF v2 (1423هـ):{" "}
                    <strong className="text-[var(--text)]">
                      {toAr(qcfStatus.v2_cached)} / {toAr(qcfStatus.total_pages)}
                    </strong>
                  </span>
                  {qcfStatus.v2_cached < qcfStatus.total_pages && (
                    <Button
                      size="sm"
                      disabled={downloadingVer !== null}
                      onClick={() => handleDownloadAllQcf("v2")}
                    >
                      {downloadingVer === "v2" ? "جاري التحميل…" : "تحميل الكل"}
                    </Button>
                  )}
                </div>
              </div>
              {downloadProgress && (
                <div className="mt-2.5">
                  <div className="mb-1 flex justify-between text-[0.75rem] text-[var(--text-muted)]">
                    <span>
                      تحميل خطوط {downloadProgress.version.toUpperCase()}…
                    </span>
                    <span>
                      {toAr(downloadProgress.completed)} /{" "}
                      {toAr(downloadProgress.total)} (
                      {toAr(
                        Math.round(
                          (downloadProgress.completed / downloadProgress.total) *
                            100
                        )
                      )}
                      ٪)
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--border)]">
                    <div
                      className="h-full rounded-full bg-[var(--accent)] transition-all duration-150"
                      style={{
                        width: `${Math.min(100, (downloadProgress.completed / downloadProgress.total) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Dual Page */}
        <div className="flex items-center justify-between gap-4 border-b border-[var(--border)] pb-4">
          <div className="min-w-0 flex-1">
            <div className="text-[0.94rem] font-bold">عرض صفحتين متقابلتين</div>
            <div className="text-[0.8rem] text-[var(--text-muted)]">
              فتح صفحتين جنبًا إلى جنب كالمصحف الورقي
            </div>
          </div>
          <Switch
            checked={settings.dual_page}
            onCheckedChange={(v) => updateSettings({ dual_page: v })}
          />
        </div>

        {/* Continuous Playback */}
        <div className="flex items-center justify-between gap-4 border-b border-[var(--border)] pb-4">
          <div className="min-w-0 flex-1">
            <div className="text-[0.94rem] font-bold">التلاوة المستمرة</div>
            <div className="text-[0.8rem] text-[var(--text-muted)]">
              الانتقال تلقائيًا إلى السورة التالية عند انتهاء التلاوة
            </div>
          </div>
          <Switch
            checked={settings.continuous_playback}
            onCheckedChange={(v) => updateSettings({ continuous_playback: v })}
          />
        </div>

        {/* Backup */}
        <div className="flex items-center justify-between gap-4 border-b border-[var(--border)] pb-4">
          <div className="min-w-0 flex-1">
            <div className="text-[0.94rem] font-bold">النسخ الاحتياطي (.ayah)</div>
            <div className="text-[0.8rem] text-[var(--text-muted)]">
              تصدير أو استيراد المفضلة والملاحظات المتوافقة مع تطبيق آية
            </div>
          </div>
          <div className="flex gap-2">
            <Button
              size="sm"
              onClick={async () => {
                try {
                  const msg = await tauriInvoke<string | null>("export_backup");
                  if (msg) showToast(msg);
                } catch (err) {
                  showToast(String(err));
                }
              }}
            >
              تصدير
            </Button>
            <Button
              size="sm"
              onClick={async () => {
                try {
                  const res = await tauriInvoke<ImportBackupResult | null>(
                    "import_backup"
                  );
                  if (res) {
                    setFavorites(res.favorites);
                    setNotes(res.notes);
                    showToast(res.message);
                  }
                } catch (err) {
                  showToast(String(err));
                }
              }}
            >
              استيراد
            </Button>
          </div>
        </div>

        {/* Keyboard shortcuts */}
        <div className="rounded-xl bg-[var(--surface-alt)] p-3.5">
          <div className="mb-2 text-[0.84rem] font-bold text-[var(--accent)]">
            اختصارات لوحة المفاتيح
          </div>
          <div className="grid grid-cols-2 gap-1.5 text-[0.8rem] text-[var(--text-muted)]">
            <span>← / → : تقليب الصفحات</span>
            <span>Ctrl + F : البحث</span>
            <span>Ctrl + T : إظهار/إخفاء التفسير</span>
            <span>Ctrl + (+) / (-) : حجم الخط</span>
            <span>Space : تشغيل / إيقاف التلاوة</span>
            <span>Esc : إغلاق النافذة</span>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
