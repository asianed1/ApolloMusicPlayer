import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  OutputDeviceType,
  PodcastSubscription,
  SavedPlaylist,
  Track,
} from '../types/audio';
import { episodeToTrack, validateSafeMediaUrl } from './mediaFeedService';

export interface NativeAudioOutputInfo {
  id: OutputDeviceType;
  connected: boolean;
  label: string;
}

export interface NativeAudioOutputsSnapshot {
  preferredRouteId: OutputDeviceType;
  outputs: NativeAudioOutputInfo[];
}

export interface NativeSelectAudioOutputResult {
  selectedRouteId: OutputDeviceType;
  connected: boolean;
  label: string;
  actionTaken:
    | 'applied'
    | 'applied_and_panel_opened'
    | 'opened_bluetooth_settings'
    | 'not_connected';
  outputs: NativeAudioOutputInfo[];
}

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
  getAudioOutputs(): Promise<NativeAudioOutputsSnapshot>;
  selectAudioOutput(options: {
    routeId: OutputDeviceType;
  }): Promise<NativeSelectAudioOutputResult>;
  getMediaVolume(): Promise<{ current: number; max: number; ratio: number }>;
  setMediaVolume(options: {
    ratio: number;
    showUi?: boolean;
  }): Promise<{ current: number; max: number; ratio: number }>;
  setPreampDb(options: { preampDb: number }): Promise<{ preampDb: number }>;
  addListener(
    eventName: 'androidAutoConnectionChanged',
    listenerFunc: (data: { connected: boolean }) => void
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    eventName: 'audioOutputsChanged',
    listenerFunc: (data: NativeAudioOutputsSnapshot) => void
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

export async function getNativeAudioOutputs(): Promise<NativeAudioOutputsSnapshot | null> {
  if (!isNativeAndroid()) return null;
  try {
    return await ApolloAuto.getAudioOutputs();
  } catch {
    return null;
  }
}

export async function selectNativeAudioOutput(
  routeId: OutputDeviceType
): Promise<NativeSelectAudioOutputResult | null> {
  if (!isNativeAndroid()) return null;
  try {
    return await ApolloAuto.selectAudioOutput({ routeId });
  } catch {
    return null;
  }
}

export async function subscribeNativeAudioOutputs(
  onChange: (snapshot: NativeAudioOutputsSnapshot) => void
): Promise<() => void> {
  if (!isNativeAndroid()) return () => {};
  let handle: { remove: () => Promise<void> } | null = null;

  try {
    const initial = await ApolloAuto.getAudioOutputs();
    if (initial) onChange(initial);
    handle = await ApolloAuto.addListener('audioOutputsChanged', (snapshot) => {
      if (snapshot) onChange(snapshot);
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

export async function getNativeMediaVolume(): Promise<{
  current: number;
  max: number;
  ratio: number;
} | null> {
  if (!isNativeAndroid()) return null;
  try {
    return await ApolloAuto.getMediaVolume();
  } catch {
    return null;
  }
}

export async function setNativeMediaVolume(
  ratio: number,
  showUi = false
): Promise<{ current: number; max: number; ratio: number } | null> {
  if (!isNativeAndroid()) return null;
  try {
    return await ApolloAuto.setMediaVolume({ ratio, showUi });
  } catch {
    return null;
  }
}

export async function setNativePreampDb(preampDb: number): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await ApolloAuto.setPreampDb({ preampDb });
  } catch {
    // ignore
  }
}


