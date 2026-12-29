import * as React from "react";
import { listen } from "@tauri-apps/api/event";
import { Download, Trash2 } from "lucide-react";
import {
  type ImportBackupResult,
  type MushafDownloadProgress,
  type MushafLayout,
  type MushafLayoutStatus,
  type MushafRenderMode,
  type SetLayoutPayload,
  type ThemeMode,
  tauriInvoke,
} from "@/lib/tauri";
import { formatMegabytes, useUpdaterStore } from "@/lib/updater";
import {
  CHAPTER_REVELATION_COLORS,
  cn,
  QUARTER_FRACTION_COLORS,
  toAr,
} from "@/lib/utils";
import { useAyahStore } from "@/store/useAyahStore";
import { Button } from "./ui/button";
import { Dialog } from "./ui/dialog";
import { Slider } from "./ui/slider";
import { Switch } from "./ui/switch";

export function SettingsDialog() {
  const open = useAyahStore((s) => s.settingsOpen);
  const settings = useAyahStore((s) => s.settings);
  const mushaf1405Status = useAyahStore((s) => s.mushaf1405Status);
  const isDownloadingMushaf = useAyahStore((s) => s.isDownloadingMushaf);
  const mushafDownloadProgress = useAyahStore((s) => s.mushafDownloadProgress);
  const autoHideFloatingControls = useAyahStore((s) => s.autoHideFloatingControls);
  const coloredChapterHeaders = useAyahStore((s) => s.coloredChapterHeaders);
  const setSettingsOpen = useAyahStore((s) => s.setSettingsOpen);
  const setAutoHideFloatingControls = useAyahStore((s) => s.setAutoHideFloatingControls);
  const setColoredChapterHeaders = useAyahStore((s) => s.setColoredChapterHeaders);
  const setMushaf1405Status = useAyahStore((s) => s.setMushaf1405Status);
  const setIsDownloadingMushaf = useAyahStore((s) => s.setIsDownloadingMushaf);
  const setMushafDownloadProgress = useAyahStore((s) => s.setMushafDownloadProgress);
  const applyLayoutSwitch = useAyahStore((s) => s.applyLayoutSwitch);
  const updateSettings = useAyahStore((s) => s.updateSettings);
  const setFavorites = useAyahStore((s) => s.setFavorites);
  const setNotes = useAyahStore((s) => s.setNotes);
  const showToast = useAyahStore((s) => s.showToast);

  const [switchingLayout, setSwitchingLayout] = React.useState(false);
  const [mushafError, setMushafError] = React.useState<string | null>(null);

  const updateStatus = useUpdaterStore((s) => s.status);
  const currentVersion = useUpdaterStore((s) => s.currentVersion);
  const availableUpdate = useUpdaterStore((s) => s.availableUpdate);
  const downloadedBytes = useUpdaterStore((s) => s.downloadedBytes);
  const totalBytes = useUpdaterStore((s) => s.totalBytes);
  const progressPercent = useUpdaterStore((s) => s.progressPercent);
  const updateError = useUpdaterStore((s) => s.error);
  const loadCurrentVersion = useUpdaterStore((s) => s.loadCurrentVersion);
  const checkForUpdates = useUpdaterStore((s) => s.checkForUpdates);
  const downloadAndInstallUpdate = useUpdaterStore(
    (s) => s.downloadAndInstallUpdate
  );
  const restartToApplyUpdate = useUpdaterStore((s) => s.restartToApplyUpdate);

  React.useEffect(() => {
    if (open) {
      void loadCurrentVersion();
      void tauriInvoke<MushafLayoutStatus>("get_mushaf_layout_status")
        .then((status) => setMushaf1405Status(status))
        .catch(() => {});
    }
  }, [open, loadCurrentVersion, setMushaf1405Status]);

  React.useEffect(() => {
    let unlisten: (() => void) | null = null;
    void listen<MushafDownloadProgress>("mushaf-download-progress", (event) => {
      setMushafDownloadProgress(event.payload);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      unlisten?.();
    };
  }, [setMushafDownloadProgress]);

  const handleSelectLayout = async (target: MushafLayout) => {
    const current = settings.mushaf_layout || "king_abdullah";
    if (target === current || switchingLayout || isDownloadingMushaf) return;
    setMushafError(null);

    if (target === "king_fahd_1405" && !mushaf1405Status.downloaded) {
      await handleDownloadKingFahd(true);
      return;
    }

    setSwitchingLayout(true);
    try {
      const payload = await tauriInvoke<SetLayoutPayload>("set_mushaf_layout", {
        layout: target,
      });
      applyLayoutSwitch(payload);
      showToast(
        target === "king_fahd_1405"
          ? "تم التبديل إلى مصحف المدينة (طبعة الملك فهد ١٤٠٥هـ)"
          : "تم التبديل إلى مصحف المدينة (طبعة الملك عبدالله)"
      );
    } catch (err) {
      const msg = String(err);
      setMushafError(msg);
      showToast(msg);
    } finally {
      setSwitchingLayout(false);
    }
  };

  const handleDownloadKingFahd = async (activateAfter: boolean) => {
    if (isDownloadingMushaf) return;
    setMushafError(null);
    setIsDownloadingMushaf(true);
    setMushafDownloadProgress({
      phase: "downloading",
      downloaded_bytes: 0,
      total_bytes: null,
      percent: 0,
    });
    try {
      const status = await tauriInvoke<MushafLayoutStatus>(
        "download_mushaf_layout"
      );
      setMushaf1405Status(status);
      if (activateAfter) {
        const payload = await tauriInvoke<SetLayoutPayload>(
          "set_mushaf_layout",
          { layout: "king_fahd_1405" }
        );
        applyLayoutSwitch(payload);
        showToast("تم تحميل وتفعيل طبعة الملك فهد (١٤٠٥هـ) بنجاح");
      } else {
        showToast("تم تحميل ملفات طبعة الملك فهد (١٤٠٥هـ) بنجاح");
      }
    } catch (err) {
      const msg = String(err);
      setMushafError(msg);
      showToast(msg);
    } finally {
      setIsDownloadingMushaf(false);
      setMushafDownloadProgress(null);
    }
  };

  const handleDeleteKingFahd = async () => {
    if (isDownloadingMushaf || switchingLayout) return;
    setMushafError(null);
    setSwitchingLayout(true);
    try {
      const payload = await tauriInvoke<SetLayoutPayload>(
        "delete_mushaf_layout"
      );
      applyLayoutSwitch(payload);
      showToast("تم حذف ملفات طبعة الملك فهد (١٤٠٥هـ)");
    } catch (err) {
      const msg = String(err);
      setMushafError(msg);
      showToast(msg);
    } finally {
      setSwitchingLayout(false);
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
    { id: "mushaf_images", label: "صفحات المصحف" },
    { id: "uthmanic_text", label: "النص العثماني" },
  ];

  const mushafLayouts: { id: MushafLayout; label: string }[] = [
    { id: "king_abdullah", label: "طبعة الملك عبدالله" },
    { id: "king_fahd_1405", label: "طبعة الملك فهد (1405هـ)" },
  ];

  const activeLayout: MushafLayout = settings.mushaf_layout || "king_abdullah";

  return (
    <Dialog
      open={open}
      onClose={() => setSettingsOpen(false)}
      title="الإعدادات"
    >
      <div className="flex flex-col gap-4">
        {/* Font Size */}
        <div className="flex items-center justify-between gap-4 border-b border-line pb-4">
          <div className="min-w-0 flex-1">
            <div className="text-[0.94rem] font-bold">حجم الخط</div>
            <div className="text-[0.8rem] text-muted-foreground">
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
            <span className="w-12 text-center text-[0.84rem] font-bold text-primary">
              {toAr(Math.round((settings.font_scale || 1.05) * 100))}٪
            </span>
          </div>
        </div>

        {/* Mushaf Page Zoom */}
        <div className="flex items-center justify-between gap-4 border-b border-line pb-4">
          <div className="min-w-0 flex-1">
            <div className="text-[0.94rem] font-bold">حجم صفحة المصحف</div>
            <div className="text-[0.8rem] text-muted-foreground">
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
            <span className="w-12 text-center text-[0.84rem] font-bold text-primary">
              {toAr(Math.round((settings.mushaf_zoom || 1.0) * 100))}٪
            </span>
          </div>
        </div>

        {/* Theme */}
        <div className="flex items-center justify-between gap-4 border-b border-line pb-4">
          <div className="min-w-0 flex-1">
            <div className="text-[0.94rem] font-bold">المظهر</div>
            <div className="text-[0.8rem] text-muted-foreground">
              اختر بين الوضع الورقي النهاري أو الليلي المريح للعين
            </div>
          </div>
          <div className="inline-flex rounded-xl border border-line bg-surface-muted p-1">
            {themes.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => updateSettings({ theme: t.id })}
                className={cn(
                  "cursor-pointer rounded-lg px-3 py-1.5 text-[0.82rem] font-semibold transition-colors",
                  settings.theme === t.id
                    ? "bg-primary text-primary-foreground"
                    : "text-foreground hover:bg-surface"
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* Mushaf Edition / Layout */}
        <div className="flex flex-col gap-2.5 border-b border-line pb-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-[0.94rem] font-bold">طبعة المصحف</div>
              <div className="text-[0.8rem] text-muted-foreground">
                التبديل بين طبعة الملك عبدالله المدمجة وطبعة الملك فهد (1405هـ) الكلاسيكية
              </div>
            </div>
            <div className="inline-flex rounded-xl border border-line bg-surface-muted p-1">
              {mushafLayouts.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`mushaf-layout-${item.id}`}
                  disabled={switchingLayout || isDownloadingMushaf}
                  onClick={() => void handleSelectLayout(item.id)}
                  className={cn(
                    "cursor-pointer rounded-lg px-3 py-1.5 text-[0.82rem] font-semibold transition-colors disabled:opacity-50",
                    activeLayout === item.id
                      ? "bg-primary text-primary-foreground"
                      : "text-foreground hover:bg-surface"
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {isDownloadingMushaf && mushafDownloadProgress && (
            <div
              data-testid="mushaf-download-progress"
              className="rounded-xl border border-line bg-surface-muted p-3"
            >
              <div className="mb-1.5 flex items-center justify-between text-[0.78rem] text-muted-foreground">
                <span>
                  {mushafDownloadProgress.phase === "extracting"
                    ? "جاري فك ضغط وتجهيز صفحات طبعة الملك فهد…"
                    : "جاري تحميل طبعة الملك فهد (1405هـ)…"}
                </span>
                <span dir="ltr">
                  {formatMegabytes(mushafDownloadProgress.downloaded_bytes)} MB
                  {mushafDownloadProgress.total_bytes
                    ? ` / ${formatMegabytes(mushafDownloadProgress.total_bytes)} MB (${toAr(mushafDownloadProgress.percent)}%)`
                    : ""}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-line">
                <div
                  className="h-full rounded-full bg-primary transition-all duration-150"
                  style={{
                    width: `${Math.min(100, mushafDownloadProgress.percent)}%`,
                  }}
                />
              </div>
            </div>
          )}

          {!isDownloadingMushaf && !mushaf1405Status.downloaded && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-muted/70 px-3 py-2 text-[0.78rem]">
              <span className="text-muted-foreground">
                طبعة الملك فهد (1405هـ) عالية الدقة تُحمّل عند الطلب مرة واحدة (~114 MB) وتعمل بعدها بدون إنترنت
              </span>
              <Button
                size="sm"
                variant="accent"
                disabled={switchingLayout}
                onClick={() => void handleDownloadKingFahd(true)}
              >
                <Download className="h-3.5 w-3.5" />
                تحميل وتفعيل
              </Button>
            </div>
          )}

          {!isDownloadingMushaf && mushaf1405Status.downloaded && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface-muted/60 px-3 py-2 text-[0.78rem]">
              <span className="text-muted-foreground">
                ملفات طبعة الملك فهد (1405هـ) محمّلة محليًا
                {mushaf1405Status.size_bytes
                  ? ` (${formatMegabytes(mushaf1405Status.size_bytes)} MB)`
                  : ""}
              </span>
              <Button
                size="sm"
                variant="ghost"
                disabled={switchingLayout}
                onClick={() => void handleDeleteKingFahd()}
                className="h-7 px-2 text-[0.76rem] text-muted-foreground hover:text-[#d64545]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                حذف الملفات
              </Button>
            </div>
          )}

          {mushafError && (
            <div className="rounded-xl border border-[#d64545]/30 bg-[#d64545]/10 px-3 py-2 text-[0.8rem] text-[#d64545]">
              {mushafError}
            </div>
          )}
        </div>

        {/* Render Mode */}
        <div className="flex items-center justify-between gap-4 border-b border-line pb-4">
          <div className="min-w-0 flex-1">
            <div className="text-[0.94rem] font-bold">طريقة عرض المصحف</div>
            <div className="text-[0.8rem] text-muted-foreground">
              صفحات مصحف المدينة المصورة أو النص العثماني
            </div>
          </div>
          <div className="inline-flex rounded-xl border border-line bg-surface-muted p-1">
            {renderModes.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => updateSettings({ render_mode: m.id })}
                className={cn(
                  "cursor-pointer rounded-lg px-3 py-1.5 text-[0.82rem] font-semibold transition-colors",
                  settings.render_mode === m.id
                    ? "bg-primary text-primary-foreground"
                    : "text-foreground hover:bg-surface"
                )}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        {/* Dual Page */}
        <div className="flex items-center justify-between gap-4 border-b border-line pb-4">
          <div className="min-w-0 flex-1">
            <div className="text-[0.94rem] font-bold">عرض صفحتين متقابلتين</div>
            <div className="text-[0.8rem] text-muted-foreground">
              فتح صفحتين جنبًا إلى جنب كالمصحف الورقي
            </div>
          </div>
          <Switch
            checked={settings.dual_page}
            onCheckedChange={(v) => updateSettings({ dual_page: v })}
          />
        </div>

        {/* Auto-hide Floating Corner Controls */}
        <div className="flex items-center justify-between gap-4 border-b border-line pb-4">
          <div className="min-w-0 flex-1">
            <div className="text-[0.94rem] font-bold">إخفاء أزرار الزوايا تلقائيًا</div>
            <div className="text-[0.8rem] text-muted-foreground">
              إخفاء أزرار الفهرس والتفسير العائمة عند عدم الاستخدام وإظهارها عند تحريك المؤشر
            </div>
          </div>
          <Switch
            checked={autoHideFloatingControls}
            onCheckedChange={(v) => setAutoHideFloatingControls(v)}
          />
        </div>

        {/* Colored Chapter Headers + Color Legend Note */}
        <div className="flex flex-col gap-3 border-b border-line pb-4">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="text-[0.94rem] font-bold">تلوين عناوين السور</div>
              <div className="text-[0.8rem] text-muted-foreground">
                تلوين اسم السورة لتمييز السور المكية عن المدنية
              </div>
            </div>
            <Switch
              checked={coloredChapterHeaders}
              onCheckedChange={(v) => setColoredChapterHeaders(v)}
            />
          </div>

          <div
            data-testid="mushaf-colors-legend"
            className="flex flex-col gap-2 rounded-xl border border-line bg-surface-muted px-3.5 py-2.5 text-[0.78rem]"
          >
            <div className="font-bold text-foreground">دليل الألوان في المصحف</div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
              <span className="font-semibold text-foreground">عناوين السور:</span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: CHAPTER_REVELATION_COLORS.meccan }}
                />
                مكية
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: CHAPTER_REVELATION_COLORS.medinan }}
                />
                مدنية
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted-foreground">
              <span className="font-semibold text-foreground">علامات الأرباع (۞):</span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: QUARTER_FRACTION_COLORS[1] }}
                />
                1/4 الحزب
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: QUARTER_FRACTION_COLORS[2] }}
                />
                1/2 الحزب
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: QUARTER_FRACTION_COLORS[3] }}
                />
                3/4 الحزب
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: QUARTER_FRACTION_COLORS[0] }}
                />
                بداية الحزب
              </span>
            </div>
          </div>
        </div>

        {/* Continuous Playback */}
        <div className="flex items-center justify-between gap-4 border-b border-line pb-4">
          <div className="min-w-0 flex-1">
            <div className="text-[0.94rem] font-bold">التلاوة المستمرة</div>
            <div className="text-[0.8rem] text-muted-foreground">
              الانتقال تلقائيًا إلى السورة التالية عند انتهاء التلاوة
            </div>
          </div>
          <Switch
            checked={settings.continuous_playback}
            onCheckedChange={(v) => updateSettings({ continuous_playback: v })}
          />
        </div>

        {/* Backup */}
        <div className="flex items-center justify-between gap-4 border-b border-line pb-4">
          <div className="min-w-0 flex-1">
            <div className="text-[0.94rem] font-bold">النسخ الاحتياطي (.ayah)</div>
            <div className="text-[0.8rem] text-muted-foreground">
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

        {/* Updates */}
        <div className="flex flex-col gap-3 border-b border-line pb-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-[0.94rem] font-bold">التحديثات</div>
              <div className="text-[0.8rem] text-muted-foreground">
                الإصدار الحالي:{" "}
                <span className="font-bold text-foreground" dir="ltr">
                  {currentVersion ?? "0.4.0"}
                </span>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {updateStatus === "ready" ? (
                <Button
                  size="sm"
                  variant="accent"
                  onClick={() => void restartToApplyUpdate()}
                >
                  إعادة التشغيل الآن
                </Button>
              ) : updateStatus === "available" ? (
                <Button
                  size="sm"
                  variant="accent"
                  onClick={() => void downloadAndInstallUpdate()}
                >
                  تحديث الآن
                </Button>
              ) : (
                <Button
                  size="sm"
                  disabled={
                    updateStatus === "checking" ||
                    updateStatus === "downloading"
                  }
                  onClick={() => void checkForUpdates({ silent: false })}
                >
                  {updateStatus === "checking"
                    ? "جاري التحقق…"
                    : "التحقق من التحديثات"}
                </Button>
              )}
            </div>
          </div>

          {updateStatus === "up-to-date" && (
            <div className="rounded-xl bg-surface-muted px-3 py-2 text-[0.8rem] text-primary">
              أنت تستخدم أحدث إصدار
            </div>
          )}

          {updateStatus === "error" && updateError && (
            <div className="rounded-xl border border-[#d64545]/30 bg-[#d64545]/10 px-3 py-2 text-[0.8rem] text-[#d64545]">
              {updateError}
            </div>
          )}

          {availableUpdate &&
            (updateStatus === "available" ||
              updateStatus === "downloading" ||
              updateStatus === "ready") && (
              <div className="rounded-xl border border-line bg-surface-muted p-3">
                <div className="flex items-center justify-between gap-2 text-[0.84rem] font-bold text-primary">
                  <span>
                    يتوفر إصدار جديد:{" "}
                    <span dir="ltr">{availableUpdate.version}</span>
                  </span>
                  {updateStatus === "ready" && (
                    <span className="text-[0.76rem] text-muted-foreground">
                      تم التثبيت بنجاح
                    </span>
                  )}
                </div>

                {availableUpdate.body && (
                  <div className="mt-1.5 max-h-28 overflow-y-auto whitespace-pre-wrap text-[0.78rem] leading-relaxed text-muted-foreground">
                    {availableUpdate.body}
                  </div>
                )}

                {updateStatus === "downloading" && (
                  <div className="mt-2.5">
                    <div className="mb-1 flex justify-between text-[0.76rem] text-muted-foreground">
                      <span>جاري تحميل التحديث وتثبيته…</span>
                      <span dir="ltr">
                        {formatMegabytes(downloadedBytes)} MB
                        {totalBytes
                          ? ` / ${formatMegabytes(totalBytes)} MB (${toAr(progressPercent)}%)`
                          : ""}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-line">
                      <div
                        className="h-full rounded-full bg-primary transition-all duration-150"
                        style={{ width: `${Math.min(100, progressPercent)}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}
        </div>

        {/* Keyboard shortcuts */}
        <div className="rounded-xl bg-surface-muted p-3.5">
          <div className="mb-2 text-[0.84rem] font-bold text-primary">
            اختصارات لوحة المفاتيح
          </div>
          <div className="grid grid-cols-2 gap-1.5 text-[0.8rem] text-muted-foreground">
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
