import { Capacitor, registerPlugin } from '@capacitor/core';
import { SavedPlaylist, Track } from '../types/audio';

export interface NativeTrackMeta {
  id: string;
  title: string;
  artist: string;
  album: string;
  genre: string;
  format: string;
  durationSec: number;
  fileName: string;
}

export interface NativeCatalogPayload {
  tracks: NativeTrackMeta[];
  playlists: Array<{
    number: number;
    name: string;
    trackIds: string[];
  }>;
  queueIds: string[];
}

interface ApolloAutoPlugin {
  beginTrackSync(options: NativeTrackMeta): Promise<void>;
  appendTrackChunk(options: { id: string; fileName: string; base64Chunk: string }): Promise<void>;
  deleteTrackFile(options: { id: string }): Promise<void>;
  syncCatalog(options: { catalogJson: string }): Promise<void>;
  getSyncedTrackIds(): Promise<{ ids: string[] }>;
  getAndroidAutoStatus(): Promise<{ connected: boolean }>;
  addListener(
    eventName: 'androidAutoStateChange',
    listenerFunc: (info: { connected: boolean }) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

const ApolloAuto = registerPlugin<ApolloAutoPlugin>('ApolloAuto');

const CHUNK_SIZE_BYTES = 512 * 1024; // 512 KB chunks prevent WebView bridge OOM on large Hi-Res FLAC/WAV

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, Math.min(i + step, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function syncTrackBlobToAndroidAuto(
  track: Track,
  blob: Blob
): Promise<void> {
  if (!isNativeAndroid() || track.sourceType !== 'local-file') return;

  const fileName = track.fileName || `${track.id}.${track.format.toLowerCase()}`;
  const meta: NativeTrackMeta = {
    id: track.id,
    title: track.title,
    artist: track.artist,
    album: track.album,
    genre: track.genre,
    format: track.format,
    durationSec: track.durationSec,
    fileName,
  };

  try {
    await ApolloAuto.beginTrackSync(meta);
    let offset = 0;
    while (offset < blob.size) {
      const slice = blob.slice(offset, offset + CHUNK_SIZE_BYTES);
      const buf = await slice.arrayBuffer();
      const base64Chunk = arrayBufferToBase64(buf);
      await ApolloAuto.appendTrackChunk({
        id: track.id,
        fileName,
        base64Chunk,
      });
      offset += CHUNK_SIZE_BYTES;
    }
  } catch {
    // Graceful no-op if native plugin unavailable
  }
}

export async function deleteNativeTrackFromAndroidAuto(trackId: string): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await ApolloAuto.deleteTrackFile({ id: trackId });
  } catch {
    // ignore
  }
}

export async function getNativeSyncedTrackIds(): Promise<Set<string>> {
  if (!isNativeAndroid()) return new Set();
  try {
    const res = await ApolloAuto.getSyncedTrackIds();
    return new Set(Array.isArray(res?.ids) ? res.ids : []);
  } catch {
    return new Set();
  }
}

export async function syncCatalogToAndroidAuto(
  tracks: Track[],
  playlists: SavedPlaylist[],
  queueIds: string[]
): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    const payload: NativeCatalogPayload = {
      tracks: tracks
        .filter((t) => t.sourceType === 'local-file')
        .map((t) => ({
          id: t.id,
          title: t.title,
          artist: t.artist,
          album: t.album,
          genre: t.genre,
          format: t.format,
          durationSec: t.durationSec,
          fileName: t.fileName || `${t.id}.${t.format.toLowerCase()}`,
        })),
      playlists: playlists.map((p) => ({
        number: p.number,
        name: p.name,
        trackIds: p.trackIds,
      })),
      queueIds,
    };
    await ApolloAuto.syncCatalog({ catalogJson: JSON.stringify(payload) });
  } catch {
    // ignore
  }
}

export async function subscribeAndroidAutoStatus(
  onChange: (connected: boolean) => void
): Promise<() => void> {
  if (!isNativeAndroid()) {
    onChange(false);
    return () => {};
  }

  let removeHandle: (() => Promise<void>) | null = null;
  try {
    const initial = await ApolloAuto.getAndroidAutoStatus();
    onChange(Boolean(initial?.connected));
    const handle = await ApolloAuto.addListener('androidAutoStateChange', (ev) => {
      onChange(Boolean(ev?.connected));
    });
    removeHandle = handle.remove;
  } catch {
    onChange(false);
  }

  return () => {
    if (removeHandle) {
      void removeHandle().catch(() => {});
    }
  };
}
