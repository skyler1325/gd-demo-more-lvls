import { deflateSync, inflateSync } from "node:zlib";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const atlasPaths = [
  "assets/data/GJ_GameSheet.json",
  "assets/data/GJ_GameSheet-hd.json"
];
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value;
  for (let bit = 0; bit < 8; bit++) {
    crc = (crc & 1) ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return crc >>> 0;
});

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : (pb <= pc ? b : c);
}

function decodePng(filePath) {
  const png = readFileSync(filePath);
  if (!png.subarray(0, 8).equals(pngSignature)) {
    throw new Error(`Not a PNG: ${filePath}`);
  }
  let width;
  let height;
  let bitDepth;
  let colorType;
  let interlace;
  const imageData = [];
  for (let offset = 8; offset < png.length;) {
    const length = png.readUInt32BE(offset);
    const type = png.toString("ascii", offset + 4, offset + 8);
    const data = png.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === "IDAT") {
      imageData.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset += length + 12;
  }
  if (bitDepth !== 8 || colorType !== 6 || interlace !== 0) {
    throw new Error(`Expected non-interlaced RGBA8 PNG: ${filePath}`);
  }
  const stride = width * 4;
  const filtered = inflateSync(Buffer.concat(imageData));
  const pixels = Buffer.alloc(height * stride);
  let inputOffset = 0;
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = filtered[inputOffset++];
    const row = pixels.subarray(y * stride, (y + 1) * stride);
    for (let i = 0; i < stride; i++) {
      const raw = filtered[inputOffset++];
      const left = i >= 4 ? row[i - 4] : 0;
      const above = previous[i];
      const upperLeft = i >= 4 ? previous[i - 4] : 0;
      let predictor = 0;
      if (filter === 1) {
        predictor = left;
      } else if (filter === 2) {
        predictor = above;
      } else if (filter === 3) {
        predictor = Math.floor((left + above) / 2);
      } else if (filter === 4) {
        predictor = paeth(left, above, upperLeft);
      } else if (filter !== 0) {
        throw new Error(`Unsupported PNG filter ${filter}: ${filePath}`);
      }
      row[i] = (raw + predictor) & 0xff;
    }
    previous = row;
  }
  return { width, height, pixels };
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuffer = Buffer.from(type, "ascii");
  const chunk = Buffer.alloc(data.length + 12);
  chunk.writeUInt32BE(data.length, 0);
  typeBuffer.copy(chunk, 4);
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), data.length + 8);
  return chunk;
}

function encodePng(width, height, pixels) {
  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const offset = y * (stride + 1);
    raw[offset] = 0;
    pixels.copy(raw, offset + 1, y * stride, (y + 1) * stride);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const compressed = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    pngSignature,
    pngChunk("IHDR", header),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

function rotateFrameCounterClockwise(source, destination, frame, x, y) {
  const { width: pageWidth, height: pageHeight, pixels: sourcePixels } = source;
  const { w: outputWidth, h: outputHeight } = frame.frame;
  const packedWidth = outputHeight;
  const packedHeight = outputWidth;
  if (outputWidth + 2 > destination.width) {
    throw new Error(`Rotated frame is too wide for its output page: ${frame.filename}`);
  }
  if (frame.frame.x < 0 || frame.frame.y < 0 ||
      frame.frame.x + packedWidth > pageWidth ||
      frame.frame.y + packedHeight > pageHeight) {
    throw new Error(`Rotated frame is outside its source page: ${frame.filename}`);
  }
  for (let dy = 0; dy < outputHeight; dy++) {
    for (let dx = 0; dx < outputWidth; dx++) {
      const sx = frame.frame.x + packedWidth - 1 - dy;
      const sy = frame.frame.y + dx;
      const from = (sy * pageWidth + sx) * 4;
      const to = ((y + dy) * destination.width + x + dx) * 4;
      sourcePixels.copy(destination.pixels, to, from, from + 4);
    }
  }
}

function repackRotatedFrames(atlasPath) {
  const atlas = JSON.parse(readFileSync(path.join(root, atlasPath), "utf8"));
  const outputTextures = [];
  let moved = 0;
  for (const texture of atlas.textures) {
    const rotatedFrames = texture.frames.filter(frame => frame.rotated);
    if (!rotatedFrames.length) {
      outputTextures.push(texture);
      continue;
    }
    const sourcePath = path.join(root, "assets/images", texture.image);
    const source = decodePng(sourcePath);
    const pageWidth = source.width;
    const packedFrames = [...rotatedFrames].sort((a, b) =>
      b.frame.h - a.frame.h || b.frame.w - a.frame.w
    );
    let x = 1;
    let y = 1;
    let rowHeight = 0;
    for (const frame of packedFrames) {
      if (frame.frame.w + 2 > pageWidth) {
        throw new Error(`Rotated frame is too wide for its output page: ${frame.filename}`);
      }
      if (x + frame.frame.w + 1 > pageWidth) {
        x = 1;
        y += rowHeight + 2;
        rowHeight = 0;
      }
      frame.repackedFrame = { x, y, w: frame.frame.w, h: frame.frame.h };
      x += frame.frame.w + 2;
      rowHeight = Math.max(rowHeight, frame.frame.h);
    }
    const pageHeight = y + rowHeight + 1;
    const destination = {
      width: pageWidth,
      height: pageHeight,
      pixels: Buffer.alloc(pageWidth * pageHeight * 4)
    };
    for (const frame of rotatedFrames) {
      const packed = frame.repackedFrame;
      rotateFrameCounterClockwise(source, destination, frame, packed.x, packed.y);
      frame.frame = packed;
      delete frame.repackedFrame;
      frame.rotated = false;
    }
    const imageName = texture.image.replace(/\.png$/i, "-unrotated.png");
    writeFileSync(
      path.join(root, "assets/images", imageName),
      encodePng(destination.width, destination.height, destination.pixels)
    );
    texture.frames = texture.frames.filter(frame => !rotatedFrames.includes(frame));
    outputTextures.push(texture, {
      image: imageName,
      format: "RGBA8888",
      size: { w: destination.width, h: destination.height },
      scale: 1,
      frames: rotatedFrames
    });
    moved += rotatedFrames.length;
    console.log(`${texture.image}: moved ${rotatedFrames.length} rotated frames to ${imageName}`);
  }
  if (moved) {
    writeFileSync(path.join(root, atlasPath), `${JSON.stringify({ ...atlas, textures: outputTextures })}\n`);
  }
}

for (const atlasPath of atlasPaths) {
  repackRotatedFrames(atlasPath);
}
