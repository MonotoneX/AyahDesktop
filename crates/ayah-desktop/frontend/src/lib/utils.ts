import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const ARABIC_DIGITS = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];

export function toAr(val: number | string): string {
  return String(val).replace(/[0-9]/g, (d) => ARABIC_DIGITS[Number(d)]);
}

export function formatTime(secs: number): string {
  if (!Number.isFinite(secs) || secs < 0) return "٠:٠٠";
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  return `${toAr(m)}:${toAr(String(s).padStart(2, "0"))}`;
}

export function formatQuarter(hizb: number, frac: number): string {
  const h = toAr(hizb);
  if (frac === 1) return `ربع الحزب ${h}`;
  if (frac === 2) return `نصف الحزب ${h}`;
  if (frac === 3) return `ثلاثة أرباع الحزب ${h}`;
  return `الحزب ${h}`;
}

export function normalizeArabic(s: string): string {
  return (s || "")
    .replace(/[\u0610-\u061A\u0640\u064B-\u065F\u0670\u06D6-\u06ED\u200E\u200F]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .trim();
}
