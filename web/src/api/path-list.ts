// Raw binary decoder for the `paths` IPC command (`tauri::ipc::Response`).
// Wire format: `[u64 le version][u8 flags (bit 0 = truncated)][NUL-separated UTF-8 paths]`.
// Empty buffer means the caller's `known` version is still current (`null`).

import type { PathList } from "@/generated/PathList";

const decoder = new TextDecoder();

export function decodePathListResponse(raw: ArrayBuffer | Uint8Array): PathList | null {
  const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  if (bytes.byteLength === 0) return null;
  if (bytes.byteLength < 9) {
    throw new Error(`malformed paths response: ${bytes.byteLength} bytes`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const lo = view.getUint32(0, true);
  const hi = view.getUint32(4, true);
  const version = hi * 0x1_0000_0000 + lo;
  const truncated = (view.getUint8(8) & 1) !== 0;
  if (bytes.byteLength === 9) {
    return { paths: [], truncated, version };
  }
  const text = decoder.decode(bytes.subarray(9));
  return { paths: text.split("\0"), truncated, version };
}
