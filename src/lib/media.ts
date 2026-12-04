import fs from "node:fs";
import path from "node:path";
import { PoolClient } from "pg";
import { query } from "./db";
import { sha256Hex } from "./crypto";

const ALLOWED_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

export function getPrivateMediaRoot(): string {
  const configured = process.env.PRIVATE_MEDIA_ROOT || "./local_private_media";
  return path.resolve(/*turbopackIgnore: true*/ process.cwd(), configured);
}

export function detectImageMime(buffer: Buffer, fallbackMime?: string): string | null {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return "image/png";
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  if (buffer.length >= 6 && buffer.subarray(0, 6).toString("ascii").startsWith("GIF8")) {
    return "image/gif";
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  if (fallbackMime && ALLOWED_MIME[fallbackMime]) {
    return fallbackMime;
  }
  return null;
}

export interface SavedMediaAsset {
  id: number;
  sha256: string;
  storage_path: string;
  mime_type: string;
  file_size: number;
}

export async function saveMediaBuffer(
  buffer: Buffer,
  options: { mimeType?: string; uploadedBy?: number | null; client?: PoolClient }
): Promise<SavedMediaAsset> {
  const mime = detectImageMime(buffer, options.mimeType);
  if (!mime || !ALLOWED_MIME[mime]) {
    throw new Error("仅支持 PNG / JPEG / WebP / GIF 格式图片");
  }
  if (buffer.length > 20 * 1024 * 1024) {
    throw new Error("单张图片大小不能超过 20 MB");
  }

  const hash = sha256Hex(buffer);
  const ext = ALLOWED_MIME[mime];
  const subDir = path.join(hash.slice(0, 2), hash.slice(2, 4));
  const relPath = `${hash.slice(0, 2)}/${hash.slice(2, 4)}/${hash}.${ext}`;
  const root = getPrivateMediaRoot();
  const absDir = path.join(/*turbopackIgnore: true*/ root, subDir);
  const absPath = path.join(/*turbopackIgnore: true*/ root, relPath);

  fs.mkdirSync(absDir, { recursive: true });
  if (!fs.existsSync(absPath)) {
    fs.writeFileSync(absPath, buffer);
  }

  const exec = options.client
    ? (sql: string, params: unknown[]) => options.client!.query(sql, params)
    : (sql: string, params: unknown[]) => query(sql, params);

  const res = await exec(
    `INSERT INTO media_assets (sha256, storage_path, mime_type, file_size, uploaded_by)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (sha256) DO UPDATE SET storage_path = media_assets.storage_path
     RETURNING id, sha256, storage_path, mime_type, file_size`,
    [hash, relPath, mime, buffer.length, options.uploadedBy ?? null]
  );

  const row = res.rows[0] as {
    id: string;
    sha256: string;
    storage_path: string;
    mime_type: string;
    file_size: string;
  };
  return {
    id: Number(row.id),
    sha256: row.sha256,
    storage_path: row.storage_path,
    mime_type: row.mime_type,
    file_size: Number(row.file_size),
  };
}

export function resolveSafeMediaPath(storagePath: string): string {
  const root = getPrivateMediaRoot();
  const resolved = path.resolve(/*turbopackIgnore: true*/ root, storagePath);
  if (!resolved.startsWith(root + path.sep) && resolved !== root) {
    throw new Error("非法媒体路径");
  }
  return resolved;
}
