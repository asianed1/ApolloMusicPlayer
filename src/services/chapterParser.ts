import { AudioFormat, ChapterMarker } from '../types/audio';

export interface ExtractedChapterMetadata {
  durationSec?: number;
  title?: string;
  artist?: string;
  album?: string;
  chapters: ChapterMarker[];
}

interface QuickTimeChapterSampleRef {
  startSec: number;
  endSec?: number;
  offset: number;
  size: number;
}

const MAX_MOOV_BYTES = 16 * 1024 * 1024;
const MAX_ID3_BYTES = 2 * 1024 * 1024;

function readAscii(view: DataView, start: number, len: number): string {
  let out = '';
  const end = Math.min(view.byteLength, start + len);
  for (let i = start; i < end; i++) {
    out += String.fromCharCode(view.getUint8(i));
  }
  return out;
}

function decodeUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes).replace(/\0+$/, '').trim();
  } catch {
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i] !== 0) out += String.fromCharCode(bytes[i]);
    }
    return out.trim();
  }
}

function decodeUtf16(bytes: Uint8Array, littleEndian: boolean): string {
  try {
    return new TextDecoder(littleEndian ? 'utf-16le' : 'utf-16be', { fatal: false })
      .decode(bytes)
      .replace(/\0+$/, '')
      .trim();
  } catch {
    return decodeUtf8(bytes);
  }
}

function readUint64AsNumber(view: DataView, offset: number): number {
  const hi = view.getUint32(offset, false);
  const lo = view.getUint32(offset + 4, false);
  return hi * 4294967296 + lo;
}

function iterMp4Boxes(
  view: DataView,
  start: number,
  end: number,
  visitor: (type: string, contentStart: number, boxEnd: number) => void
) {
  let pos = start;
  const safeEnd = Math.min(end, view.byteLength);
  while (pos + 8 <= safeEnd) {
    let size = view.getUint32(pos, false);
    const type = readAscii(view, pos + 4, 4);
    let headerLen = 8;

    if (size === 1) {
      if (pos + 16 > safeEnd) break;
      size = readUint64AsNumber(view, pos + 8);
      headerLen = 16;
    } else if (size === 0) {
      size = safeEnd - pos;
    }

    if (size < headerLen || pos + size > safeEnd) break;
    visitor(type, pos + headerLen, pos + size);
    pos += size;
  }
}

function parseNeroChplBox(view: DataView, start: number, end: number): ChapterMarker[] {
  if (start + 5 > end) return [];
  const version = view.getUint8(start);

  const tryParseAtCountOffset = (countOffset: number, countWidth: 1 | 4): ChapterMarker[] => {
    if (countOffset + countWidth > end) return [];
    const count =
      countWidth === 1 ? view.getUint8(countOffset) : view.getUint32(countOffset, false);
    if (count === 0 || count > 1000) return [];

    let cursor = countOffset + countWidth;
    const raw: Array<{ startSec: number; title: string }> = [];
    for (let i = 0; i < count; i++) {
      if (cursor + 9 > end) return [];
      const start100ns = readUint64AsNumber(view, cursor);
      const startSec = Math.max(0, start100ns / 10_000_000);
      const titleLen = view.getUint8(cursor + 8);
      cursor += 9;
      if (cursor + titleLen > end) return [];
      const titleBytes = new Uint8Array(view.buffer, view.byteOffset + cursor, titleLen);
      const title = decodeUtf8(titleBytes) || `Chapter ${i + 1}`;
      cursor += titleLen;
      if (!Number.isFinite(startSec) || startSec > 3600 * 100) return [];
      raw.push({ startSec, title });
    }

    return raw.map((ch, idx) => ({
      id: `ch-${idx + 1}`,
      title: ch.title,
      startSec: Math.round(ch.startSec * 10) / 10,
      endSec:
        idx + 1 < raw.length ? Math.round(raw[idx + 1].startSec * 10) / 10 : undefined,
    }));
  };

  if (version === 0) {
    return tryParseAtCountOffset(start + 4, 1);
  }
  // Nero v1 typically has 4 reserved bytes after flags, then 1-byte count
  const v1 = tryParseAtCountOffset(start + 8, 1);
  if (v1.length > 0) return v1;
  return tryParseAtCountOffset(start + 4, 4);
}

function parseIlstBox(
  view: DataView,
  start: number,
  end: number,
  out: { title?: string; artist?: string; album?: string }
) {
  iterMp4Boxes(view, start, end, (atomType, atomStart, atomEnd) => {
    iterMp4Boxes(view, atomStart, atomEnd, (innerType, innerStart, innerEnd) => {
      if (innerType !== 'data' || innerStart + 8 > innerEnd) return;
      const dataType = view.getUint32(innerStart, false);
      if (dataType !== 1 && dataType !== 0) return;
      const bytes = new Uint8Array(
        view.buffer,
        view.byteOffset + innerStart + 8,
        innerEnd - (innerStart + 8)
      );
      const text = decodeUtf8(bytes);
      if (!text) return;
      if (atomType === '\u00a9nam' && !out.title) out.title = text;
      else if (atomType === '\u00a9ART' && !out.artist) out.artist = text;
      else if (atomType === '\u00a9alb' && !out.album) out.album = text;
    });
  });
}

function parseTextChapterTrack(
  view: DataView,
  trakStart: number,
  trakEnd: number
): QuickTimeChapterSampleRef[] {
  let handlerType = '';
  let timescale = 1000;
  const durations: Array<{ count: number; delta: number }> = [];
  const sizes: number[] = [];
  const offsets: number[] = [];

  const parseStbl = (stblStart: number, stblEnd: number) => {
    iterMp4Boxes(view, stblStart, stblEnd, (type, s, e) => {
      if (type === 'stts' && s + 8 <= e) {
        const entryCount = view.getUint32(s + 4, false);
        let p = s + 8;
        for (let i = 0; i < entryCount && p + 8 <= e; i++) {
          durations.push({
            count: view.getUint32(p, false),
            delta: view.getUint32(p + 4, false),
          });
          p += 8;
        }
      } else if (type === 'stsz' && s + 12 <= e) {
        const sampleSize = view.getUint32(s + 4, false);
        const sampleCount = view.getUint32(s + 8, false);
        if (sampleSize > 0) {
          for (let i = 0; i < Math.min(sampleCount, 1000); i++) {
            sizes.push(sampleSize);
          }
        } else {
          let p = s + 12;
          for (let i = 0; i < sampleCount && p + 4 <= e && i < 1000; i++) {
            sizes.push(view.getUint32(p, false));
            p += 4;
          }
        }
      } else if (type === 'stco' && s + 8 <= e) {
        const count = view.getUint32(s + 4, false);
        let p = s + 8;
        for (let i = 0; i < count && p + 4 <= e && i < 1000; i++) {
          offsets.push(view.getUint32(p, false));
          p += 4;
        }
      } else if (type === 'co64' && s + 8 <= e) {
        const count = view.getUint32(s + 4, false);
        let p = s + 8;
        for (let i = 0; i < count && p + 8 <= e && i < 1000; i++) {
          offsets.push(readUint64AsNumber(view, p));
          p += 8;
        }
      }
    });
  };

  iterMp4Boxes(view, trakStart, trakEnd, (type, s, e) => {
    if (type !== 'mdia') return;
    iterMp4Boxes(view, s, e, (mType, ms, me) => {
      if (mType === 'mdhd' && ms + 20 <= me) {
        const ver = view.getUint8(ms);
        if (ver === 1 && ms + 28 <= me) {
          timescale = view.getUint32(ms + 20, false) || 1000;
        } else if (ms + 16 <= me) {
          timescale = view.getUint32(ms + 12, false) || 1000;
        }
      } else if (mType === 'hdlr' && ms + 12 <= me) {
        handlerType = readAscii(view, ms + 8, 4);
      } else if (mType === 'minf') {
        iterMp4Boxes(view, ms, me, (miType, mis, mie) => {
          if (miType === 'stbl') parseStbl(mis, mie);
        });
      }
    });
  });

  if (handlerType !== 'text' && handlerType !== 'sbtl') return [];
  if (offsets.length === 0 || durations.length === 0) return [];

  const expandedDeltas: number[] = [];
  for (const entry of durations) {
    for (let i = 0; i < entry.count && expandedDeltas.length < 1000; i++) {
      expandedDeltas.push(entry.delta);
    }
  }

  const count = Math.min(offsets.length, expandedDeltas.length, sizes.length || offsets.length);
  const refs: QuickTimeChapterSampleRef[] = [];
  let accumTicks = 0;
  for (let i = 0; i < count; i++) {
    const startSec = accumTicks / timescale;
    accumTicks += expandedDeltas[i] ?? 0;
    const endSec = accumTicks / timescale;
    refs.push({
      startSec: Math.round(startSec * 10) / 10,
      endSec: Math.round(endSec * 10) / 10,
      offset: offsets[i],
      size: sizes[i] ?? 256,
    });
  }
  return refs;
}

export function parseMp4MoovInternal(moovBuffer: ArrayBuffer): {
  meta: ExtractedChapterMetadata;
  qtChapterRefs: QuickTimeChapterSampleRef[];
} {
  const view = new DataView(moovBuffer);
  const meta: ExtractedChapterMetadata = { chapters: [] };
  let qtChapterRefs: QuickTimeChapterSampleRef[] = [];

  const walkMoovContent = (start: number, end: number) => {
    iterMp4Boxes(view, start, end, (type, s, e) => {
      if (type === 'mvhd' && s + 20 <= e) {
        const ver = view.getUint8(s);
        if (ver === 1 && s + 32 <= e) {
          const ts = view.getUint32(s + 20, false);
          const dur = readUint64AsNumber(view, s + 24);
          if (ts > 0 && dur > 0) meta.durationSec = Math.max(1, Math.round(dur / ts));
        } else if (s + 20 <= e) {
          const ts = view.getUint32(s + 12, false);
          const dur = view.getUint32(s + 16, false);
          if (ts > 0 && dur > 0) meta.durationSec = Math.max(1, Math.round(dur / ts));
        }
      } else if (type === 'udta') {
        iterMp4Boxes(view, s, e, (uType, us, ue) => {
          if (uType === 'chpl') {
            const parsed = parseNeroChplBox(view, us, ue);
            if (parsed.length > 0) meta.chapters = parsed;
          } else if (uType === 'meta' && us + 4 < ue) {
            iterMp4Boxes(view, us + 4, ue, (mType, ms, me) => {
              if (mType === 'ilst') parseIlstBox(view, ms, me, meta);
            });
          }
        });
      } else if (type === 'meta' && s + 4 < e) {
        iterMp4Boxes(view, s + 4, e, (mType, ms, me) => {
          if (mType === 'ilst') parseIlstBox(view, ms, me, meta);
        });
      } else if (type === 'trak' && qtChapterRefs.length === 0) {
        const refs = parseTextChapterTrack(view, s, e);
        if (refs.length > 0) qtChapterRefs = refs;
      }
    });
  };

  if (view.byteLength >= 8 && readAscii(view, 4, 4) === 'moov') {
    const outerSize = view.getUint32(0, false);
    walkMoovContent(8, Math.min(view.byteLength, outerSize || view.byteLength));
  } else {
    walkMoovContent(0, view.byteLength);
  }

  return { meta, qtChapterRefs };
}

/**
 * Pure synchronous parser for MP4/M4B `moov` atoms (handles Nero `chpl`, `mvhd` duration, and `ilst` metadata).
 */
export function parseMp4MoovChapters(moovBuffer: ArrayBuffer): ExtractedChapterMetadata {
  return parseMp4MoovInternal(moovBuffer).meta;
}

function decodeId3Text(bytes: Uint8Array, encoding: number): string {
  if (bytes.length === 0) return '';
  if (encoding === 0) {
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i] === 0) break;
      out += String.fromCharCode(bytes[i]);
    }
    return out.trim();
  }
  if (encoding === 1) {
    const hasBom =
      bytes.length >= 2 &&
      ((bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff));
    const littleEndian = hasBom ? bytes[0] === 0xff && bytes[1] === 0xfe : true;
    return decodeUtf16(hasBom ? bytes.slice(2) : bytes, littleEndian);
  }
  if (encoding === 2) {
    return decodeUtf16(bytes, false);
  }
  return decodeUtf8(bytes);
}

/**
 * Parses ID3v2.3 / ID3v2.4 `CHAP` chapter frames and `TIT2` / `TPE1` / `TALB` metadata.
 */
export function parseId3Chapters(id3Buffer: ArrayBuffer): ExtractedChapterMetadata {
  const view = new DataView(id3Buffer);
  const result: ExtractedChapterMetadata = { chapters: [] };
  if (view.byteLength < 10 || readAscii(view, 0, 3) !== 'ID3') {
    return result;
  }

  const versionMajor = view.getUint8(3);
  if (versionMajor < 3 || versionMajor > 4) return result;

  const tagSize =
    ((view.getUint8(6) & 0x7f) << 21) |
    ((view.getUint8(7) & 0x7f) << 14) |
    ((view.getUint8(8) & 0x7f) << 7) |
    (view.getUint8(9) & 0x7f);
  const tagEnd = Math.min(view.byteLength, 10 + tagSize);

  const flags = view.getUint8(5);
  let pos = 10;
  // Skip extended header if present
  if ((flags & 0x40) !== 0 && pos + 4 <= tagEnd) {
    const extSize =
      versionMajor === 4
        ? ((view.getUint8(pos) & 0x7f) << 21) |
          ((view.getUint8(pos + 1) & 0x7f) << 14) |
          ((view.getUint8(pos + 2) & 0x7f) << 7) |
          (view.getUint8(pos + 3) & 0x7f)
        : 4 + view.getUint32(pos, false);
    pos += extSize;
  }

  const readFrameSize = (offset: number): number => {
    if (versionMajor === 4) {
      return (
        ((view.getUint8(offset) & 0x7f) << 21) |
        ((view.getUint8(offset + 1) & 0x7f) << 14) |
        ((view.getUint8(offset + 2) & 0x7f) << 7) |
        (view.getUint8(offset + 3) & 0x7f)
      );
    }
    return view.getUint32(offset, false);
  };

  while (pos + 10 <= tagEnd) {
    if (view.getUint8(pos) === 0) break;
    const frameId = readAscii(view, pos, 4);
    const frameSize = readFrameSize(pos + 4);
    if (frameSize <= 0 || pos + 10 + frameSize > tagEnd) break;

    const dataStart = pos + 10;
    const dataEnd = dataStart + frameSize;

    if (frameId === 'TIT2' || frameId === 'TPE1' || frameId === 'TALB') {
      const enc = view.getUint8(dataStart);
      const rawBytes = new Uint8Array(
        view.buffer,
        view.byteOffset + dataStart + 1,
        Math.max(0, frameSize - 1)
      );
      const text = decodeId3Text(rawBytes, enc);
      if (text) {
        if (frameId === 'TIT2') result.title = text;
        else if (frameId === 'TPE1') result.artist = text;
        else if (frameId === 'TALB') result.album = text;
      }
    } else if (frameId === 'CHAP') {
      let cPos = dataStart;
      while (cPos < dataEnd && view.getUint8(cPos) !== 0) cPos++;
      cPos++; // skip null terminator
      if (cPos + 16 <= dataEnd) {
        const startMs = view.getUint32(cPos, false);
        const endMs = view.getUint32(cPos + 4, false);
        cPos += 16;

        let chapterTitle = `Chapter ${result.chapters.length + 1}`;
        while (cPos + 10 <= dataEnd) {
          const subId = readAscii(view, cPos, 4);
          const subSize = readFrameSize(cPos + 4);
          if (subSize <= 0 || cPos + 10 + subSize > dataEnd) break;
          if (subId === 'TIT2' && subSize > 1) {
            const subEnc = view.getUint8(cPos + 10);
            const subBytes = new Uint8Array(
              view.buffer,
              view.byteOffset + cPos + 11,
              subSize - 1
            );
            const decoded = decodeId3Text(subBytes, subEnc);
            if (decoded) chapterTitle = decoded;
            break;
          }
          cPos += 10 + subSize;
        }

        result.chapters.push({
          id: `ch-${result.chapters.length + 1}`,
          title: chapterTitle,
          startSec: Math.round((startMs / 1000) * 10) / 10,
          endSec:
            endMs !== 0xffffffff && endMs >= startMs
              ? Math.round((endMs / 1000) * 10) / 10
              : undefined,
        });
      }
    }

    pos = dataEnd;
  }

  result.chapters.sort((a, b) => a.startSec - b.startSec);
  return result;
}

/**
 * Extracts chapters and container metadata from large local audio files via windowed `file.slice` reads
 * so multi-hour .m4b or .mp3 audiobooks never exhaust mobile RAM.
 */
export async function extractChaptersAndMetadataFromFile(
  file: File,
  format: AudioFormat
): Promise<ExtractedChapterMetadata> {
  try {
    const isMp4Container =
      format === 'M4B' ||
      format === 'ALAC' ||
      format === 'AAC' ||
      file.name.toLowerCase().endsWith('.m4a') ||
      file.name.toLowerCase().endsWith('.m4b');

    if (isMp4Container) {
      let offset = 0;
      let moovOffset = -1;
      let moovSize = 0;

      // Scan top-level atoms in O(number of atoms) skipping huge `mdat` payloads
      for (let step = 0; step < 64 && offset + 8 <= file.size; step++) {
        const hdrBuf = await file.slice(offset, Math.min(file.size, offset + 16)).arrayBuffer();
        const hdr = new DataView(hdrBuf);
        if (hdr.byteLength < 8) break;
        let boxSize = hdr.getUint32(0, false);
        const boxType = readAscii(hdr, 4, 4);
        let hdrLen = 8;

        if (boxSize === 1 && hdr.byteLength >= 16) {
          boxSize = readUint64AsNumber(hdr, 8);
          hdrLen = 16;
        } else if (boxSize === 0) {
          boxSize = file.size - offset;
        }

        if (boxSize < hdrLen) break;
        if (boxType === 'moov') {
          moovOffset = offset;
          moovSize = boxSize;
          break;
        }
        offset += boxSize;
      }

      if (moovOffset >= 0 && moovSize > 8 && moovSize <= MAX_MOOV_BYTES) {
        const moovBuf = await file.slice(moovOffset, moovOffset + moovSize).arrayBuffer();
        const { meta, qtChapterRefs } = parseMp4MoovInternal(moovBuf);

        if (meta.chapters.length === 0 && qtChapterRefs.length > 0) {
          const qtChapters: ChapterMarker[] = [];
          for (let i = 0; i < qtChapterRefs.length; i++) {
            const ref = qtChapterRefs[i];
            if (ref.size <= 0 || ref.size > 1024 || ref.offset + ref.size > file.size) continue;
            const sampleBuf = await file.slice(ref.offset, ref.offset + ref.size).arrayBuffer();
            const sampleView = new DataView(sampleBuf);
            let title = '';
            if (sampleView.byteLength >= 2) {
              const textLen = sampleView.getUint16(0, false);
              if (textLen > 0 && 2 + textLen <= sampleView.byteLength) {
                title = decodeUtf8(new Uint8Array(sampleBuf, 2, textLen));
              }
            }
            if (!title) {
              title = decodeUtf8(new Uint8Array(sampleBuf)).replace(/[^\x20-\x7E\u00A0-\uFFFF]/g, '').trim();
            }
            qtChapters.push({
              id: `ch-${i + 1}`,
              title: title || `Chapter ${i + 1}`,
              startSec: ref.startSec,
              endSec: ref.endSec,
            });
          }
          if (qtChapters.length > 0) meta.chapters = qtChapters;
        }

        return meta;
      }
    }

    if (format === 'MP3' && file.size >= 10) {
      const id3HdrBuf = await file.slice(0, 10).arrayBuffer();
      const hdrView = new DataView(id3HdrBuf);
      if (readAscii(hdrView, 0, 3) === 'ID3') {
        const tagSize =
          ((hdrView.getUint8(6) & 0x7f) << 21) |
          ((hdrView.getUint8(7) & 0x7f) << 14) |
          ((hdrView.getUint8(8) & 0x7f) << 7) |
          (hdrView.getUint8(9) & 0x7f);
        const readEnd = Math.min(file.size, 10 + Math.min(tagSize, MAX_ID3_BYTES));
        const id3Buf = await file.slice(0, readEnd).arrayBuffer();
        return parseId3Chapters(id3Buf);
      }
    }
  } catch {
    // Gracefully fall back to filename metadata when file lacks chapter tables
  }

  return { chapters: [] };
}
