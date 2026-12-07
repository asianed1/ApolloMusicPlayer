export type AudioFormat =
  | 'FLAC'
  | 'WAV'
  | 'ALAC'
  | 'AIFF'
  | 'MP3'
  | 'AAC'
  | 'OGG'
  | 'M4B';

export type MediaCategory = 'music' | 'audiobook' | 'podcast' | 'radio';

export interface ChapterMarker {
  id: string;
  title: string;
  startSec: number;
  endSec?: number;
}

export type SynthPresetId =
  | 'mozart_sonata'
  | 'mozart_requiem'
  | 'hotel_california'
  | 'taylor_pop'
  | 'taylor_acoustic'
  | 'jazz_midnight'
  | 'jazz_walking'
  | 'canyon_rock'
  | 'clair_de_lune'
  | 'canyon_strings';

export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  genre: string;
  format: AudioFormat;
  codec: string;
  sampleRate: number;
  bitDepth: number;
  bitrateKbps?: number;
  durationSec: number;
  coverUrl?: string;
  sourceType: 'builtin-synth' | 'local-file' | 'podcast-episode' | 'radio-stream';
  mediaCategory?: MediaCategory;
  objectUrl?: string;
  streamUrl?: string;
  audioBuffer?: AudioBuffer;
  fileName?: string;
  chapters?: ChapterMarker[];
  isLiveStream?: boolean;
  feedId?: string;
  description?: string;
  synthPreset?: SynthPresetId;
}

export interface Bookmark {
  id: string;
  trackId: string;
  title: string;
  positionSec: number;
  createdAt: number;
}

export interface PodcastEpisodeItem {
  id: string;
  title: string;
  audioUrl: string;
  durationSec: number;
  pubDate?: string;
  description?: string;
  coverUrl?: string;
  chapters?: ChapterMarker[];
}

export interface PodcastSubscription {
  id: string;
  title: string;
  author: string;
  feedUrl: string;
  coverUrl?: string;
  description?: string;
  lastUpdated: number;
  episodes: PodcastEpisodeItem[];
}

export type SleepTimerOption = 'off' | '15m' | '30m' | '60m' | 'end_of_track';

export interface SavedPlaylist {
  number: number;
  name: string;
  trackIds: string[];
  createdAt: number;
}

export type OutputDeviceType =
  | 'headphone_jack'
  | 'usb_c'
  | 'bluetooth'
  | 'device_speaker';

export interface OutputRoute {
  id: OutputDeviceType;
  label: string;
  sublabel: string;
  priority: number;
  connected: boolean;
  maxSampleRate: number;
  supportsBitPerfect: boolean;
  sinkId?: string;
}

export type PowerMode = 'auto' | 'hifi_forced' | 'battery_saver';

export interface BatteryState {
  level: number; // 0..100
  charging: boolean;
  supported: boolean;
  simulatedOverride: boolean;
}

export interface PendingConfirmation {
  type: 'erase_playlist';
  playlistNumber: number | null;
  label: string;
}

export interface VoiceLogEntry {
  id: string;
  timestamp: number;
  speaker: 'user' | 'apollo';
  text: string;
  actionSummary?: string;
}
