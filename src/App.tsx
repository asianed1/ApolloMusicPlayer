import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Disc3,
  Headphones,
  ListMusic,
  Mic,
  MicOff,
  Pause,
  Play,
  Plus,
  Save,
  SkipBack,
  SkipForward,
  Sliders,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import { HardwareRoutingPanel } from './components/HardwareRoutingPanel';
import { LibraryAndPlaylists } from './components/LibraryAndPlaylists';
import { SpectrumVisualizer } from './components/SpectrumVisualizer';
import {
  createDefaultSpotifySlots,
  parseSpotifyUrl,
  SpotifyPresetPlayer,
} from './components/SpotifyPresetPlayer';
import { VoiceConsole } from './components/VoiceConsole';
import { BUILTIN_TRACKS, DEFAULT_OUTPUT_ROUTES } from './data/library';
import { audioEngine, EqBands } from './services/audioEngine';
import {
  deleteNativeTrackFromAndroidAuto,
  getNativeSyncedTrackIds,
  isNativeAndroid,
  subscribeAndroidAutoStatus,
  syncCatalogToAndroidAuto,
  syncTrackBlobToAndroidAuto,
} from './services/androidAutoBridge';
import { inspectAndImportAudioFile } from './services/codecEngine';
import {
  deleteLocalTrackFromDb,
  loadLocalTrackEntriesFromDb,
  saveLocalTrackToDb,
} from './services/localLibraryStore';
import {
  probeBrowserAudioOutputs,
  reorderRoutePriority,
  resolveActiveOutputRoute,
  subscribeBatteryStatus,
} from './services/hardwareService';
import {
  findPlaylistStartingAtSong,
  matchTrackByQuery,
  parseVoiceAlternatives,
  parseVoiceCommand,
  residentTts,
} from './services/voiceEngine';
import {
  BatteryState,
  MAX_SPOTIFY_SLOTS,
  OutputDeviceType,
  OutputRoute,
  PendingConfirmation,
  PowerMode,
  SavedPlaylist,
  SpotifyEmbedKind,
  SpotifyStreamSlot,
  Track,
  VoiceLogEntry,
} from './types/audio';

type NavTab = 'player' | 'library' | 'playlists' | 'audio';

interface BrowserSpeechRecognition extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  lang: string;
  onresult: ((event: SpeechRecognitionResultEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface SpeechRecognitionAlternative {
  transcript: string;
  confidence?: number;
}

interface SpeechRecognitionResultItem {
  isFinal: boolean;
  length: number;
  [altIndex: number]: SpeechRecognitionAlternative | undefined;
}

interface SpeechRecognitionResultEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultItem;
  };
}

const STORAGE_PLAYLISTS_KEY = 'apollo_saved_playlists_v1';
const STORAGE_SPOTIFY_SLOTS_KEY = 'apollo_spotify_slots_v1';
const LEGACY_SPOTIFY_V2_KEY = 'apollo_spotify_presets_v2';
const LEGACY_SPOTIFY_KEY = 'apollo_spotify_presets_v1';
const REMOVED_LEGACY_SPOTIFY_IDS = new Set([
  'sp-hotel-california',
  'sp-cruel-summer',
  'sp-mozart-lacrimosa',
]);
const STORAGE_QUEUE_KEY = 'apollo_active_queue_v1';
const VOICE_PAUSE_BUFFER_MS = 1400;

function formatTime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('player');

  const selectNavTab = useCallback((tab: NavTab) => {
    setActiveTab(tab);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, []);

  // Audio Library (local device files via IndexedDB) & 12 fixed Spotify Stream Slots (not queue-adjustable)
  const [localTracks, setLocalTracks] = useState<Track[]>(BUILTIN_TRACKS);
  const [spotifySlots, setSpotifySlots] = useState<SpotifyStreamSlot[]>(() => {
    const defaults = createDefaultSpotifySlots();
    try {
      const rawSlots = localStorage.getItem(STORAGE_SPOTIFY_SLOTS_KEY);
      if (rawSlots) {
        const parsed = JSON.parse(rawSlots) as Partial<SpotifyStreamSlot>[];
        if (Array.isArray(parsed)) {
          return defaults.map((def) => {
            const match = parsed.find((s) => s.slot === def.slot);
            if (!match || !match.spotifyUrl) return def;
            return {
              slot: def.slot,
              label: match.label ?? '',
              spotifyUrl: match.spotifyUrl ?? '',
              spotifyKind: match.spotifyKind ?? '',
              spotifyId: match.spotifyId ?? '',
            };
          });
        }
      }
      // Migrate any custom user-saved Spotify presets from earlier versions into slots 1..12
      const legacyRaw =
        localStorage.getItem(LEGACY_SPOTIFY_V2_KEY) ||
        localStorage.getItem(LEGACY_SPOTIFY_KEY);
      if (legacyRaw) {
        const parsedLegacy = (JSON.parse(legacyRaw) as Track[]).filter(
          (t) => !REMOVED_LEGACY_SPOTIFY_IDS.has(t.id) && Boolean(t.spotifyUri)
        );
        parsedLegacy.slice(0, MAX_SPOTIFY_SLOTS).forEach((t, idx) => {
          const parsedUrl = parseSpotifyUrl(t.spotifyUri || '');
          if (parsedUrl) {
            defaults[idx] = {
              slot: idx + 1,
              label: t.title || `Spotify #${idx + 1}`,
              spotifyUrl: parsedUrl.canonicalUrl,
              spotifyKind: parsedUrl.kind,
              spotifyId: parsedUrl.id,
            };
          }
        });
      }
    } catch {
      // ignore storage errors
    }
    return defaults;
  });
  const [activeSpotifySlotNumber, setActiveSpotifySlotNumber] = useState<number | null>(
    null
  );

  const fullLibrary = localTracks;

  // Active Queue & Saved Numbered Playlists
  const [queueIds, setQueueIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_QUEUE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as string[];
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return BUILTIN_TRACKS.slice(0, 3).map((t) => t.id);
  });
  const [currentTrackIndex, setCurrentTrackIndex] = useState<number>(0);
  const [activeSavedPlaylistNumber, setActiveSavedPlaylistNumber] = useState<number | null>(null);

  const [savedPlaylists, setSavedPlaylists] = useState<SavedPlaylist[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_PLAYLISTS_KEY);
      if (raw) return JSON.parse(raw) as SavedPlaylist[];
    } catch {
      // ignore
    }
    return [];
  });

  // Playback State
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [volume, setVolume] = useState(0.82);

  // Mic Gate & Voice NLP / Resident TTS
  const [isMicActive, setIsMicActive] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [pendingConfirmation, setPendingConfirmation] =
    useState<PendingConfirmation | null>(null);
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [localVoices, setLocalVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoiceUri, setSelectedVoiceUri] = useState<string | null>(null);
  const [voiceLogs, setVoiceLogs] = useState<VoiceLogEntry[]>([
    {
      id: 'init-1',
      timestamp: Date.now(),
      speaker: 'apollo',
      text: 'Apollo Edge Voice Engine ready. Toggle Mic On to issue commands.',
    },
  ]);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [isAndroidAutoConnected, setIsAndroidAutoConnected] = useState(false);

  // Hardware Output Routing & Power Governance
  const [routes, setRoutes] = useState<OutputRoute[]>(DEFAULT_OUTPUT_ROUTES);
  const [detectedBrowserOutputs, setDetectedBrowserOutputs] = useState<string[]>([]);
  const [battery, setBattery] = useState<BatteryState>({
    level: 86,
    charging: false,
    supported: false,
    simulatedOverride: false,
  });
  const [powerMode, setPowerMode] = useState<PowerMode>('auto');
  const [eq, setEq] = useState<EqBands>({ bass: 0, mid: 0, treble: 0 });

  // Refs for async callbacks & mic gate state
  const pendingResumeRef = useRef(false);
  const pendingTrackRef = useRef<Track | null>(null);
  const activeSpotifySlotRef = useRef<number | null>(null);
  const currentTimeRef = useRef(0);
  const isMicActiveRef = useRef(false);
  const isTtsSpeakingRef = useRef(false);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const utteranceBufferRef = useRef<string[][]>([]);
  const utteranceTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeQueueRef = useRef<Track[]>([]);
  const currentIndexRef = useRef(0);

  const activeQueue = useMemo(
    () =>
      queueIds
        .map((id) => fullLibrary.find((t) => t.id === id))
        .filter((t): t is Track => Boolean(t)),
    [queueIds, fullLibrary]
  );

  const currentTrack = activeQueue[currentTrackIndex] ?? activeQueue[0] ?? null;
  const activeRoute = useMemo(() => resolveActiveOutputRoute(routes), [routes]);

  const hiFiActive = useMemo(() => {
    if (powerMode === 'hifi_forced') return true;
    if (powerMode === 'battery_saver') return false;
    // Auto mode: defaults to Hi-Fi unless battery < 20% and not charging
    return battery.charging || battery.level >= 20;
  }, [powerMode, battery]);

  const speechSupported = useMemo(() => {
    if (typeof window === 'undefined') return false;
    const w = window as unknown as {
      SpeechRecognition?: unknown;
      webkitSpeechRecognition?: unknown;
    };
    return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
  }, []);

  useEffect(() => {
    activeQueueRef.current = activeQueue;
    currentIndexRef.current = currentTrackIndex;
  }, [activeQueue, currentTrackIndex]);

  useEffect(() => {
    currentTimeRef.current = currentTimeSec;
  }, [currentTimeSec]);

  useEffect(() => {
    isMicActiveRef.current = isMicActive;
  }, [isMicActive]);

  useEffect(() => {
    activeSpotifySlotRef.current = activeSpotifySlotNumber;
  }, [activeSpotifySlotNumber]);

  // Hydrate persisted imported local tracks from IndexedDB on startup & sync missing files to Android Auto
  useEffect(() => {
    let active = true;
    void loadLocalTrackEntriesFromDb().then(async (entries) => {
      if (!active || entries.length === 0) return;
      const storedTracks = entries.map((e) => e.track);
      setLocalTracks((prev) => {
        const existingIds = new Set(prev.map((t) => t.id));
        const fresh = storedTracks.filter((t) => !existingIds.has(t.id));
        return fresh.length > 0 ? [...prev, ...fresh] : prev;
      });
      if (isNativeAndroid()) {
        const syncedIds = await getNativeSyncedTrackIds();
        for (const entry of entries) {
          if (!active) break;
          if (!syncedIds.has(entry.track.id)) {
            await syncTrackBlobToAndroidAuto(entry.track, entry.fileBlob);
          }
        }
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Keep native Android Auto MediaBrowser catalog (tracks, playlists, queue) synced
  useEffect(() => {
    if (!isNativeAndroid()) return;
    void syncCatalogToAndroidAuto(localTracks, savedPlaylists, queueIds);
  }, [localTracks, savedPlaylists, queueIds]);

  // Monitor native Android Auto connection status
  useEffect(() => {
    let cleanup = () => {};
    void subscribeAndroidAutoStatus((connected) => {
      setIsAndroidAutoConnected(connected);
    }).then((fn) => {
      cleanup = fn;
    });
    return () => cleanup();
  }, []);

  // Persist playlists, active queue & spotify presets locally
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PLAYLISTS_KEY, JSON.stringify(savedPlaylists));
    } catch {
      // ignore
    }
  }, [savedPlaylists]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SPOTIFY_SLOTS_KEY, JSON.stringify(spotifySlots));
    } catch {
      // ignore
    }
  }, [spotifySlots]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_QUEUE_KEY, JSON.stringify(queueIds));
    } catch {
      // ignore
    }
  }, [queueIds]);

  // Load resident SpeechSynthesis voices
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const loadVoices = () => {
      setLocalVoices(residentTts.getLocalVoices());
    };
    loadVoices();
    window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener('voiceschanged', loadVoices);
    };
  }, []);

  // Battery monitor
  useEffect(() => {
    let cleanup = () => {};
    void subscribeBatteryStatus((realState) => {
      setBattery((prev) => (prev.simulatedOverride ? prev : realState));
    }).then((fn) => {
      cleanup = fn;
    });
    return () => cleanup();
  }, []);

  // Sync audioEngine DSP parameters
  useEffect(() => {
    audioEngine.setVolume(volume);
  }, [volume]);

  useEffect(() => {
    audioEngine.setHiFiMode(hiFiActive);
    audioEngine.setEq(eq);
  }, [hiFiActive, eq]);

  useEffect(() => {
    void audioEngine.setOutputSinkId(activeRoute.sinkId);
  }, [activeRoute]);

  const appendVoiceLog = useCallback(
    (speaker: 'user' | 'apollo', text: string) => {
      setVoiceLogs((prev) => [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: Date.now(),
          speaker,
          text,
        },
        ...prev.slice(0, 29),
      ]);
    },
    []
  );

  const speakApollo = useCallback(
    (message: string) => {
      appendVoiceLog('apollo', message);
      setStatusNotice(message);

      if (!ttsEnabled) return;
      isTtsSpeakingRef.current = true;
      if (recognitionRef.current && isMicActiveRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
      }

      residentTts.speak(
        message,
        () => {
          isTtsSpeakingRef.current = true;
        },
        () => {
          isTtsSpeakingRef.current = false;
          if (isMicActiveRef.current && recognitionRef.current) {
            window.setTimeout(() => {
              if (isMicActiveRef.current && recognitionRef.current && !isTtsSpeakingRef.current) {
                try {
                  recognitionRef.current.start();
                } catch {
                  // ignore restart race
                }
              }
            }, 120);
          }
        }
      );
    },
    [appendVoiceLog, ttsEnabled]
  );

  // Track advancement on natural end
  useEffect(() => {
    audioEngine.setCallbacks(
      (t) => setCurrentTimeSec(t),
      () => {
        const q = activeQueueRef.current;
        const idx = currentIndexRef.current;
        if (q.length === 0) {
          setIsPlaying(false);
          return;
        }
        if (idx + 1 < q.length) {
          const nextIdx = idx + 1;
          const nextTrack = q[nextIdx];
          setCurrentTrackIndex(nextIdx);
          setCurrentTimeSec(0);
          audioEngine.loadTrack(nextTrack, 0);
          if (!isMicActiveRef.current) {
            audioEngine.play(nextTrack, 0);
            setIsPlaying(true);
          } else {
            pendingResumeRef.current = true;
            setIsPlaying(false);
          }
        } else {
          setIsPlaying(false);
          setCurrentTimeSec(0);
        }
      }
    );
  }, []);

  const initialLoadedRef = useRef(false);

  // Load initial track cleanly once available and dispose audio context on unmount
  useEffect(() => {
    if (!initialLoadedRef.current && currentTrack) {
      initialLoadedRef.current = true;
      pendingTrackRef.current = currentTrack;
      audioEngine.loadTrack(currentTrack, 0);
    }
  }, [currentTrack]);

  useEffect(() => {
    return () => {
      audioEngine.dispose();
    };
  }, []);

  const mediaSessionActionsRef = useRef({
    play: () => {},
    pause: () => {},
    next: () => {},
    prev: () => {},
  });

  // Sync Android MediaSession lock-screen & Bluetooth headset metadata + controls
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.setActionHandler('play', () =>
        mediaSessionActionsRef.current.play()
      );
      navigator.mediaSession.setActionHandler('pause', () =>
        mediaSessionActionsRef.current.pause()
      );
      navigator.mediaSession.setActionHandler('nexttrack', () =>
        mediaSessionActionsRef.current.next()
      );
      navigator.mediaSession.setActionHandler('previoustrack', () =>
        mediaSessionActionsRef.current.prev()
      );
    } catch {
      // ignore unsupported MediaSession action handlers
    }
  }, []);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (!currentTrack) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack.title,
        artist: currentTrack.artist,
        album: currentTrack.album,
        artwork: currentTrack.coverUrl
          ? [{ src: currentTrack.coverUrl, sizes: '512x512', type: 'image/jpeg' }]
          : [],
      });
      navigator.mediaSession.playbackState =
        isPlaying && !isMicActive ? 'playing' : 'paused';
    } catch {
      // ignore if MediaMetadata unsupported
    }
  }, [currentTrack, isPlaying, isMicActive]);

  const clearUtteranceBuffer = useCallback(() => {
    if (utteranceTimerRef.current !== null) {
      window.clearTimeout(utteranceTimerRef.current);
      utteranceTimerRef.current = null;
    }
    utteranceBufferRef.current = [];
  }, []);

  const stopRecognition = useCallback(() => {
    clearUtteranceBuffer();
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    setInterimTranscript('');
  }, [clearUtteranceBuffer]);

  const executeEraseConfirmed = useCallback(
    (confirmed: boolean, overrideTarget?: PendingConfirmation | null) => {
      const target = overrideTarget ?? pendingConfirmation;
      if (!target) return;

      if (!confirmed) {
        setPendingConfirmation(null);
        speakApollo('Command rescinded.');
        return;
      }

      if (target.playlistNumber !== null) {
        setSavedPlaylists((prev) =>
          prev.filter((p) => p.number !== target.playlistNumber)
        );
        if (activeSavedPlaylistNumber === target.playlistNumber) {
          setActiveSavedPlaylistNumber(null);
          setQueueIds([]);
          setCurrentTrackIndex(0);
          setCurrentTimeSec(0);
          audioEngine.pause();
          setIsPlaying(false);
          pendingResumeRef.current = false;
        }
        setPendingConfirmation(null);
        speakApollo(`Playlist ${target.playlistNumber} erased.`);
      } else {
        // Erasing active scratch playlist
        setQueueIds([]);
        setCurrentTrackIndex(0);
        setCurrentTimeSec(0);
        setActiveSavedPlaylistNumber(null);
        audioEngine.pause();
        setIsPlaying(false);
        pendingResumeRef.current = false;
        setPendingConfirmation(null);
        speakApollo('Playlist erased.');
      }
    },
    [pendingConfirmation, activeSavedPlaylistNumber, speakApollo]
  );

  const deactivateMic = useCallback(() => {
    stopRecognition();
    isMicActiveRef.current = false;
    isTtsSpeakingRef.current = false;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    setIsMicActive(false);
  }, [stopRecognition]);

  const playTrackImmediately = useCallback(
    (track: Track, startAtSec = 0, notice?: string) => {
      deactivateMic();
      activeSpotifySlotRef.current = null;
      setActiveSpotifySlotNumber(null);
      pendingTrackRef.current = track;
      pendingResumeRef.current = false;
      audioEngine.ensureContext();
      if (startAtSec === 0) {
        audioEngine.loadTrack(track, 0);
      }
      audioEngine.play(track, startAtSec);
      setIsPlaying(true);
      if (notice) {
        appendVoiceLog('apollo', notice);
        setStatusNotice(notice);
      }
    },
    [deactivateMic, appendVoiceLog]
  );

  const toggleMicOffAndResumeIfPending = useCallback(() => {
    deactivateMic();

    if (activeSpotifySlotRef.current !== null) {
      const slot = spotifySlots.find((s) => s.slot === activeSpotifySlotRef.current);
      pendingResumeRef.current = false;
      audioEngine.pause();
      setIsPlaying(false);
      setStatusNotice(
        slot
          ? `Mic off. Streaming Spotify Slot #${slot.slot.toString().padStart(2, '0')}: ${slot.label}.`
          : 'Mic off.'
      );
      return;
    }

    const targetTrack = pendingTrackRef.current ?? currentTrack;
    if (pendingResumeRef.current && targetTrack) {
      const startAt =
        targetTrack.id === currentTrack?.id ? currentTimeRef.current : 0;
      audioEngine.ensureContext();
      audioEngine.play(targetTrack, startAt);
      setIsPlaying(true);
      pendingResumeRef.current = false;
      setStatusNotice(`Playing: ${targetTrack.title}`);
    } else {
      setStatusNotice('Mic off.');
    }
  }, [deactivateMic, spotifySlots, currentTrack]);

  const handleVoiceCommandAlternatives = useCallback(
    (alternatives: string[]) => {
      const cleanedAlts = alternatives.map((a) => a.trim()).filter(Boolean);
      if (cleanedAlts.length === 0) return;

      const { action, matchedTranscript } = parseVoiceAlternatives(
        cleanedAlts,
        fullLibrary,
        pendingConfirmation,
        spotifySlots
      );

      appendVoiceLog('user', matchedTranscript || cleanedAlts[0]);

      switch (action.type) {
        case 'confirm_yes':
          executeEraseConfirmed(true);
          return;

        case 'confirm_no':
          executeEraseConfirmed(false);
          return;

        case 'confirm_unclear':
          speakApollo('Please say yes or no. Are you sure?');
          return;

        case 'mic_off':
          toggleMicOffAndResumeIfPending();
          return;

        case 'select_spotify_slot': {
          if (isAndroidAutoConnected) {
            activeSpotifySlotRef.current = null;
            setActiveSpotifySlotNumber(null);
            speakApollo(
              'Spotify Streams are disabled in Android Auto. Play local tracks or saved playlists instead.'
            );
            return;
          }

          const targetSlot =
            action.slotNumber !== null
              ? spotifySlots.find((s) => s.slot === action.slotNumber) ?? null
              : spotifySlots.find((s) => Boolean(s.spotifyUrl)) ?? null;

          if (!targetSlot) {
            if (action.query) {
              speakApollo(
                `No Spotify link matched "${action.query}". Say SPOTIFY 1 through 12.`
              );
            } else {
              speakApollo(
                'No Spotify stream links are programmed yet. Program up to 12 links in Spotify Stream Selector.'
              );
            }
            return;
          }

          if (!targetSlot.spotifyUrl) {
            speakApollo(
              `Spotify slot ${targetSlot.slot} is empty. Program a Spotify URL in slot ${targetSlot.slot} first.`
            );
            return;
          }

          deactivateMic();
          audioEngine.pause();
          setIsPlaying(false);
          activeSpotifySlotRef.current = targetSlot.slot;
          setActiveSpotifySlotNumber(targetSlot.slot);
          pendingResumeRef.current = false;
          const slotMsg = `Streaming Spotify slot ${targetSlot.slot}: ${targetSlot.label}.`;
          appendVoiceLog('apollo', slotMsg);
          setStatusNotice(slotMsg);
          return;
        }

        case 'new_playlist_empty':
          activeSpotifySlotRef.current = null;
          setActiveSpotifySlotNumber(null);
          setQueueIds([]);
          setCurrentTrackIndex(0);
          setCurrentTimeSec(0);
          setActiveSavedPlaylistNumber(null);
          audioEngine.pause();
          setIsPlaying(false);
          pendingResumeRef.current = false;
          speakApollo('Started a new empty playlist from scratch.');
          return;

        case 'new_playlist': {
          if (action.tracks.length === 0) {
            speakApollo(
              `Could not match any songs in your device library for ${action.queries.join(', ')}.`
            );
            return;
          }
          const newIds = action.tracks.map((t) => t.id);
          setQueueIds(newIds);
          setCurrentTrackIndex(0);
          setCurrentTimeSec(0);
          setActiveSavedPlaylistNumber(null);

          const missNote =
            action.unmatched.length > 0
              ? ` Skipped unmatched: ${action.unmatched.join(', ')}.`
              : '';
          playTrackImmediately(
            action.tracks[0],
            0,
            `Playing new playlist (${action.tracks.length} songs) starting with ${action.tracks[0].title}.${missNote}`
          );
          return;
        }

        case 'save_playlist': {
          if (activeQueue.length === 0) {
            speakApollo('No tracks in the active playlist to save.');
            return;
          }
          const nextNum =
            savedPlaylists.length === 0
              ? 1
              : Math.max(...savedPlaylists.map((p) => p.number)) + 1;
          const firstTitle = activeQueue[0]?.title ?? 'Custom';
          const newSaved: SavedPlaylist = {
            number: nextNum,
            name:
              activeQueue.length === 1
                ? firstTitle
                : `${firstTitle} + ${activeQueue.length - 1} more`,
            trackIds: activeQueue.map((t) => t.id),
            createdAt: Date.now(),
          };
          setSavedPlaylists((prev) => [...prev, newSaved]);
          setActiveSavedPlaylistNumber(nextNum);
          speakApollo(`Saved as Playlist ${nextNum}.`);
          return;
        }

        case 'play_playlist_number': {
          const found = savedPlaylists.find((p) => p.number === action.number);
          if (!found) {
            speakApollo(`Playlist ${action.number} does not exist.`);
            return;
          }
          const resolved = found.trackIds
            .map((id) => fullLibrary.find((t) => t.id === id))
            .filter((t): t is Track => Boolean(t));
          if (resolved.length === 0) {
            speakApollo(`Playlist ${action.number} has no playable tracks.`);
            return;
          }
          setQueueIds(resolved.map((t) => t.id));
          setCurrentTrackIndex(0);
          setCurrentTimeSec(0);
          setActiveSavedPlaylistNumber(found.number);
          playTrackImmediately(
            resolved[0],
            0,
            `Playing Playlist ${found.number}: ${resolved[0].title}.`
          );
          return;
        }

        case 'play_starting_song_playlist': {
          const match = findPlaylistStartingAtSong(
            action.songQuery,
            savedPlaylists,
            activeQueue,
            fullLibrary
          );
          if (!match) {
            speakApollo(`Could not find ${action.songQuery} in any playlist.`);
            return;
          }
          setQueueIds(match.tracks.map((t) => t.id));
          setCurrentTrackIndex(match.startIndex);
          setCurrentTimeSec(0);
          setActiveSavedPlaylistNumber(match.playlistNumber ?? null);
          const plLabel = match.playlistNumber
            ? `Playlist ${match.playlistNumber}`
            : 'playlist';
          playTrackImmediately(
            match.matchedTrack,
            0,
            `Playing ${plLabel} starting at ${match.matchedTrack.title}.`
          );
          return;
        }

        case 'erase_playlist': {
          if (action.number !== null) {
            const target = savedPlaylists.find((p) => p.number === action.number);
            if (!target) {
              speakApollo(`Playlist ${action.number} was not found.`);
              return;
            }
            setPendingConfirmation({
              type: 'erase_playlist',
              playlistNumber: target.number,
              label: `Playlist ${target.number}`,
            });
            speakApollo('Are you sure?');
            return;
          }

          if (activeSavedPlaylistNumber !== null) {
            setPendingConfirmation({
              type: 'erase_playlist',
              playlistNumber: activeSavedPlaylistNumber,
              label: `Playlist ${activeSavedPlaylistNumber}`,
            });
            speakApollo('Are you sure?');
            return;
          }

          if (activeQueue.length > 0) {
            setPendingConfirmation({
              type: 'erase_playlist',
              playlistNumber: null,
              label: 'current playlist',
            });
            speakApollo('Are you sure?');
            return;
          }

          speakApollo('No active playlist to erase.');
          return;
        }

        case 'transport_play': {
          if (action.query) {
            const track = matchTrackByQuery(action.query, fullLibrary);
            if (!track) {
              speakApollo(`Could not find ${action.query} in your library.`);
              return;
            }
            setQueueIds([track.id]);
            setCurrentTrackIndex(0);
            setCurrentTimeSec(0);
            setActiveSavedPlaylistNumber(null);
            playTrackImmediately(track, 0, `Playing ${track.title}.`);
            return;
          }
          if (activeSpotifySlotRef.current !== null && !isAndroidAutoConnected) {
            const slot = spotifySlots.find((s) => s.slot === activeSpotifySlotRef.current);
            deactivateMic();
            pendingResumeRef.current = false;
            const slotMsg = slot
              ? `Streaming Spotify slot ${slot.slot}: ${slot.label}.`
              : 'Resuming Spotify stream.';
            appendVoiceLog('apollo', slotMsg);
            setStatusNotice(slotMsg);
            return;
          }
          if (currentTrack) {
            playTrackImmediately(
              currentTrack,
              currentTimeRef.current,
              `Playing ${currentTrack.title}.`
            );
          }
          return;
        }

        case 'transport_pause':
          pendingResumeRef.current = false;
          audioEngine.pause();
          setIsPlaying(false);
          speakApollo('Playback paused.');
          return;

        case 'transport_next': {
          if (activeQueue.length === 0) return;
          const nextIdx = (currentTrackIndex + 1) % activeQueue.length;
          const nextTrack = activeQueue[nextIdx];
          setCurrentTrackIndex(nextIdx);
          setCurrentTimeSec(0);
          playTrackImmediately(nextTrack, 0, `Playing next track: ${nextTrack.title}.`);
          return;
        }

        case 'transport_prev': {
          if (activeQueue.length === 0) return;
          const prevIdx =
            (currentTrackIndex - 1 + activeQueue.length) % activeQueue.length;
          const prevTrack = activeQueue[prevIdx];
          setCurrentTrackIndex(prevIdx);
          setCurrentTimeSec(0);
          playTrackImmediately(prevTrack, 0, `Playing previous track: ${prevTrack.title}.`);
          return;
        }

        case 'unknown':
        default:
          speakApollo(
            'Command not recognized. Try NEW PLAYLIST [Song 1] THEN [Song 2] THEN ..., SAVE PLAYLIST, PLAY 1, SPOTIFY 1, or ERASE PLAYLIST.'
          );
      }
    },
    [
      appendVoiceLog,
      fullLibrary,
      pendingConfirmation,
      spotifySlots,
      executeEraseConfirmed,
      speakApollo,
      deactivateMic,
      playTrackImmediately,
      toggleMicOffAndResumeIfPending,
      activeQueue,
      savedPlaylists,
      activeSavedPlaylistNumber,
      currentTrack,
      currentTrackIndex,
      isAndroidAutoConnected,
    ]
  );

  const handleVoiceCommandText = useCallback(
    (rawText: string) => {
      handleVoiceCommandAlternatives([rawText]);
    },
    [handleVoiceCommandAlternatives]
  );

  // Keep latest voice handlers & library refs for pause-buffered SpeechRecognition callbacks
  const voiceAltsHandlerRef = useRef(handleVoiceCommandAlternatives);
  const fullLibraryRef = useRef(fullLibrary);
  const pendingConfirmRef = useRef(pendingConfirmation);
  const spotifySlotsRef = useRef(spotifySlots);

  useEffect(() => {
    voiceAltsHandlerRef.current = handleVoiceCommandAlternatives;
    fullLibraryRef.current = fullLibrary;
    pendingConfirmRef.current = pendingConfirmation;
    spotifySlotsRef.current = spotifySlots;
  }, [handleVoiceCommandAlternatives, fullLibrary, pendingConfirmation, spotifySlots]);

  const flushUtteranceBuffer = useCallback(() => {
    if (utteranceTimerRef.current !== null) {
      window.clearTimeout(utteranceTimerRef.current);
      utteranceTimerRef.current = null;
    }
    const chunks = utteranceBufferRef.current;
    utteranceBufferRef.current = [];
    if (chunks.length === 0) return;

    const combined: string[] = [];
    if (chunks.length === 1) {
      combined.push(...chunks[0]);
    } else {
      const primary = chunks.map((c) => c[0]).join(' ');
      combined.push(primary);
      for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
        for (let aIdx = 1; aIdx < chunks[cIdx].length; aIdx++) {
          const variant = chunks
            .map((chunk, i) => (i === cIdx ? chunk[aIdx] : chunk[0]))
            .join(' ');
          if (!combined.includes(variant)) {
            combined.push(variant);
          }
        }
      }
    }

    setInterimTranscript('');
    voiceAltsHandlerRef.current(combined);
  }, []);

  const startRecognition = useCallback(() => {
    const w = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    const Rec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Rec) return;

    stopRecognition();
    try {
      const rec = new Rec();
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 5;
      rec.lang = 'en-US';

      rec.onresult = (event) => {
        if (isTtsSpeakingRef.current) return;
        let interim = '';
        let receivedSpeech = false;

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          const primaryText = result[0]?.transcript ?? '';
          if (result.isFinal) {
            const alts: string[] = [];
            const altCount = Math.max(1, result.length ?? 1);
            for (let a = 0; a < altCount; a++) {
              const t = result[a]?.transcript?.trim();
              if (t && !alts.includes(t)) alts.push(t);
            }
            if (alts.length > 0) {
              receivedSpeech = true;
              const wasEmpty = utteranceBufferRef.current.length === 0;
              utteranceBufferRef.current.push(alts);

              // Fire immediate single-word/short control commands cleanly without 1.4s wait
              if (wasEmpty) {
                const quick = parseVoiceCommand(
                  alts[0],
                  fullLibraryRef.current,
                  pendingConfirmRef.current,
                  spotifySlotsRef.current
                );
                if (
                  quick.type === 'mic_off' ||
                  quick.type === 'confirm_yes' ||
                  quick.type === 'confirm_no' ||
                  quick.type === 'transport_pause' ||
                  quick.type === 'transport_next' ||
                  quick.type === 'transport_prev' ||
                  quick.type === 'save_playlist'
                ) {
                  flushUtteranceBuffer();
                  return;
                }
              }
            }
          } else {
            interim += primaryText;
            receivedSpeech = true;
          }
        }

        const bufferedPrimary = utteranceBufferRef.current
          .map((c) => c[0])
          .join(' ');
        setInterimTranscript([bufferedPrimary, interim.trim()].filter(Boolean).join(' '));

        if (receivedSpeech && utteranceBufferRef.current.length > 0) {
          if (utteranceTimerRef.current !== null) {
            window.clearTimeout(utteranceTimerRef.current);
          }
          utteranceTimerRef.current = window.setTimeout(() => {
            flushUtteranceBuffer();
          }, VOICE_PAUSE_BUFFER_MS);
        }
      };

      rec.onerror = (ev) => {
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          setStatusNotice(
            'Microphone permission blocked by browser. Enter a command in the input box below.'
          );
        }
      };

      rec.onend = () => {
        if (utteranceBufferRef.current.length > 0) {
          flushUtteranceBuffer();
        }
        if (isMicActiveRef.current && !isTtsSpeakingRef.current) {
          try {
            rec.start();
          } catch {
            // ignore
          }
        }
      };

      recognitionRef.current = rec;
      rec.start();
    } catch {
      // Browser blocked or unavailable
    }
  }, [stopRecognition, flushUtteranceBuffer]);

  const handleToggleMic = () => {
    if (!isMicActive) {
      // Unlock Web AudioContext on user tap so hands-free "MIC OFF" can resume audio later
      audioEngine.ensureContext();
      if (isPlaying) {
        pendingResumeRef.current = true;
        audioEngine.pause();
        setIsPlaying(false);
      }
      isMicActiveRef.current = true;
      setIsMicActive(true);
      setStatusNotice('Mic listening — speak a command (play commands start immediately).');

      // Request Android WebView microphone permission cleanly, then start SpeechRecognition
      if (navigator.mediaDevices?.getUserMedia) {
        void navigator.mediaDevices
          .getUserMedia({ audio: true })
          .then((stream) => {
            stream.getTracks().forEach((t) => t.stop());
            if (isMicActiveRef.current) startRecognition();
          })
          .catch(() => {
            if (isMicActiveRef.current) startRecognition();
          });
      } else {
        startRecognition();
      }
    } else {
      // Turn Mic OFF -> resume playback if pending
      toggleMicOffAndResumeIfPending();
    }
  };

  // Touch Transport Handlers (auto-turns off mic when user starts playback)
  const handlePlayPause = () => {
    if (!currentTrack) return;
    activeSpotifySlotRef.current = null;
    setActiveSpotifySlotNumber(null);
    if (isMicActive) {
      deactivateMic();
      pendingResumeRef.current = false;
      audioEngine.play(currentTrack, currentTimeSec);
      setIsPlaying(true);
      setStatusNotice(`Playing: ${currentTrack.title}`);
      return;
    }
    if (isPlaying) {
      audioEngine.pause();
      setIsPlaying(false);
      pendingResumeRef.current = false;
    } else {
      audioEngine.play(currentTrack, currentTimeSec);
      setIsPlaying(true);
    }
  };

  const handleNextTrack = () => {
    if (activeQueue.length === 0) return;
    activeSpotifySlotRef.current = null;
    setActiveSpotifySlotNumber(null);
    const nextIdx = (currentTrackIndex + 1) % activeQueue.length;
    const nextTrack = activeQueue[nextIdx];
    setCurrentTrackIndex(nextIdx);
    setCurrentTimeSec(0);
    pendingTrackRef.current = nextTrack;
    audioEngine.loadTrack(nextTrack, 0);
    if (isPlaying || isMicActive) {
      deactivateMic();
      pendingResumeRef.current = false;
      audioEngine.play(nextTrack, 0);
      setIsPlaying(true);
    }
  };

  const handlePrevTrack = () => {
    if (activeQueue.length === 0) return;
    activeSpotifySlotRef.current = null;
    setActiveSpotifySlotNumber(null);
    if (currentTimeSec > 4) {
      audioEngine.seek(0);
      setCurrentTimeSec(0);
      if (isMicActive) {
        deactivateMic();
        pendingResumeRef.current = false;
        if (currentTrack) {
          audioEngine.play(currentTrack, 0);
          setIsPlaying(true);
        }
      }
      return;
    }
    const prevIdx =
      (currentTrackIndex - 1 + activeQueue.length) % activeQueue.length;
    const prevTrack = activeQueue[prevIdx];
    setCurrentTrackIndex(prevIdx);
    setCurrentTimeSec(0);
    pendingTrackRef.current = prevTrack;
    audioEngine.loadTrack(prevTrack, 0);
    if (isPlaying || isMicActive) {
      deactivateMic();
      pendingResumeRef.current = false;
      audioEngine.play(prevTrack, 0);
      setIsPlaying(true);
    }
  };

  mediaSessionActionsRef.current = {
    play: () => {
      if (!isPlaying) handlePlayPause();
    },
    pause: () => {
      if (isPlaying) handlePlayPause();
    },
    next: handleNextTrack,
    prev: handlePrevTrack,
  };

  const handleSelectTrackFromQueue = (idx: number) => {
    const trk = activeQueue[idx];
    if (!trk) return;
    deactivateMic();
    activeSpotifySlotRef.current = null;
    setActiveSpotifySlotNumber(null);
    setCurrentTrackIndex(idx);
    setCurrentTimeSec(0);
    pendingResumeRef.current = false;
    audioEngine.loadTrack(trk, 0);
    audioEngine.play(trk, 0);
    setIsPlaying(true);
  };

  const handleMoveQueueItem = (index: number, direction: 'up' | 'down') => {
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= queueIds.length) return;

    setQueueIds((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(targetIndex, 0, moved);
      return next;
    });

    if (currentTrackIndex === index) {
      setCurrentTrackIndex(targetIndex);
    } else if (currentTrackIndex === targetIndex) {
      setCurrentTrackIndex(index);
    }
    setActiveSavedPlaylistNumber(null);
  };

  const handlePlayLibraryTrack = (track: Track) => {
    deactivateMic();
    activeSpotifySlotRef.current = null;
    setActiveSpotifySlotNumber(null);
    setQueueIds([track.id]);
    setCurrentTrackIndex(0);
    setCurrentTimeSec(0);
    setActiveSavedPlaylistNumber(null);
    pendingResumeRef.current = false;
    audioEngine.loadTrack(track, 0);
    audioEngine.play(track, 0);
    setIsPlaying(true);
    selectNavTab('player');
  };

  const handleAddToScratchQueue = (track: Track) => {
    setQueueIds((prev) => [...prev, track.id]);
    setActiveSavedPlaylistNumber(null);
    setStatusNotice(`Added ${track.title} to active playlist.`);
  };

  const handleSaveCurrentQueue = () => {
    if (activeQueue.length === 0) return;
    const nextNum =
      savedPlaylists.length === 0
        ? 1
        : Math.max(...savedPlaylists.map((p) => p.number)) + 1;
    const firstTitle = activeQueue[0]?.title ?? 'Playlist';
    const saved: SavedPlaylist = {
      number: nextNum,
      name:
        activeQueue.length === 1
          ? firstTitle
          : `${firstTitle} + ${activeQueue.length - 1} more`,
      trackIds: activeQueue.map((t) => t.id),
      createdAt: Date.now(),
    };
    setSavedPlaylists((prev) => [...prev, saved]);
    setActiveSavedPlaylistNumber(nextNum);
    speakApollo(`Saved as Playlist ${nextNum}.`);
  };

  const handlePlaySavedPlaylist = (playlistNumber: number, startTrackId?: string) => {
    const pl = savedPlaylists.find((p) => p.number === playlistNumber);
    if (!pl) return;
    const resolved = pl.trackIds
      .map((id) => fullLibrary.find((t) => t.id === id))
      .filter((t): t is Track => Boolean(t));
    if (resolved.length === 0) return;

    const startIdx = startTrackId
      ? Math.max(0, resolved.findIndex((t) => t.id === startTrackId))
      : 0;
    const startTrack = resolved[startIdx];

    deactivateMic();
    activeSpotifySlotRef.current = null;
    setActiveSpotifySlotNumber(null);
    setQueueIds(resolved.map((t) => t.id));
    setCurrentTrackIndex(startIdx);
    setCurrentTimeSec(0);
    setActiveSavedPlaylistNumber(playlistNumber);
    pendingResumeRef.current = false;
    audioEngine.loadTrack(startTrack, 0);
    audioEngine.play(startTrack, 0);
    setIsPlaying(true);
    setStatusNotice(`Playing Playlist ${playlistNumber}: ${startTrack.title}`);
    selectNavTab('player');
  };

  const handleSelectSpotifySlot = (slotNumber: number) => {
    if (isAndroidAutoConnected) {
      activeSpotifySlotRef.current = null;
      setActiveSpotifySlotNumber(null);
      setStatusNotice(
        'Spotify Streams are disabled in Android Auto. Play local library tracks or saved playlists instead.'
      );
      return;
    }
    const slot = spotifySlots.find((s) => s.slot === slotNumber);
    if (!slot || !slot.spotifyUrl) return;
    deactivateMic();
    audioEngine.pause();
    setIsPlaying(false);
    pendingResumeRef.current = false;
    activeSpotifySlotRef.current = slotNumber;
    setActiveSpotifySlotNumber(slotNumber);
    setStatusNotice(
      `Streaming Spotify Slot #${slotNumber.toString().padStart(2, '0')}: ${slot.label}`
    );
  };

  const handleSaveSpotifySlot = (
    slotNumber: number,
    label: string,
    spotifyUrl: string,
    spotifyKind: SpotifyEmbedKind,
    spotifyId: string
  ) => {
    setSpotifySlots((prev) =>
      prev.map((s) =>
        s.slot === slotNumber
          ? { slot: slotNumber, label, spotifyUrl, spotifyKind, spotifyId }
          : s
      )
    );
    setStatusNotice(
      `Saved Spotify Slot #${slotNumber.toString().padStart(2, '0')}: ${label}`
    );
  };

  const handleClearSpotifySlot = (slotNumber: number) => {
    setSpotifySlots((prev) =>
      prev.map((s) =>
        s.slot === slotNumber
          ? { slot: slotNumber, label: '', spotifyUrl: '', spotifyKind: '', spotifyId: '' }
          : s
      )
    );
    if (activeSpotifySlotNumber === slotNumber) {
      activeSpotifySlotRef.current = null;
      setActiveSpotifySlotNumber(null);
    }
    setStatusNotice(`Cleared Spotify Slot #${slotNumber.toString().padStart(2, '0')}.`);
  };

  const handleRequestErasePlaylist = (playlistNumber: number | null) => {
    const label =
      playlistNumber !== null ? `Playlist ${playlistNumber}` : 'current playlist';
    executeEraseConfirmed(true, {
      type: 'erase_playlist',
      playlistNumber,
      label,
    });
  };

  const handleImportFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const ctx = audioEngine.ensureContext();
    const imported: Track[] = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const trk = await inspectAndImportAudioFile(file, ctx);
      await saveLocalTrackToDb(trk, file);
      void syncTrackBlobToAndroidAuto(trk, file);
      imported.push(trk);
    }
    setLocalTracks((prev) => [...imported, ...prev]);
    if (imported.length > 0) {
      setStatusNotice(
        `Saved ${imported.length} ${imported.length === 1 ? 'track' : 'tracks'} (${imported
          .map((t) => t.format)
          .join(', ')}) to device library.`
      );
      selectNavTab('library');
    }
    e.target.value = '';
  };

  const handleDeleteTrack = useCallback(
    (track: Track) => {
      if (track.objectUrl) {
        try {
          URL.revokeObjectURL(track.objectUrl);
        } catch {
          // ignore
        }
      }

      setLocalTracks((prev) => prev.filter((t) => t.id !== track.id));
      void deleteLocalTrackFromDb(track.id);
      void deleteNativeTrackFromAndroidAuto(track.id);

      const nextQueueIds = queueIds.filter((id) => id !== track.id);
      setQueueIds(nextQueueIds);

      if (currentTrack?.id === track.id) {
        audioEngine.pause();
        setIsPlaying(false);
        pendingResumeRef.current = false;
        pendingTrackRef.current = null;
        setCurrentTimeSec(0);
        const nextIdx = Math.min(
          Math.max(0, currentTrackIndex),
          Math.max(0, nextQueueIds.length - 1)
        );
        setCurrentTrackIndex(nextIdx);
        const nextId = nextQueueIds[nextIdx];
        const nextTrack = nextId
          ? fullLibrary.find((t) => t.id === nextId && t.id !== track.id)
          : undefined;
        if (nextTrack) {
          pendingTrackRef.current = nextTrack;
          audioEngine.loadTrack(nextTrack, 0);
        }
      } else {
        const removedBeforeCurrent = queueIds
          .slice(0, currentTrackIndex)
          .filter((id) => id === track.id).length;
        if (removedBeforeCurrent > 0) {
          setCurrentTrackIndex((idx) => Math.max(0, idx - removedBeforeCurrent));
        }
      }

      const nextSaved = savedPlaylists
        .map((pl) => ({
          ...pl,
          trackIds: pl.trackIds.filter((id) => id !== track.id),
        }))
        .filter((pl) => pl.trackIds.length > 0);
      setSavedPlaylists(nextSaved);
      if (
        activeSavedPlaylistNumber !== null &&
        !nextSaved.some((pl) => pl.number === activeSavedPlaylistNumber)
      ) {
        setActiveSavedPlaylistNumber(null);
      }

      setStatusNotice(`Deleted "${track.title}" from library.`);
    },
    [
      activeSavedPlaylistNumber,
      currentTrack?.id,
      currentTrackIndex,
      fullLibrary,
      queueIds,
      savedPlaylists,
    ]
  );

  const handleRefreshOutputs = async () => {
    const res = await probeBrowserAudioOutputs(routes);
    setRoutes(res.routes);
    setDetectedBrowserOutputs(res.detectedLabels);
  };

  const handleToggleRouteConnected = (id: OutputDeviceType) => {
    setRoutes((prev) =>
      prev.map((r) => (r.id === id ? { ...r, connected: !r.connected } : r))
    );
  };

  const handleReorderRoute = (id: OutputDeviceType, dir: 'up' | 'down') => {
    setRoutes((prev) => reorderRoutePriority(prev, id, dir));
  };

  const handleToggleTts = () => {
    const next = !ttsEnabled;
    setTtsEnabled(next);
    residentTts.setEnabled(next);
  };

  const handleSelectVoiceUri = (uri: string | null) => {
    setSelectedVoiceUri(uri);
    residentTts.setVoiceUri(uri);
  };

  return (
    <div className="min-h-screen bg-[#0B0C0E] text-[#F4F4F5] flex flex-col pb-28 md:pb-8">
      {/* Hidden multi-codec local file importer */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".mp3,.flac,.wav,.aac,.alac,.m4a,.aiff,.aif,.ogg,.opus,audio/*"
        onChange={handleImportFiles}
        className="hidden"
      />

      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 min-h-14 pt-[env(safe-area-inset-top)] bg-[#0B0C0E]/90 backdrop-blur-md border-b border-white/8">
        <div className="max-w-7xl mx-auto h-14 px-4 sm:px-6 flex items-center justify-between gap-8">
          {/* Zone 1: Brand logo & single-line wordmark */}
          <button
            type="button"
            onClick={() => selectNavTab('player')}
            className="flex items-center gap-2.5 font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0 text-left"
          >
            <img
              src="/apollo-logo.svg"
              alt="ApolloMusicPlayer logo"
              className="w-8 h-8 rounded-full shrink-0 bg-white"
            />
            <span>
              <span className="text-blue-500">Apollo</span>
              <span className="text-zinc-100">MusicPlayer</span>
            </span>
          </button>

          {/* Zone 2: 4 single-line nav links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-zinc-400">
            {(
              [
                { id: 'player', label: 'Player' },
                { id: 'library', label: 'Library' },
                { id: 'playlists', label: 'Playlists' },
                { id: 'audio', label: 'Audio & Voice' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => selectNavTab(item.id)}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                  activeTab === item.id
                    ? 'text-zinc-100 border-amber-500'
                    : 'border-transparent hover:text-zinc-200'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import Audio</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 pt-6 space-y-6">
        {/* Global Status Notice (only rendered when meaningful feedback exists) */}
        {statusNotice && (
          <div className="rounded-xl bg-[#14161A] border border-white/10 px-4 py-2.5 flex items-center justify-between gap-4 text-xs text-zinc-200">
            <span>{statusNotice}</span>
            <button
              type="button"
              onClick={() => setStatusNotice(null)}
              className="text-zinc-400 hover:text-zinc-200 shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* PLAYER VIEW */}
        {activeTab === 'player' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Left / Center Stage: Now Playing Instrument & Voice Console */}
            <div className="lg:col-span-7 space-y-6">
              {/* Now Playing Deck */}
              <section className="rounded-2xl bg-[#13151A] border border-white/8 p-5 sm:p-6 space-y-5">
                {currentTrack ? (
                  <>
                    <div className="flex flex-col sm:flex-row sm:items-center gap-5">
                      {currentTrack.coverUrl ? (
                        <img
                          src={currentTrack.coverUrl}
                          alt={`${currentTrack.title} cover art`}
                          referrerPolicy="no-referrer"
                          className="w-28 h-28 sm:w-36 sm:h-36 rounded-xl object-cover shrink-0 bg-zinc-900"
                        />
                      ) : (
                        <div className="w-28 h-28 sm:w-36 sm:h-36 rounded-xl bg-[#1B1E24] border border-white/10 flex flex-col items-center justify-center shrink-0">
                          <Disc3 className="w-8 h-8 text-amber-400 mb-1" />
                          <span className="font-mono text-xs text-zinc-300">
                            {currentTrack.format}
                          </span>
                        </div>
                      )}

                      <div className="min-w-0 flex-1 space-y-2">
                        {/* Unboxed Metadata Line (Zero-Pill Rule) */}
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-mono text-amber-400 tabular-nums">
                          <span>{currentTrack.format}</span>
                          <span aria-hidden="true" className="text-zinc-600">·</span>
                          <span>
                            {currentTrack.bitDepth}-bit /{' '}
                            {(currentTrack.sampleRate / 1000).toFixed(1)}kHz
                          </span>
                          <span aria-hidden="true" className="text-zinc-600">·</span>
                          <span>{hiFiActive ? 'Hi-Fi Direct' : 'Battery Saver'}</span>
                        </div>

                        <h1 className="font-display text-2xl sm:text-3xl font-bold text-zinc-100 leading-tight truncate">
                          {currentTrack.title}
                        </h1>
                        <p className="text-sm text-zinc-300 truncate">
                          {currentTrack.artist} · {currentTrack.genre} · {currentTrack.album}
                        </p>
                        <p className="text-xs text-zinc-400 font-mono truncate">
                          Output: {activeRoute.label} ({activeRoute.sublabel})
                        </p>
                      </div>
                    </div>

                    {/* Live FFT Spectrum */}
                    <SpectrumVisualizer
                      isPlaying={isPlaying}
                      hiFiActive={hiFiActive}
                      isMicActive={isMicActive}
                    />

                    {/* Seek Scrubber */}
                    <div className="space-y-1.5">
                      <input
                        type="range"
                        aria-label="Track playback position"
                        min={0}
                        max={currentTrack.durationSec}
                        value={Math.min(currentTimeSec, currentTrack.durationSec)}
                        onChange={(e) => {
                          const next = Number(e.target.value);
                          setCurrentTimeSec(next);
                          audioEngine.seek(next);
                        }}
                        className="apollo-range w-full bg-white/10 rounded-full h-1"
                      />
                      <div className="flex items-center justify-between text-xs font-mono tabular-nums text-zinc-400">
                        <span>{formatTime(currentTimeSec)}</span>
                        <span>{formatTime(currentTrack.durationSec)}</span>
                      </div>
                    </div>

                    {/* Tactile Transport Buttons + Volume */}
                    <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={handlePrevTrack}
                          aria-label="Reverse or previous track"
                          className="min-h-[48px] min-w-[48px] rounded-xl bg-white/6 hover:bg-white/12 text-zinc-100 flex items-center justify-center transition-colors"
                        >
                          <SkipBack className="w-5 h-5" />
                        </button>

                        <button
                          type="button"
                          onClick={handlePlayPause}
                          aria-label={isPlaying ? 'Pause playback' : 'Play track'}
                          className="min-h-[52px] min-w-[68px] px-5 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 transition-colors bg-amber-500 hover:bg-amber-400 text-zinc-950"
                        >
                          {isPlaying ? (
                            <Pause className="w-5 h-5 fill-current" />
                          ) : (
                            <Play className="w-5 h-5 fill-current" />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={handleNextTrack}
                          aria-label="Forward or next track"
                          className="min-h-[48px] min-w-[48px] rounded-xl bg-white/6 hover:bg-white/12 text-zinc-100 flex items-center justify-center transition-colors"
                        >
                          <SkipForward className="w-5 h-5" />
                        </button>
                      </div>

                      <div className="flex items-center gap-2.5 min-w-[150px] flex-1 max-w-[210px]">
                        <Volume2 className="w-4 h-4 text-zinc-400 shrink-0" />
                        <input
                          type="range"
                          aria-label="Master volume"
                          min={0}
                          max={1}
                          step={0.02}
                          value={volume}
                          onChange={(e) => setVolume(Number(e.target.value))}
                          className="apollo-range w-full bg-white/10 rounded-full h-1"
                        />
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="py-10 text-center space-y-4">
                    <div className="space-y-1.5">
                      <p className="text-sm font-medium text-zinc-200">
                        No track loaded in the active playlist.
                      </p>
                      <p className="text-xs text-zinc-400 max-w-md mx-auto">
                        Use Import Audio in the top bar to add local files (.mp3, .flac, .wav, .aiff, .alac, .aac, .ogg), or select a programmable Spotify stream slot below.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-3">
                      <button
                        type="button"
                        onClick={() => selectNavTab('library')}
                        className="min-h-[44px] px-4 py-2 rounded-lg bg-white/8 hover:bg-white/14 text-zinc-100 text-xs font-medium transition-colors"
                      >
                        Open Library
                      </button>
                    </div>
                  </div>
                )}
              </section>

              {/* Edge Voice Activation Console */}
              <div className="rounded-2xl bg-[#13151A] border border-white/8 p-5 sm:p-6">
                <VoiceConsole
                  isMicActive={isMicActive}
                  onToggleMic={handleToggleMic}
                  speechSupported={speechSupported}
                  interimTranscript={interimTranscript}
                  voiceLogs={voiceLogs}
                  pendingConfirmation={pendingConfirmation}
                  ttsEnabled={ttsEnabled}
                  onToggleTts={handleToggleTts}
                  onSubmitVoiceText={handleVoiceCommandText}
                  onConfirmErase={(yes) => executeEraseConfirmed(yes)}
                  localVoices={localVoices}
                  selectedVoiceUri={selectedVoiceUri}
                  onSelectVoiceUri={handleSelectVoiceUri}
                />
              </div>
            </div>

            {/* Right Column: Active Sequence Queue & Quick Output / Saved Summary */}
            <div className="lg:col-span-5 space-y-6">
              <section className="rounded-2xl bg-[#13151A] border border-white/8 p-5 sm:p-6 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-zinc-100">
                      {activeSavedPlaylistNumber !== null
                        ? `Playlist #${activeSavedPlaylistNumber}`
                        : 'Active Dynamic Sequence'}
                    </h2>
                    <p className="text-xs text-zinc-400 font-mono tabular-nums mt-0.5">
                      {activeQueue.length} {activeQueue.length === 1 ? 'song' : 'songs'} in queue
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleSaveCurrentQueue}
                      disabled={activeQueue.length === 0}
                      className="min-h-[44px] px-3 rounded-lg bg-white/8 hover:bg-white/14 disabled:opacity-40 text-xs font-medium text-zinc-100 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>Save Playlist</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRequestErasePlaylist(activeSavedPlaylistNumber)}
                      disabled={activeQueue.length === 0 && activeSavedPlaylistNumber === null}
                      aria-label="Erase current playlist"
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg bg-white/6 hover:bg-rose-500/20 disabled:opacity-40 text-zinc-300 hover:text-rose-300 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {activeQueue.length === 0 ? (
                  <div className="py-6 text-sm text-zinc-400 border-t border-white/8">
                    Queue is empty. Say <span className="font-mono text-zinc-200">NEW PLAYLIST [Song 1] THEN [Song 2] THEN ...</span> or add tracks from Library.
                  </div>
                ) : (
                  <div className="divide-y divide-white/6 border-y border-white/8">
                    {activeQueue.map((trk, idx) => {
                      const isCurrent = idx === currentTrackIndex;
                      return (
                        <div
                          key={`${trk.id}-${idx}`}
                          className="py-2.5 flex items-center justify-between gap-3"
                        >
                          <button
                            type="button"
                            onClick={() => handleSelectTrackFromQueue(idx)}
                            className="flex-1 min-w-0 min-h-[44px] flex items-center gap-3 text-left"
                          >
                            <span
                              className={`font-mono text-xs tabular-nums w-5 shrink-0 ${
                                isCurrent ? 'text-amber-400 font-semibold' : 'text-zinc-500'
                              }`}
                            >
                              {idx + 1}.
                            </span>
                            <div className="min-w-0 flex-1">
                              <p
                                className={`text-sm font-medium truncate ${
                                  isCurrent ? 'text-amber-300' : 'text-zinc-100'
                                }`}
                              >
                                {trk.title}
                              </p>
                              <p className="text-xs text-zinc-400 truncate">
                                {trk.artist} · {trk.genre} · {trk.format}
                              </p>
                            </div>
                          </button>

                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              aria-label={`Move ${trk.title} up`}
                              disabled={idx === 0}
                              onClick={() => handleMoveQueueItem(idx, 'up')}
                              className="min-h-[40px] min-w-[36px] rounded-lg hover:bg-white/10 disabled:opacity-25 flex items-center justify-center text-zinc-400 hover:text-zinc-100 transition-colors"
                            >
                              <ChevronUp className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Move ${trk.title} down`}
                              disabled={idx === activeQueue.length - 1}
                              onClick={() => handleMoveQueueItem(idx, 'down')}
                              className="min-h-[40px] min-w-[36px] rounded-lg hover:bg-white/10 disabled:opacity-25 flex items-center justify-center text-zinc-400 hover:text-zinc-100 transition-colors"
                            >
                              <ChevronDown className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Remove ${trk.title} from queue`}
                              onClick={() => {
                                setQueueIds((prev) => prev.filter((_, i) => i !== idx));
                                setActiveSavedPlaylistNumber(null);
                                if (currentTrackIndex >= idx && currentTrackIndex > 0) {
                                  setCurrentTrackIndex((c) => c - 1);
                                }
                              }}
                              className="min-h-[40px] min-w-[36px] rounded-lg hover:bg-rose-500/20 flex items-center justify-center text-zinc-500 hover:text-rose-300 transition-colors"
                            >
                              ×
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => selectNavTab('library')}
                    className="min-h-[40px] px-3 rounded-lg bg-white/5 hover:bg-white/10 text-xs font-medium text-zinc-300 inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Tracks from Library</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => selectNavTab('playlists')}
                    className="text-xs text-amber-400 hover:underline whitespace-nowrap"
                  >
                    Saved ({savedPlaylists.length})
                  </button>
                </div>
              </section>

              {/* 12-Slot Programmable Spotify Stream Selector */}
              <div className="rounded-2xl bg-[#13151A] border border-white/8 p-5 sm:p-6">
                <SpotifyPresetPlayer
                  slots={spotifySlots}
                  activeSlotNumber={activeSpotifySlotNumber}
                  isMicActive={isMicActive}
                  isAndroidAutoConnected={isAndroidAutoConnected}
                  onSelectSlot={handleSelectSpotifySlot}
                  onSaveSlot={handleSaveSpotifySlot}
                  onClearSlot={handleClearSpotifySlot}
                />
              </div>
            </div>
          </div>
        )}

        {/* LIBRARY VIEW */}
        {activeTab === 'library' && (
          <div className="rounded-2xl bg-[#13151A] border border-white/8 p-5 sm:p-6">
            <LibraryAndPlaylists
              library={fullLibrary}
              currentTrackId={currentTrack?.id ?? null}
              queueIds={queueIds}
              activeQueueTracks={activeQueue}
              savedPlaylists={savedPlaylists}
              activeSavedPlaylistNumber={activeSavedPlaylistNumber}
              onPlayTrack={handlePlayLibraryTrack}
              onAddToScratchQueue={handleAddToScratchQueue}
              onSaveActivePlaylist={handleSaveCurrentQueue}
              onPlaySavedPlaylist={handlePlaySavedPlaylist}
              onRequestErasePlaylist={(num) => handleRequestErasePlaylist(num)}
              onDeleteTrack={handleDeleteTrack}
            />
          </div>
        )}

        {/* SAVED PLAYLISTS & SPOTIFY VIEW */}
        {activeTab === 'playlists' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-7 rounded-2xl bg-[#13151A] border border-white/8 p-5 sm:p-6">
              <LibraryAndPlaylists
                library={fullLibrary}
                currentTrackId={currentTrack?.id ?? null}
                queueIds={queueIds}
                activeQueueTracks={activeQueue}
                savedPlaylists={savedPlaylists}
                activeSavedPlaylistNumber={activeSavedPlaylistNumber}
                onPlayTrack={handlePlayLibraryTrack}
                onAddToScratchQueue={handleAddToScratchQueue}
                onSaveActivePlaylist={handleSaveCurrentQueue}
                onPlaySavedPlaylist={handlePlaySavedPlaylist}
                onRequestErasePlaylist={(num) => handleRequestErasePlaylist(num)}
                onDeleteTrack={handleDeleteTrack}
              />
            </div>
            <div className="lg:col-span-5 rounded-2xl bg-[#13151A] border border-white/8 p-5 sm:p-6">
              <SpotifyPresetPlayer
                slots={spotifySlots}
                activeSlotNumber={activeSpotifySlotNumber}
                isMicActive={isMicActive}
                isAndroidAutoConnected={isAndroidAutoConnected}
                onSelectSlot={handleSelectSpotifySlot}
                onSaveSlot={handleSaveSpotifySlot}
                onClearSlot={handleClearSpotifySlot}
              />
            </div>
          </div>
        )}

        {/* AUDIO ROUTING & VOICE SETTINGS VIEW */}
        {activeTab === 'audio' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-7 rounded-2xl bg-[#13151A] border border-white/8 p-5 sm:p-6">
              <HardwareRoutingPanel
                routes={routes}
                activeRoute={activeRoute}
                detectedBrowserOutputs={detectedBrowserOutputs}
                onToggleRouteConnected={handleToggleRouteConnected}
                onReorderRoute={handleReorderRoute}
                onRefreshOutputs={handleRefreshOutputs}
                battery={battery}
                powerMode={powerMode}
                hiFiActive={hiFiActive}
                onChangePowerMode={setPowerMode}
                onSimulateBatteryLevel={(lvl) =>
                  setBattery((prev) => ({
                    ...prev,
                    level: lvl,
                    charging: false,
                    simulatedOverride: true,
                  }))
                }
                onResetBatteryReal={() => {
                  setBattery((prev) => ({ ...prev, simulatedOverride: false }));
                  void subscribeBatteryStatus((realState) => setBattery(realState));
                }}
                eq={eq}
                onChangeEq={setEq}
              />
            </div>

            <div className="lg:col-span-5 rounded-2xl bg-[#13151A] border border-white/8 p-5 sm:p-6">
              <VoiceConsole
                isMicActive={isMicActive}
                onToggleMic={handleToggleMic}
                speechSupported={speechSupported}
                interimTranscript={interimTranscript}
                voiceLogs={voiceLogs}
                pendingConfirmation={pendingConfirmation}
                ttsEnabled={ttsEnabled}
                onToggleTts={handleToggleTts}
                onSubmitVoiceText={handleVoiceCommandText}
                onConfirmErase={(yes) => executeEraseConfirmed(yes)}
                localVoices={localVoices}
                selectedVoiceUri={selectedVoiceUri}
                onSelectVoiceUri={handleSelectVoiceUri}
              />
            </div>
          </div>
        )}
      </main>

      {/* Mobile Elevated Dock Navigation (lifted clear of Android system navigation buttons) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-4 left-3 right-3 z-40 mb-[env(safe-area-inset-bottom)] min-h-[56px] rounded-2xl bg-[#111317]/95 backdrop-blur-md border border-white/12 shadow-2xl grid grid-cols-4 items-center"
      >
        <button
          type="button"
          onClick={() => selectNavTab('player')}
          className={`min-h-[56px] py-1.5 touch-manipulation cursor-pointer flex flex-col items-center justify-center gap-0.5 transition-colors ${
            activeTab === 'player' ? 'text-amber-400' : 'text-zinc-400'
          }`}
        >
          {isMicActive ? <Mic className="w-5 h-5" /> : <MicOff className="w-5 h-5" />}
          <span className="text-[11px] font-medium">Player</span>
        </button>

        <button
          type="button"
          onClick={() => selectNavTab('library')}
          className={`min-h-[56px] py-1.5 touch-manipulation cursor-pointer flex flex-col items-center justify-center gap-0.5 transition-colors ${
            activeTab === 'library' ? 'text-amber-400' : 'text-zinc-400'
          }`}
        >
          <Headphones className="w-5 h-5" />
          <span className="text-[11px] font-medium">Library</span>
        </button>

        <button
          type="button"
          onClick={() => selectNavTab('playlists')}
          className={`min-h-[56px] py-1.5 touch-manipulation cursor-pointer flex flex-col items-center justify-center gap-0.5 transition-colors ${
            activeTab === 'playlists' ? 'text-amber-400' : 'text-zinc-400'
          }`}
        >
          <ListMusic className="w-5 h-5" />
          <span className="text-[11px] font-medium">Playlists</span>
        </button>

        <button
          type="button"
          onClick={() => selectNavTab('audio')}
          className={`min-h-[56px] py-1.5 touch-manipulation cursor-pointer flex flex-col items-center justify-center gap-0.5 transition-colors ${
            activeTab === 'audio' ? 'text-amber-400' : 'text-zinc-400'
          }`}
        >
          <Sliders className="w-5 h-5" />
          <span className="text-[11px] font-medium">Audio</span>
        </button>
      </nav>
    </div>
  );
}
