import { Track } from '../types/audio';

const DB_NAME = 'apollo_music_player_db';
const DB_VERSION = 1;
const STORE_NAME = 'local_tracks';

export interface StoredLocalTrackRecord {
  id: string;
  title: string;
  artist: string;
  album: string;
  genre: string;
  format: Track['format'];
  codec: string;
  sampleRate: number;
  bitDepth: number;
  bitrateKbps?: number;
  durationSec: number;
  fileName?: string;
  addedAt: number;
  fileBlob: Blob;
}

function openLibraryDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);

  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveLocalTrackToDb(track: Track, fileBlob: Blob): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      void navigator.storage.persist().catch(() => {});
    }
  } catch {
    // ignore storage persistence request errors
  }

  const db = await openLibraryDb();
  if (!db) return;

  const record: StoredLocalTrackRecord = {
    id: track.id,
    title: track.title,
    artist: track.artist,
    album: track.album,
    genre: track.genre,
    format: track.format,
    codec: track.codec,
    sampleRate: track.sampleRate,
    bitDepth: track.bitDepth,
    bitrateKbps: track.bitrateKbps,
    durationSec: track.durationSec,
    fileName: track.fileName,
    addedAt: Date.now(),
    fileBlob,
  };

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function loadLocalTrackEntriesFromDb(): Promise<
  Array<{ track: Track; fileBlob: Blob }>
> {
  const db = await openLibraryDb();
  if (!db) return [];

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();

      req.onsuccess = () => {
        const records = (req.result as StoredLocalTrackRecord[]) || [];
        records.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
        const entries = records.map((rec) => ({
          track: {
            id: rec.id,
            title: rec.title,
            artist: rec.artist,
            album: rec.album,
            genre: rec.genre,
            format: rec.format,
            codec: rec.codec,
            sampleRate: rec.sampleRate,
            bitDepth: rec.bitDepth,
            bitrateKbps: rec.bitrateKbps,
            durationSec: rec.durationSec,
            fileName: rec.fileName,
            sourceType: 'local-file' as const,
            objectUrl: URL.createObjectURL(rec.fileBlob),
          },
          fileBlob: rec.fileBlob,
        }));
        db.close();
        resolve(entries);
      };

      req.onerror = () => {
        db.close();
        resolve([]);
      };
    } catch {
      db.close();
      resolve([]);
    }
  });
}

export async function loadLocalTracksFromDb(): Promise<Track[]> {
  const entries = await loadLocalTrackEntriesFromDb();
  return entries.map((e) => e.track);
}

export async function deleteLocalTrackFromDb(id: string): Promise<void> {
  const db = await openLibraryDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}
