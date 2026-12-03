import fs from "fs";
import path from "path";
import multer from "multer";
import { eraCards, longTermProjects, riskProjects, shortTermProjects } from "../data/game_data.js";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export const ALLOWED_ERA_IMAGE_IDS = new Set(eraCards.map((c) => c.era));

export const ALLOWED_PROJECT_IMAGE_IDS = new Set(
  [...shortTermProjects, ...longTermProjects, ...riskProjects].map((p) => p.id)
);

export function isAllowedEraImageId(id: unknown): id is string {
  return typeof id === "string" && ALLOWED_ERA_IMAGE_IDS.has(id);
}

export function isAllowedProjectImageId(id: unknown): number | null {
  const numId = typeof id === "number" ? id : parseInt(String(id ?? ""), 10);
  if (!Number.isSafeInteger(numId)) return null;
  return ALLOWED_PROJECT_IMAGE_IDS.has(numId) ? numId : null;
}

/** 内存收图：校验通过后才落盘，避免用未校验的 id 拼出文件名 */
export function createImageUpload() {
  return multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
    fileFilter: (_req, file, cb) => {
      if (file.mimetype !== "image/jpeg") {
        cb(new Error("ONLY_JPEG"));
        return;
      }
      cb(null, true);
    },
  });
}

export function isJpegBuffer(buf: Buffer | undefined): boolean {
  return !!buf && buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

/** id 必须已通过白名单校验；这里再挡一次路径穿越 */
export function writeUploadedJpeg(dir: string, id: string, buf: Buffer): boolean {
  const safeName = path.basename(`${id}.jpg`);
  if (safeName !== `${id}.jpg`) return false;
  fs.writeFileSync(path.join(dir, safeName), buf);
  return true;
}

const ALLOWED_BADGE_MIME = new Set(["image/png", "image/jpeg", "image/jpg", "image/webp"]);
export type BadgeImageExt = "png" | "jpg" | "webp";

export function createBadgeImageUpload() {
  return multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_UPLOAD_BYTES,
      files: 1,
      fields: 5,
    },
    fileFilter: (_req, file, cb) => {
      if (ALLOWED_BADGE_MIME.has(file.mimetype)) {
        cb(null, true);
      } else {
        cb(new Error("仅支持 PNG、JPEG 或 WebP 格式图片"));
      }
    },
  });
}

export function detectBadgeImageExt(buf: Buffer): BadgeImageExt | null {
  if (!buf || buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "png";
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "jpg";
  }
  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return "webp";
  }
  return null;
}

function safeBadgeFilename(id: string, ext: BadgeImageExt): string {
  const safeName = path.basename(`${id}.${ext}`);
  if (safeName !== `${id}.${ext}`) {
    throw new Error(`Invalid badge image id: ${id}`);
  }
  return safeName;
}

export function deleteUploadedBadgeImage(dir: string, id: string): void {
  for (const ext of ["png", "jpg", "webp"] as const) {
    const filePath = path.join(dir, safeBadgeFilename(id, ext));
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  }
}

export function writeUploadedBadgeImage(
  dir: string,
  id: string,
  buffer: Buffer,
  ext: BadgeImageExt
): string {
  deleteUploadedBadgeImage(dir, id);
  const dest = path.join(dir, safeBadgeFilename(id, ext));
  fs.writeFileSync(dest, buffer);
  return dest;
}

export function resolveUploadedBadgeImage(
  dir: string,
  id: string
): { filePath: string; contentType: string } | null {
  const candidates: Array<{ ext: BadgeImageExt; mime: string }> = [
    { ext: "png", mime: "image/png" },
    { ext: "webp", mime: "image/webp" },
    { ext: "jpg", mime: "image/jpeg" },
  ];
  for (const c of candidates) {
    const filePath = path.join(dir, safeBadgeFilename(id, c.ext));
    if (fs.existsSync(filePath)) {
      return { filePath, contentType: c.mime };
    }
  }
  return null;
}

export function deleteUploadedJpeg(dir: string, id: string): void {
  const safeName = path.basename(`${id}.jpg`);
  if (safeName !== `${id}.jpg`) return;
  const filePath = path.join(dir, safeName);
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
}
