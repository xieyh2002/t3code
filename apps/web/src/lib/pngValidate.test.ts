import { describe, expect, it } from "vite-plus/test";

import { isValidPng } from "./pngValidate";

// A 1x1 transparent PNG: signature, IHDR, IDAT and IEND with real CRCs.
const VALID_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

const decode = (base64: string) => {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
};

const validPng = () => decode(VALID_PNG_BASE64);

describe("isValidPng", () => {
  it("accepts a well-formed PNG", () => {
    expect(isValidPng(validPng())).toBe(true);
  });

  it("rejects a truncated PNG", () => {
    const bytes = validPng();
    expect(isValidPng(bytes.slice(0, bytes.length - 20))).toBe(false);
  });

  it("rejects a chunk whose CRC does not match", () => {
    const bytes = validPng();
    // Flip a byte in the IDAT payload without touching the stored CRC.
    bytes[45] = bytes[45]! ^ 0xff;
    expect(isValidPng(bytes)).toBe(false);
  });

  it("rejects a PNG with no IEND", () => {
    const bytes = validPng();
    expect(isValidPng(bytes.slice(0, bytes.length - 12))).toBe(false);
  });

  it("rejects trailing bytes after IEND", () => {
    const bytes = validPng();
    const withTail = new Uint8Array(bytes.length + 4);
    withTail.set(bytes);
    expect(isValidPng(withTail)).toBe(false);
  });

  it("rejects a non-PNG payload", () => {
    expect(isValidPng(new TextEncoder().encode("not a png at all"))).toBe(false);
  });
});
