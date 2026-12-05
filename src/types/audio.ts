export type AudioFormat =
  | 'FLAC'
  | 'WAV'
  | 'ALAC'
  | 'AIFF'
  | 'MP3'
  | 'AAC'
  | 'OGG'
  | 'SPOTIFY';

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
  sourceType: 'builtin-synth' | 'local-file' | 'spotify-preset';
  objectUrl?: string;
  audioBuffer?: AudioBuffer;
  fileName?: string;
  synthPreset?: SynthPresetId;
  spotifyUri?: string;
}

export interface SavedPlaylist {
  number: number;
  name: string;
  trackIds: string[];
  createdAt: number;
}

export const MAX_SPOTIFY_SLOTS = 12;

export type SpotifyEmbedKind =
  | 'track'
  | 'playlist'
  | 'album'
  | 'artist'
  | 'show'
  | 'episode';

export interface SpotifyStreamSlot {
  slot: number; // 1..12
  label: string;
  spotifyUrl: string;
  spotifyKind: SpotifyEmbedKind | '';
  spotifyId: string;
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
