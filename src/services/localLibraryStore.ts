import {
  Bookmark,
  ChapterMarker,
  MediaCategory,
  PodcastSubscription,
  Track,
} from '../types/audio';

const DB_NAME = 'apollo_music_player_db';
const DB_VERSION = 1;
const STORE_NAME = 'local_tracks';

const STORAGE_RESUME_KEY = 'apollo_resume_positions_v1';
const STORAGE_BOOKMARKS_KEY = 'apollo_bookmarks_v1';
const STORAGE_SPEED_KEY = 'apollo_playback_speed_v1';
const STORAGE_PODCASTS_KEY = 'apollo_podcast_feeds_v1';
const STORAGE_RADIO_KEY = 'apollo_radio_stations_v1';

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
  mediaCategory?: MediaCategory;
  chapters?: ChapterMarker[];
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
    mediaCategory: track.mediaCategory ?? 'music',
    chapters: track.chapters,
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

export async function updateLocalTrackMetadataInDb(track: Track): Promise<void> {
  const db = await openLibraryDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(track.id);
      getReq.onsuccess = () => {
        const existing = getReq.result as StoredLocalTrackRecord | undefined;
        if (existing) {
          store.put({
            ...existing,
            title: track.title,
            artist: track.artist,
            album: track.album,
            genre: track.genre,
            mediaCategory: track.mediaCategory ?? existing.mediaCategory ?? 'music',
            chapters: track.chapters ?? existing.chapters,
          });
        }
      };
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
            mediaCategory: rec.mediaCategory ?? (rec.format === 'M4B' ? 'audiobook' : 'music'),
            chapters: rec.chapters,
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

export function loadResumePositions(): Record<string, number> {
  try {
    const raw = localStorage.getItem(STORAGE_RESUME_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, number>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveResumePositions(positions: Record<string, number>): void {
  try {
    localStorage.setItem(STORAGE_RESUME_KEY, JSON.stringify(positions));
  } catch {
    // ignore storage quota errors
  }
}

export function loadBookmarks(): Bookmark[] {
  try {
    const raw = localStorage.getItem(STORAGE_BOOKMARKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Bookmark[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveBookmarks(bookmarks: Bookmark[]): void {
  try {
    localStorage.setItem(STORAGE_BOOKMARKS_KEY, JSON.stringify(bookmarks));
  } catch {
    // ignore
  }
}

export function loadPlaybackSpeed(): number {
  try {
    const raw = localStorage.getItem(STORAGE_SPEED_KEY);
    const num = raw ? Number(raw) : 1;
    if (Number.isFinite(num) && num >= 0.75 && num <= 2.5) return num;
    return 1;
  } catch {
    return 1;
  }
}

export function savePlaybackSpeed(speed: number): void {
  try {
    localStorage.setItem(STORAGE_SPEED_KEY, String(speed));
  } catch {
    // ignore
  }
}

export function loadPodcastSubscriptions(): PodcastSubscription[] {
  try {
    const raw = localStorage.getItem(STORAGE_PODCASTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PodcastSubscription[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function savePodcastSubscriptions(feeds: PodcastSubscription[]): void {
  try {
    localStorage.setItem(STORAGE_PODCASTS_KEY, JSON.stringify(feeds));
  } catch {
    // ignore
  }
}

export function loadRadioStations(): Track[] {
  try {
    const raw = localStorage.getItem(STORAGE_RADIO_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Track[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveRadioStations(stations: Track[]): void {
  try {
    localStorage.setItem(STORAGE_RADIO_KEY, JSON.stringify(stations));
  } catch {
    // ignore
  }
}
