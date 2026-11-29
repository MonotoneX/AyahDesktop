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

export function normalizeArabic(s: string): string {
  return (s || "")
    .replace(/[\u0610-\u061A\u0640\u064B-\u065F\u0670\u06D6-\u06ED\u200E\u200F]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .trim();
}
