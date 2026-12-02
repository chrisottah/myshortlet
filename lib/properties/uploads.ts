// lib/properties/uploads.ts
// Disk-based image storage under public/uploads/properties/<propertyId>/.
// Migration to R2 later is a rewrite of savePropertyImage + the URL helper;
// nothing else changes.
//
// Why UUID filenames: upload order determines display order (PropertyImage.position),
// so collision-safe on-disk names matter more than user-visible names.

import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB per image
const ALLOWED_MIME = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
]);

export class ImageUploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImageUploadError";
  }
}

export interface SavedImage {
  storageKey: string; // relative path under public/
  url: string; // /uploads/...
}

const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
};

export async function savePropertyImage(
  propertyId: string,
  file: File
): Promise<SavedImage> {
  if (!ALLOWED_MIME.has(file.type)) {
    throw new ImageUploadError(
      `Unsupported image type: ${file.type || "unknown"}. Use JPEG, PNG, WebP or AVIF.`
    );
  }
  if (file.size === 0) {
    throw new ImageUploadError("Image file is empty.");
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new ImageUploadError(
      `Image exceeds 5 MB (got ${(file.size / 1024 / 1024).toFixed(1)} MB).`
    );
  }

  const ext = EXT_BY_MIME[file.type];
  const filename = `${randomUUID()}.${ext}`;

  // public/uploads/properties/<propertyId>/<uuid>.<ext>
  const dir = path.join(
    process.cwd(),
    "public",
    "uploads",
    "properties",
    propertyId
  );
  await mkdir(dir, { recursive: true });

  const buffer = Buffer.from(await file.arrayBuffer());
  await writeFile(path.join(dir, filename), buffer);

  return {
    storageKey: `uploads/properties/${propertyId}/${filename}`,
    url: `/uploads/properties/${propertyId}/${filename}`,
  };
}