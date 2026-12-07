import { AudioFormat, MediaCategory, Track } from '../types/audio';
import { extractChaptersAndMetadataFromFile } from './chapterParser';

interface ParsedHeaderInfo {
  format: AudioFormat;
  codec: string;
  sampleRate: number;
  bitDepth: number;
  bitrateKbps?: number;
}

const STREAMABLE_THRESHOLD_BYTES = 12 * 1024 * 1024; // 12 MB threshold to prevent Android OOM on decodeAudioData

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length && offset + i < view.byteLength; i++) {
    out += String.fromCharCode(view.getUint8(offset + i));
  }
  return out;
}

function parseIeeeExtended80(view: DataView, offset: number): number {
  const expon = ((view.getUint8(offset) & 0x7f) << 8) | view.getUint8(offset + 1);
  const hiMant = view.getUint32(offset + 2, false);
  const loMant = view.getUint32(offset + 6, false);
  if (expon === 0 && hiMant === 0 && loMant === 0) return 44100;
  const f = hiMant * Math.pow(2, expon - 16383 - 31) + loMant * Math.pow(2, expon - 16383 - 63);
  return Math.round(f) || 44100;
}

export function decodeAiffToAudioBuffer(
  arrayBuffer: ArrayBuffer,
  ctx: AudioContext
): { buffer: AudioBuffer; sampleRate: number; bitDepth: number } | null {
  try {
    const view = new DataView(arrayBuffer);
    if (readAscii(view, 0, 4) !== 'FORM') return null;
    const formType = readAscii(view, 8, 4);
    if (formType !== 'AIFF' && formType !== 'AIFC') return null;

    let offset = 12;
    let channels = 2;
    let numSampleFrames = 0;
    let bitDepth = 16;
    let sampleRate = 44100;
    let littleEndian = false;
    let ssndOffset = -1;
    let ssndSize = 0;

    while (offset + 8 <= view.byteLength) {
      const chunkId = readAscii(view, offset, 4);
      const chunkSize = view.getUint32(offset + 4, false);
      const dataStart = offset + 8;

      if (chunkId === 'COMM' && chunkSize >= 18) {
        channels = view.getInt16(dataStart, false);
        numSampleFrames = view.getUint32(dataStart + 2, false);
        bitDepth = view.getInt16(dataStart + 6, false);
        sampleRate = parseIeeeExtended80(view, dataStart + 8);
        if (formType === 'AIFC' && chunkSize >= 22) {
          const compType = readAscii(view, dataStart + 18, 4);
          if (compType === 'sowt') littleEndian = true;
        }
      } else if (chunkId === 'SSND' && chunkSize >= 8) {
        const innerOffset = view.getUint32(dataStart, false);
        ssndOffset = dataStart + 8 + innerOffset;
        ssndSize = chunkSize - 8 - innerOffset;
      }

      offset = dataStart + chunkSize + (chunkSize % 2);
    }

    if (ssndOffset < 0 || numSampleFrames <= 0 || channels <= 0) return null;

    const bytesPerSample = Math.max(1, Math.floor(bitDepth / 8));
    const frameCount = Math.min(
      numSampleFrames,
      Math.floor(ssndSize / (channels * bytesPerSample))
    );
    if (frameCount <= 0) return null;

    const audioBuffer = ctx.createBuffer(channels, frameCount, sampleRate);
    for (let ch = 0; ch < channels; ch++) {
      const channelData = audioBuffer.getChannelData(ch);
      for (let i = 0; i < frameCount; i++) {
        const samplePos = ssndOffset + (i * channels + ch) * bytesPerSample;
        if (samplePos + bytesPerSample > view.byteLength) break;
        if (bitDepth === 16) {
          channelData[i] = view.getInt16(samplePos, littleEndian) / 32768;
        } else if (bitDepth === 24) {
          const b0 = view.getUint8(samplePos);
          const b1 = view.getUint8(samplePos + 1);
          const b2 = view.getUint8(samplePos + 2);
          let val = littleEndian ? (b2 << 16) | (b1 << 8) | b0 : (b0 << 16) | (b1 << 8) | b2;
          if (val & 0x800000) val |= ~0xffffff;
          channelData[i] = val / 8388608;
        } else if (bitDepth === 8) {
          channelData[i] = view.getInt8(samplePos) / 128;
        } else {
          channelData[i] = view.getInt32(samplePos, littleEndian) / 2147483648;
        }
      }
    }

    return { buffer: audioBuffer, sampleRate, bitDepth };
  } catch {
    return null;
  }
}

export function detectFormatFromExtension(filename: string, mimeType: string): AudioFormat {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.m4b') || mimeType.includes('m4b')) return 'M4B';
  if (lower.endsWith('.flac') || mimeType.includes('flac')) return 'FLAC';
  if (lower.endsWith('.wav') || mimeType.includes('wav')) return 'WAV';
  if (lower.endsWith('.alac') || lower.endsWith('.m4a')) return 'ALAC';
  if (lower.endsWith('.aiff') || lower.endsWith('.aif') || mimeType.includes('aiff')) return 'AIFF';
  if (lower.endsWith('.aac') || mimeType.includes('aac')) return 'AAC';
  if (lower.endsWith('.ogg') || lower.endsWith('.opus') || mimeType.includes('ogg')) return 'OGG';
  return 'MP3';
}

export function getCodecDescriptor(format: AudioFormat): {
  codec: string;
  defaultSampleRate: number;
  defaultBitDepth: number;
} {
  switch (format) {
    case 'M4B':
      return { codec: 'M4B Chaptered Audiobook (AAC/MP4)', defaultSampleRate: 44100, defaultBitDepth: 16 };
    case 'FLAC':
      return { codec: 'FLAC Lossless', defaultSampleRate: 96000, defaultBitDepth: 24 };
    case 'WAV':
      return { codec: 'Uncompressed PCM (WAV)', defaultSampleRate: 48000, defaultBitDepth: 24 };
    case 'ALAC':
      return { codec: 'Apple Lossless (ALAC)', defaultSampleRate: 96000, defaultBitDepth: 24 };
    case 'AIFF':
      return { codec: 'Audio Interchange (AIFF PCM)', defaultSampleRate: 48000, defaultBitDepth: 24 };
    case 'AAC':
      return { codec: 'AAC-LC (MPEG-4)', defaultSampleRate: 48000, defaultBitDepth: 16 };
    case 'OGG':
      return { codec: 'Ogg Vorbis / Opus', defaultSampleRate: 48000, defaultBitDepth: 16 };
    case 'MP3':
    default:
      return { codec: 'MPEG-1 Audio Layer III', defaultSampleRate: 44100, defaultBitDepth: 16 };
  }
}

export function parseAudioHeaderMetadata(
  arrayBuffer: ArrayBuffer,
  format: AudioFormat
): ParsedHeaderInfo {
  const defaults = getCodecDescriptor(format);
  const view = new DataView(arrayBuffer);

  if (
    view.byteLength >= 36 &&
    readAscii(view, 0, 4) === 'RIFF' &&
    readAscii(view, 8, 4) === 'WAVE'
  ) {
    const sr = view.getUint32(24, true);
    const bps = view.getUint16(34, true);
    return {
      format: 'WAV',
      codec: 'Uncompressed PCM (WAV)',
      sampleRate: sr || 44100,
      bitDepth: bps || 16,
      bitrateKbps: Math.round(((sr || 44100) * (bps || 16) * 2) / 1000),
    };
  }

  if (view.byteLength >= 42 && readAscii(view, 0, 4) === 'fLaC') {
    const b18 = view.getUint8(18);
    const b19 = view.getUint8(19);
    const b20 = view.getUint8(20);
    const sr = (b18 << 12) | (b19 << 4) | (b20 >> 4);
    const bps = (((b20 & 0x01) << 4) | (view.getUint8(21) >> 4)) + 1;
    return {
      format: 'FLAC',
      codec: 'FLAC Lossless',
      sampleRate: sr || 44100,
      bitDepth: bps || 16,
    };
  }

  return {
    format,
    codec: defaults.codec,
    sampleRate: defaults.defaultSampleRate,
    bitDepth: defaults.defaultBitDepth,
  };
}

export async function decodeAiffFromObjectUrl(
  objectUrl: string,
  audioCtx: AudioContext
): Promise<AudioBuffer | null> {
  try {
    const res = await fetch(objectUrl);
    const arrayBuffer = await res.arrayBuffer();
    const decoded = decodeAiffToAudioBuffer(arrayBuffer, audioCtx);
    return decoded ? decoded.buffer : null;
  } catch {
    return null;
  }
}

export async function inspectAndImportAudioFile(
  file: File,
  audioCtx: AudioContext | null,
  preferredCategory?: MediaCategory
): Promise<Track> {
  const format = detectFormatFromExtension(file.name, file.type);
  const headSlice = await file.slice(0, Math.min(file.size, 65536)).arrayBuffer();
  const parsed = parseAudioHeaderMetadata(headSlice, format);
  const extracted = await extractChaptersAndMetadataFromFile(file, format);

  let decodedBuffer: AudioBuffer | undefined;
  let durationSec = extracted.durationSec ?? 180;
  const objectUrl = URL.createObjectURL(file);

  if (format === 'AIFF' && audioCtx) {
    const fullBuffer = await file.arrayBuffer();
    const aiff = decodeAiffToAudioBuffer(fullBuffer, audioCtx);
    if (aiff) {
      decodedBuffer = aiff.buffer;
      parsed.sampleRate = aiff.sampleRate;
      parsed.bitDepth = aiff.bitDepth;
      parsed.bitrateKbps = Math.round(
        (aiff.sampleRate * aiff.bitDepth * aiff.buffer.numberOfChannels) / 1000
      );
      durationSec = Math.max(1, Math.round(decodedBuffer.duration));
    }
  } else if (
    format !== 'M4B' &&
    file.size <= STREAMABLE_THRESHOLD_BYTES &&
    audioCtx
  ) {
    try {
      const fullBuffer = await file.arrayBuffer();
      decodedBuffer = await audioCtx.decodeAudioData(fullBuffer);
      durationSec = Math.max(1, Math.round(decodedBuffer.duration));
      if (!parsed.bitrateKbps) {
        parsed.bitrateKbps = Math.round((file.size * 8) / (durationSec * 1000));
      }
    } catch {
      durationSec = await probeAudioDuration(objectUrl, extracted.durationSec);
    }
  } else {
    // Stream .m4b audiobooks and large lossless files via HTMLAudioElement to prevent mobile OOM
    durationSec = await probeAudioDuration(objectUrl, extracted.durationSec);
    if (!parsed.bitrateKbps && durationSec > 0) {
      parsed.bitrateKbps = Math.round((file.size * 8) / (durationSec * 1000));
    }
  }

  const cleanName = file.name.replace(/\.[^/.]+$/, '');
  const parts = cleanName.split(/\s*-\s*/);
  const fallbackArtist = parts.length > 1 ? parts[0].trim() : 'Local Library';
  const fallbackTitle =
    parts.length > 1 ? parts.slice(1).join(' - ').trim() : cleanName.trim();

  const resolvedCategory: MediaCategory =
    preferredCategory ??
    (format === 'M4B' || extracted.chapters.length > 0 ? 'audiobook' : 'music');

  const genre =
    resolvedCategory === 'audiobook'
      ? 'Audiobook'
      : resolvedCategory === 'podcast'
        ? 'Podcast'
        : format === 'FLAC' || format === 'ALAC' || format === 'AIFF'
          ? 'Hi-Res Local'
          : 'Local Audio';

  return {
    id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: extracted.title || fallbackTitle,
    artist: extracted.artist || fallbackArtist,
    album:
      extracted.album ||
      (resolvedCategory === 'audiobook' ? 'Audiobook Shelf' : 'Imported Device Audio'),
    genre,
    format: parsed.format,
    codec: parsed.codec,
    sampleRate: parsed.sampleRate,
    bitDepth: parsed.bitDepth,
    bitrateKbps: parsed.bitrateKbps,
    durationSec,
    sourceType: 'local-file',
    mediaCategory: resolvedCategory,
    chapters: extracted.chapters.length > 0 ? extracted.chapters : undefined,
    objectUrl,
    audioBuffer: decodedBuffer,
    fileName: file.name,
  };
}

function probeAudioDuration(objectUrl: string, fallbackSec?: number): Promise<number> {
  return new Promise((resolve) => {
    const audio = new Audio();
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => {
      resolve(
        Number.isFinite(audio.duration) && audio.duration > 0
          ? Math.max(1, Math.round(audio.duration))
          : fallbackSec ?? 180
      );
    };
    audio.onerror = () => resolve(fallbackSec ?? 180);
    audio.src = objectUrl;
  });
}

export function getBrowserCodecSupportMatrix(): Array<{
  format: AudioFormat;
  extension: string;
  codec: string;
  supported: 'Native' | 'DSP Decoded';
}> {
  const probe = typeof document !== 'undefined' ? document.createElement('audio') : null;
  const check = (mime: string) => Boolean(probe && probe.canPlayType(mime) !== '');

  return [
    { format: 'FLAC', extension: '.flac', codec: 'FLAC Lossless', supported: check('audio/flac') ? 'Native' : 'DSP Decoded' },
    { format: 'M4B', extension: '.m4b', codec: 'Audiobook Chapters', supported: check('audio/mp4') ? 'Native' : 'DSP Decoded' },
    { format: 'WAV', extension: '.wav', codec: 'Uncompressed PCM', supported: check('audio/wav') ? 'Native' : 'DSP Decoded' },
    { format: 'ALAC', extension: '.alac / .m4a', codec: 'Apple Lossless', supported: check('audio/mp4; codecs="alac"') ? 'Native' : 'DSP Decoded' },
    { format: 'AIFF', extension: '.aiff', codec: 'PCM Interchange', supported: check('audio/aiff') ? 'Native' : 'DSP Decoded' },
    { format: 'MP3', extension: '.mp3', codec: 'MPEG-1 Layer III', supported: check('audio/mpeg') ? 'Native' : 'DSP Decoded' },
    { format: 'AAC', extension: '.aac', codec: 'AAC-LC', supported: check('audio/aac') ? 'Native' : 'DSP Decoded' },
    { format: 'OGG', extension: '.ogg / .opus', codec: 'Ogg Vorbis / Opus', supported: check('audio/ogg; codecs="vorbis"') ? 'Native' : 'DSP Decoded' },
  ];
}
