import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { decodePathListResponse } from "./path-list";

function encodeFrame(version: number, truncated: boolean, paths: string[]): ArrayBuffer {
  const payload = new TextEncoder().encode(paths.join("\0"));
  const buf = new ArrayBuffer(9 + payload.byteLength);
  const view = new DataView(buf);
  const lo = version >>> 0;
  const hi = Math.floor(version / 0x1_0000_0000);
  view.setUint32(0, lo, true);
  view.setUint32(4, hi, true);
  view.setUint8(8, truncated ? 1 : 0);
  new Uint8Array(buf, 9).set(payload);
  return buf;
}

describe("decodePathListResponse", () => {
  it("returns null for an empty unchanged response", () => {
    assert.equal(decodePathListResponse(new ArrayBuffer(0)), null);
  });

  it("decodes empty path lists, large 53-bit versions, flags, and UTF-8 paths", () => {
    const version = 9_007_199_254_740_991; // 2^53 - 1
    assert.deepEqual(decodePathListResponse(encodeFrame(version, false, [])), {
      paths: [],
      truncated: false,
      version,
    });

    const paths = ["README.md", "src/中文/文件.ts", "empty-dir/"];
    assert.deepEqual(decodePathListResponse(encodeFrame(42_000_000_123, true, paths)), {
      paths,
      truncated: true,
      version: 42_000_000_123,
    });
  });

  it("throws on truncated header frames", () => {
    assert.throws(() => decodePathListResponse(new ArrayBuffer(4)), /malformed paths response/);
  });
});
