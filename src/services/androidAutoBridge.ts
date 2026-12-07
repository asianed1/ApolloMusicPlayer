import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  PodcastSubscription,
  SavedPlaylist,
  Track,
} from '../types/audio';
import { episodeToTrack, validateSafeMediaUrl } from './mediaFeedService';

interface ApolloAutoPluginInterface {
  syncTrackFile(options: {
    id: string;
    fileName: string;
    base64Data: string;
  }): Promise<{ synced: boolean; path?: string }>;
  getSyncedTrackIds(): Promise<{ ids: string[] }>;
  deleteTrackFile(options: { id: string }): Promise<void>;
  syncCatalog(options: {
    tracksJson: string;
    playlistsJson: string;
    queueIdsJson: string;
    podcastsJson: string;
    radioJson: string;
    resumePositionsJson: string;
    playbackSpeed: number;
  }): Promise<void>;
  getResumePositions(): Promise<{ positionsJson: string }>;
  getStatus(): Promise<{ connected: boolean }>;
  addListener(
    eventName: 'androidAutoConnectionChanged',
    listenerFunc: (data: { connected: boolean }) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

const ApolloAuto = registerPlugin<ApolloAutoPluginInterface>('ApolloAuto');

export function isNativeAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read audio blob.'));
    reader.readAsDataURL(blob);
  });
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

export async function syncTrackBlobToAndroidAuto(
  track: Track,
  blob: Blob
): Promise<void> {
  if (!isNativeAndroid() || track.sourceType !== 'local-file') return;
  try {
    const base64Data = await blobToBase64(blob);
    await ApolloAuto.syncTrackFile({
      id: track.id,
      fileName: track.fileName || `${track.id}.${track.format.toLowerCase()}`,
      base64Data,
    });
  } catch {
    // Skip gracefully if blob sync fails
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

export async function syncCatalogToAndroidAuto(params: {
  localTracks: Track[];
  savedPlaylists: SavedPlaylist[];
  queueIds: string[];
  podcastSubscriptions: PodcastSubscription[];
  radioStations: Track[];
  resumePositions: Record<string, number>;
  playbackSpeed: number;
}): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    const serializableTracks = params.localTracks.map((t) => ({
      id: t.id,
      title: t.title,
      artist: t.artist,
      album: t.album,
      genre: t.genre,
      format: t.format,
      durationSec: t.durationSec,
      mediaCategory: t.mediaCategory ?? 'music',
      chapters: (t.chapters ?? []).map((c) => ({
        id: c.id,
        title: c.title,
        startSec: c.startSec,
      })),
    }));

    const serializablePlaylists = params.savedPlaylists.map((p) => ({
      number: p.number,
      name: p.name,
      trackIds: p.trackIds,
    }));

    const serializablePodcasts = params.podcastSubscriptions.map((feed) => ({
      id: feed.id,
      title: feed.title,
      author: feed.author,
      coverUrl: validateSafeMediaUrl(feed.coverUrl || '') ?? '',
      episodes: feed.episodes.slice(0, 25).flatMap((ep) => {
        const epTrack = episodeToTrack(feed, ep);
        const safeUrl = validateSafeMediaUrl(ep.audioUrl);
        if (!safeUrl) return [];
        return [
          {
            id: epTrack.id,
            title: ep.title,
            artist: feed.author || feed.title,
            album: feed.title,
            durationSec: ep.durationSec,
            streamUrl: safeUrl,
            coverUrl: validateSafeMediaUrl(ep.coverUrl || feed.coverUrl || '') ?? '',
          },
        ];
      }),
    }));

    const serializableRadio = params.radioStations.flatMap((st) => {
      const safeUrl = validateSafeMediaUrl(st.streamUrl || '');
      if (!safeUrl) return [];
      return [
        {
          id: st.id,
          title: st.title,
          artist: st.artist || 'Live Internet Radio',
          genre: st.genre || 'Internet Radio',
          format: st.format,
          streamUrl: safeUrl,
        },
      ];
    });

    await ApolloAuto.syncCatalog({
      tracksJson: JSON.stringify(serializableTracks),
      playlistsJson: JSON.stringify(serializablePlaylists),
      queueIdsJson: JSON.stringify(params.queueIds),
      podcastsJson: JSON.stringify(serializablePodcasts),
      radioJson: JSON.stringify(serializableRadio),
      resumePositionsJson: JSON.stringify(params.resumePositions),
      playbackSpeed: params.playbackSpeed,
    });
  } catch {
    // ignore native sync error on web preview
  }
}

export async function getResumePositionsFromAndroidAuto(): Promise<Record<string, number> | null> {
  if (!isNativeAndroid()) return null;
  try {
    const res = await ApolloAuto.getResumePositions();
    if (!res?.positionsJson) return null;
    const parsed = JSON.parse(res.positionsJson) as Record<string, number>;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export async function subscribeAndroidAutoStatus(
  onChange: (connected: boolean) => void
): Promise<() => void> {
  if (!isNativeAndroid()) return () => {};
  let handle: { remove: () => Promise<void> } | null = null;

  try {
    const initial = await ApolloAuto.getStatus();
    onChange(Boolean(initial?.connected));
    handle = await ApolloAuto.addListener('androidAutoConnectionChanged', (data) => {
      onChange(Boolean(data?.connected));
    });
  } catch {
    // ignore when plugin isn't mounted
  }

  return () => {
    if (handle) {
      void handle.remove().catch(() => {});
    }
  };
}
