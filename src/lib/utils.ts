import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function generateIdempotencyKey(prefix = "tx"): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export function getDeviceId(): string {
  if (typeof window === "undefined") return "server";
  const key = "bao_device_id";
  let id = window.localStorage.getItem(key);
  if (!id) {
    id = `pos-${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(key, id);
  }
  return id;
}

export function generateNextInternalBarcode(existingBarcodes: string[]): string {
  let maxNum = 100000;
  for (const code of existingBarcodes) {
    const match = code.match(/^BAO(\d+)$/i);
    if (match && match[1]) {
      const num = parseInt(match[1], 10);
      if (Number.isFinite(num) && num > maxNum) {
        maxNum = num;
      }
    }
  }
  return `BAO${String(maxNum + 1).padStart(6, "0")}`;
}

export function generateNextSku(
  existingSkus: string[],
  brand = "",
  size = ""
): string {
  const existingSet = new Set(existingSkus.map((s) => s.trim().toUpperCase()));
  const cleanPart = (val: string, maxLen: number) =>
    val
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "")
      .slice(0, maxLen);

  const brandPart = cleanPart(brand, 4);
  const sizePart = cleanPart(size, 5);
  const prefix = [brandPart || "BAO", sizePart].filter(Boolean).join("-");

  let seq = 1;
  while (seq < 100000) {
    const candidate = `${prefix}-${String(seq).padStart(3, "0")}`;
    if (!existingSet.has(candidate)) {
      return candidate;
    }
    seq += 1;
  }
  return `BAO-${Date.now().toString().slice(-6)}`;
}

export function escapeCsvCell(value: unknown): string {
  const str = String(value ?? "");
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function downloadCsv(filename: string, headers: string[], rows: Array<Array<unknown>>): void {
  const csv = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((row) => row.map(escapeCsvCell).join(",")),
  ].join("\n");
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

