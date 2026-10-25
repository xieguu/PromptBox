export const MEDIA_TYPES = [
  "image/jpeg", "image/png", "image/webp", "image/gif", "image/avif",
  "video/mp4", "video/webm", "video/ogg",
] as const;
export const MEDIA_ACCEPT = MEDIA_TYPES.join(",");
export const MAX_MEDIA_COUNT = 8;
export const MAX_MEDIA_BYTES = 25 * 1024 * 1024;

export function validateMediaFile(file: Blob & { name?: string }): void {
  if (!(file instanceof Blob)) throw new Error("附件必须是图片或视频文件。");
  validateMediaSizeAndType(file.size, file.type);
}

export function validateMediaSizeAndType(size: unknown, type: unknown): void {
  if (typeof type !== "string" || !MEDIA_TYPES.some((item) => item === type))
    throw new Error("仅支持 JPG、PNG、WebP、GIF、AVIF 图片和 MP4、WebM、Ogg 视频。");
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size <= 0)
    throw new Error("附件不能为空，大小必须有效。");
  if (size > MAX_MEDIA_BYTES) throw new Error("每个图片或视频不能超过 25 MB。");
}

export function validateBase64(data: unknown, size: number): asserts data is string {
  if (typeof data !== "string" || data.length !== Math.ceil(size / 3) * 4)
    throw new Error("附件数据长度与文件大小不符。");
  const padding = (3 - (size % 3)) % 3;
  const bodyLength = data.length - padding;
  if (/[^A-Za-z0-9+/]/.test(data.slice(0, bodyLength)) ||
      data.slice(bodyLength) !== "=".repeat(padding))
    throw new Error("附件不是有效的 Base64 数据。");
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  if (padding && (alphabet.indexOf(data[bodyLength - 1]) & (padding === 2 ? 15 : 3)))
    throw new Error("附件不是规范的 Base64 数据。");
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const chunks: string[] = [];
  // Multiples of three avoid padding between chunks and large argument lists.
  for (let offset = 0; offset < bytes.length; offset += 24576)
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(offset, offset + 24576))));
  return chunks.join("");
}

export function base64ToBlob(data: string, type: string): Blob {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}
