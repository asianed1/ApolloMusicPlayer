import { OutputRoute, Track } from '../types/audio';

// No pseudo or placeholder local audio files are bundled; users import real audio files from their device.
export const BUILTIN_TRACKS: Track[] = [];

export const DEFAULT_SPOTIFY_PRESETS: Track[] = [];

export const DEFAULT_OUTPUT_ROUTES: OutputRoute[] = [
  {
    id: 'headphone_jack',
    label: '3.5mm Headphone Jack',
    sublabel: 'Analog Direct Wired DAC',
    priority: 1,
    connected: true,
    maxSampleRate: 192000,
    supportsBitPerfect: true,
  },
  {
    id: 'usb_c',
    label: 'USB-C Audio Port',
    sublabel: 'External USB-C Hi-Res DAC',
    priority: 2,
    connected: false,
    maxSampleRate: 384000,
    supportsBitPerfect: true,
  },
  {
    id: 'bluetooth',
    label: 'Bluetooth Audio',
    sublabel: 'LDAC / aptX HD / AAC Wireless',
    priority: 3,
    connected: false,
    maxSampleRate: 96000,
    supportsBitPerfect: false,
  },
  {
    id: 'device_speaker',
    label: 'Android Device Speaker',
    sublabel: 'Internal Stereo Transducers',
    priority: 4,
    connected: true,
    maxSampleRate: 48000,
    supportsBitPerfect: false,
  },
];
