import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Formats numbers using standard Western Arabic numerals (0-9). */
export function toAr(val: number | string): string {
  return String(val);
}

export function formatTime(secs: number): string {
  if (!Number.isFinite(secs) || secs < 0) return "0:00";
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function formatQuarter(hizb: number, frac: number): string {
  if (frac === 1) return `ربع الحزب ${hizb}`;
  if (frac === 2) return `نصف الحزب ${hizb}`;
  if (frac === 3) return `ثلاثة أرباع الحزب ${hizb}`;
  return `الحزب ${hizb}`;
}

/** Compact quarter label for the Mushaf page footer using Western (0-9) numerals. */
export function formatQuarterShort(hizb: number, frac: number): string {
  if (frac === 1) return `1/4 الحزب ${hizb}`;
  if (frac === 2) return `1/2 الحزب ${hizb}`;
  if (frac === 3) return `3/4 الحزب ${hizb}`;
  return `الحزب ${hizb}`;
}

/** Maps hizb_fraction (0..3) to the 4 bookmark/separator colors. */
export const QUARTER_FRACTION_COLORS: Record<number, string> = {
  1: "#2e9e62", // 1/4 (first quarter) — green
  2: "#0085cc", // 1/2 (second quarter) — blue
  3: "#d99b26", // 3/4 (third quarter) — amber
  0: "#d64545", // full Hizb — red
};

/** Maps chapter revelation type to the matching bookmark/separator colors. */
export const CHAPTER_REVELATION_COLORS = {
  meccan: "#d99b26", // golden (الفاصل الأصفر)
  medinan: "#2e9e62", // green (الفاصل الأخضر)
} as const;

export function normalizeArabic(s: string): string {
  return (s || "")
    .replace(/[\u0610-\u061A\u0640\u064B-\u065F\u0670\u06D6-\u06ED\u200E\u200F]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .trim();
}
