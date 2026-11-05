export function rasterDimensions(bytes: Buffer): { width: number; height: number; mimeType: string } {
  let width = 0, height = 0, mimeType = "";
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
      bytes.toString("ascii", 12, 16) === "IHDR") {
    width = bytes.readUInt32BE(16); height = bytes.readUInt32BE(20); mimeType = "image/png";
  } else if (bytes[0] === 255 && bytes[1] === 216) {
    let offset = 2;
    while (offset + 3 < bytes.length) {
      if (bytes[offset++] !== 255) break;
      while (bytes[offset] === 255) offset++;
      const marker = bytes[offset++]!;
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
      if (offset + 2 > bytes.length) break;
      const length = bytes.readUInt16BE(offset);
      if (length < 2 || offset + length > bytes.length) break;
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker) && length >= 8) {
        height = bytes.readUInt16BE(offset + 3); width = bytes.readUInt16BE(offset + 5); mimeType = "image/jpeg"; break;
      }
      offset += length;
    }
  } else if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") {
    for (let offset = 12; offset + 8 <= bytes.length;) {
      const kind = bytes.toString("ascii", offset, offset + 4), length = bytes.readUInt32LE(offset + 4), data = offset + 8;
      if (length > bytes.length - data) break;
      if (kind === "VP8X" && length >= 10) {
        width = bytes.readUIntLE(data + 4, 3) + 1; height = bytes.readUIntLE(data + 7, 3) + 1;
      } else if (kind === "VP8L" && length >= 5 && bytes[data] === 0x2f) {
        width = 1 + (bytes[data + 1]! | ((bytes[data + 2]! & 0x3f) << 8));
        height = 1 + ((bytes[data + 2]! >> 6) | (bytes[data + 3]! << 2) | ((bytes[data + 4]! & 0xf) << 10));
      } else if (kind === "VP8 " && length >= 10 && bytes.toString("hex", data + 3, data + 6) === "9d012a") {
        width = bytes.readUInt16LE(data + 6) & 0x3fff; height = bytes.readUInt16LE(data + 8) & 0x3fff;
      }
      if (width && height) { mimeType = "image/webp"; break; }
      offset = data + length + (length % 2);
    }
  }
  assertImageDimensions(width, height);
  return { width, height, mimeType };
}

export function assertImageDimensions(width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > 8192 || height > 8192 || width * height > 8_294_400) {
    throw new Error("Image previews require a valid image with at most 8,294,400 pixels and an 8,192-pixel side.");
  }
}
