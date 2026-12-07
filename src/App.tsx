import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  ChevronDown,
  ChevronUp,
  Disc3,
  Gauge,
  Headphones,
  ListMusic,
  Mic,
  MicOff,
  Moon,
  Pause,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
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
import { VoiceConsole } from './components/VoiceConsole';
import { BUILTIN_TRACKS, DEFAULT_OUTPUT_ROUTES } from './data/library';
import { audioEngine, EQ_PRESETS, EqBands } from './services/audioEngine';
import { inspectAndImportAudioFile } from './services/codecEngine';
import {
  createRadioTrack,
  episodeToTrack,
  fetchPodcastRss,
  PRESET_PODCAST_FEEDS,
} from './services/mediaFeedService';
import {
  deleteLocalTrackFromDb,
  loadBookmarks,
  loadLocalTrackEntriesFromDb,
  loadPlaybackSpeed,
  loadPodcastSubscriptions,
  loadRadioStations,
  loadResumePositions,
  saveBookmarks,
  saveLocalTrackToDb,
  savePlaybackSpeed,
  savePodcastSubscriptions,
  saveRadioStations,
  saveResumePositions,
  updateLocalTrackMetadataInDb,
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
  Bookmark,
  MediaCategory,
  OutputDeviceType,
  OutputRoute,
  PendingConfirmation,
  PodcastSubscription,
  PowerMode,
  SavedPlaylist,
  SleepTimerOption,
  Track,
  VoiceLogEntry,
} from './types/audio';

type NavTab = 'player' | 'library' | 'playlists' | 'audio';

const SPEED_OPTIONS = [0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 2.5];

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
const STORAGE_QUEUE_KEY = 'apollo_active_queue_v1';
const VOICE_PAUSE_BUFFER_MS = 1400;

function formatTime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function shouldAutoResumeTrack(track: Track | null | undefined): boolean {
  if (!track || track.isLiveStream) return false;
  if (
    track.mediaCategory === 'audiobook' ||
    track.mediaCategory === 'podcast' ||
    track.sourceType === 'podcast-episode' ||
    track.format === 'M4B'
  ) {
    return true;
  }
  return Boolean(track.chapters && track.chapters.length > 0);
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('player');

  const selectNavTab = useCallback((tab: NavTab) => {
    setActiveTab(tab);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, []);

  // Audio Library (local device files via IndexedDB + Podcasts + Internet Radio)
  const [localTracks, setLocalTracks] = useState<Track[]>(BUILTIN_TRACKS);
  const [podcastSubscriptions, setPodcastSubscriptions] = useState<PodcastSubscription[]>(() =>
    loadPodcastSubscriptions()
  );
  const [radioStations, setRadioStations] = useState<Track[]>(() => loadRadioStations());

  const podcastTracks = useMemo(
    () =>
      podcastSubscriptions.flatMap((feed) =>
        feed.episodes.slice(0, 25).map((ep) => episodeToTrack(feed, ep))
      ),
    [podcastSubscriptions]
  );

  const fullLibrary = useMemo(
    () => [...localTracks, ...podcastTracks, ...radioStations],
    [localTracks, podcastTracks, radioStations]
  );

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

  // Playback State + Spoken Media State (Speed, Resume Positions, Bookmarks, Sleep Timer)
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [volume, setVolume] = useState(0.82);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(() => loadPlaybackSpeed());
  const [resumePositions, setResumePositions] = useState<Record<string, number>>(() =>
    loadResumePositions()
  );
  const [bookmarks, setBookmarks] = useState<Bookmark[]>(() => loadBookmarks());
  const [sleepTimer, setSleepTimer] = useState<SleepTimerOption>('off');
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);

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
  const currentTimeRef = useRef(0);
  const isMicActiveRef = useRef(false);
  const isTtsSpeakingRef = useRef(false);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const utteranceBufferRef = useRef<string[][]>([]);
  const utteranceTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeQueueRef = useRef<Track[]>([]);
  const currentIndexRef = useRef(0);
  const sleepTimerRef = useRef<SleepTimerOption>('off');
  const resumePositionsRef = useRef<Record<string, number>>(resumePositions);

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
    sleepTimerRef.current = sleepTimer;
  }, [sleepTimer]);

  useEffect(() => {
    resumePositionsRef.current = resumePositions;
    saveResumePositions(resumePositions);
  }, [resumePositions]);

  // Persist bookmarks, speed, podcasts, and radio stations
  useEffect(() => {
    saveBookmarks(bookmarks);
  }, [bookmarks]);

  useEffect(() => {
    savePlaybackSpeed(playbackSpeed);
    audioEngine.setPlaybackSpeed(playbackSpeed);
  }, [playbackSpeed]);

  useEffect(() => {
    savePodcastSubscriptions(podcastSubscriptions);
  }, [podcastSubscriptions]);

  useEffect(() => {
    saveRadioStations(radioStations);
  }, [radioStations]);

  // Hydrate persisted imported local tracks from IndexedDB on startup
  useEffect(() => {
    let active = true;
    void loadLocalTrackEntriesFromDb().then((entries) => {
      if (!active || entries.length === 0) return;
      const storedTracks = entries.map((e) => e.track);
      setLocalTracks((prev) => {
        const existingIds = new Set(prev.map((t) => t.id));
        const fresh = storedTracks.filter((t) => !existingIds.has(t.id));
        return fresh.length > 0 ? [...prev, ...fresh] : prev;
      });
    });
    return () => {
      active = false;
    };
  }, []);

  // Seed official NPR & BBC preset podcasts once on first launch
  useEffect(() => {
    const SEED_KEY = 'apollo_preset_podcasts_seeded_v1';
    try {
      if (localStorage.getItem(SEED_KEY) || podcastSubscriptions.length > 0) return;
      localStorage.setItem(SEED_KEY, '1');
    } catch {
      return;
    }

    let active = true;
    const defaultPresets = PRESET_PODCAST_FEEDS.filter(
      (p) => p.id === 'preset-npr-up-first' || p.id === 'preset-bbc-global-news'
    );
    for (const preset of defaultPresets) {
      void fetchPodcastRss(preset.feedUrl)
        .then((feed) => {
          if (!active) return;
          setPodcastSubscriptions((prev) =>
            prev.some((p) => p.feedUrl === feed.feedUrl) ? prev : [...prev, feed]
          );
        })
        .catch(() => {
          // Silently skip in browser preview if remote feed blocks CORS; remains 1-tap preset in Podcasts & Radio
        });
    }
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist playlists & active queue locally
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PLAYLISTS_KEY, JSON.stringify(savedPlaylists));
    } catch {
      // ignore
    }
  }, [savedPlaylists]);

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

  // Track advancement on natural end + continuous auto-resume saving for spoken media
  const lastSavedBucketRef = useRef(-1);

  useEffect(() => {
    audioEngine.setCallbacks(
      (t) => {
        setCurrentTimeSec(t);
        const cur = activeQueueRef.current[currentIndexRef.current];
        if (shouldAutoResumeTrack(cur) && t > 2) {
          const bucket = Math.floor(t / 3);
          if (bucket !== lastSavedBucketRef.current) {
            lastSavedBucketRef.current = bucket;
            setResumePositions((prev) => ({
              ...prev,
              [cur.id]: Math.floor(t),
            }));
          }
        }
      },
      () => {
        const q = activeQueueRef.current;
        const idx = currentIndexRef.current;
        const finishedTrack = q[idx];
        if (finishedTrack && shouldAutoResumeTrack(finishedTrack)) {
          setResumePositions((prev) => {
            const next = { ...prev };
            delete next[finishedTrack.id];
            return next;
          });
        }

        if (sleepTimerRef.current === 'end_of_track') {
          setIsPlaying(false);
          setSleepTimer('off');
          setSleepRemainingSec(null);
          setStatusNotice('Sleep timer finished at end of track.');
          return;
        }

        if (q.length === 0) {
          setIsPlaying(false);
          return;
        }
        if (idx + 1 < q.length) {
          const nextIdx = idx + 1;
          const nextTrack = q[nextIdx];
          const nextStart = shouldAutoResumeTrack(nextTrack)
            ? resumePositionsRef.current[nextTrack.id] ?? 0
            : 0;
          setCurrentTrackIndex(nextIdx);
          setCurrentTimeSec(nextStart);
          audioEngine.loadTrack(nextTrack, nextStart);
          if (!isMicActiveRef.current) {
            audioEngine.play(nextTrack, nextStart);
            setIsPlaying(true);
          } else {
            pendingResumeRef.current = true;
            setIsPlaying(false);
          }
        } else {
          setIsPlaying(false);
          setCurrentTimeSec(0);
        }
      },
      (trackId, actualDurationSec) => {
        setPodcastSubscriptions((prev) =>
          prev.map((feed) => ({
            ...feed,
            episodes: feed.episodes.map((ep) =>
              `podcast-${feed.id}-${ep.audioUrl}` === trackId && actualDurationSec > 0
                ? { ...ep, durationSec: actualDurationSec }
                : ep
            ),
          }))
        );
      }
    );
  }, []);

  // Sleep timer countdown ticker
  useEffect(() => {
    if (sleepTimer === 'off' || sleepTimer === 'end_of_track' || !isPlaying) return;
    const id = window.setInterval(() => {
      setSleepRemainingSec((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          audioEngine.pause();
          setIsPlaying(false);
          setSleepTimer('off');
          setStatusNotice('Sleep timer finished — playback paused.');
          return null;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [sleepTimer, isPlaying]);

  const initialLoadedRef = useRef(false);

  // Load initial track cleanly (restoring resume position for audiobooks/podcasts)
  useEffect(() => {
    if (!initialLoadedRef.current && currentTrack) {
      initialLoadedRef.current = true;
      pendingTrackRef.current = currentTrack;
      const startAt = shouldAutoResumeTrack(currentTrack)
        ? resumePositionsRef.current[currentTrack.id] ?? 0
        : 0;
      setCurrentTimeSec(startAt);
      audioEngine.loadTrack(currentTrack, startAt);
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

  const saveCurrentResumeCheckpoint = useCallback(() => {
    const cur = activeQueueRef.current[currentIndexRef.current];
    if (cur && shouldAutoResumeTrack(cur) && currentTimeRef.current > 2) {
      setResumePositions((prev) => ({
        ...prev,
        [cur.id]: Math.floor(currentTimeRef.current),
      }));
    }
  }, []);

  const applySleepTimerOption = useCallback((option: SleepTimerOption) => {
    setSleepTimer(option);
    if (option === '15m') setSleepRemainingSec(15 * 60);
    else if (option === '30m') setSleepRemainingSec(30 * 60);
    else if (option === '60m') setSleepRemainingSec(60 * 60);
    else setSleepRemainingSec(null);
  }, []);

  const handleAddBookmarkAtCurrent = useCallback(
    (customTitle?: string): Bookmark | null => {
      if (!currentTrack || currentTrack.isLiveStream) return null;
      const pos = Math.floor(currentTimeRef.current);
      const activeChapter = currentTrack.chapters?.reduce<string | undefined>(
        (acc, ch) => (ch.startSec <= pos ? ch.title : acc),
        undefined
      );
      const bm: Bookmark = {
        id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        trackId: currentTrack.id,
        title:
          customTitle ||
          (activeChapter ? `${activeChapter} (${formatTime(pos)})` : `Bookmark at ${formatTime(pos)}`),
        positionSec: pos,
        createdAt: Date.now(),
      };
      setBookmarks((prev) => [bm, ...prev]);
      setStatusNotice(`Saved bookmark at ${formatTime(pos)}.`);
      return bm;
    },
    [currentTrack]
  );

  const playTrackImmediately = useCallback(
    (track: Track, explicitStartSec?: number, notice?: string) => {
      saveCurrentResumeCheckpoint();
      deactivateMic();
      const startAtSec =
        typeof explicitStartSec === 'number'
          ? explicitStartSec
          : shouldAutoResumeTrack(track)
            ? resumePositionsRef.current[track.id] ?? 0
            : 0;
      pendingTrackRef.current = track;
      pendingResumeRef.current = false;
      setCurrentTimeSec(startAtSec);
      audioEngine.ensureContext();
      audioEngine.loadTrack(track, startAtSec);
      audioEngine.play(track, startAtSec);
      setIsPlaying(true);
      if (notice) {
        appendVoiceLog('apollo', notice);
        setStatusNotice(notice);
      }
    },
    [deactivateMic, appendVoiceLog, saveCurrentResumeCheckpoint]
  );

  const toggleMicOffAndResumeIfPending = useCallback(() => {
    deactivateMic();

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
  }, [deactivateMic, currentTrack]);

  const handleVoiceCommandAlternatives = useCallback(
    (alternatives: string[]) => {
      const cleanedAlts = alternatives.map((a) => a.trim()).filter(Boolean);
      if (cleanedAlts.length === 0) return;

      const { action, matchedTranscript } = parseVoiceAlternatives(
        cleanedAlts,
        fullLibrary,
        pendingConfirmation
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

        case 'new_playlist_empty':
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
          const musicTracks = action.tracks.filter(
            (t) =>
              t.sourceType !== 'radio-stream' &&
              (t.mediaCategory ?? 'music') === 'music'
          );
          const chosen = musicTracks.length > 0 ? musicTracks : action.tracks;
          const newIds = chosen.map((t) => t.id);
          setQueueIds(newIds);
          setCurrentTrackIndex(0);
          setActiveSavedPlaylistNumber(null);

          const missNote =
            action.unmatched.length > 0
              ? ` Skipped unmatched: ${action.unmatched.join(', ')}.`
              : '';
          playTrackImmediately(
            chosen[0],
            0,
            `Playing new playlist (${chosen.length} tracks) starting with ${chosen[0].title}.${missNote}`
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
            const resumeAt = shouldAutoResumeTrack(track)
              ? resumePositionsRef.current[track.id] ?? 0
              : 0;
            setQueueIds([track.id]);
            setCurrentTrackIndex(0);
            setActiveSavedPlaylistNumber(null);
            playTrackImmediately(
              track,
              resumeAt,
              resumeAt > 5
                ? `Resuming ${track.title} at ${formatTime(resumeAt)}.`
                : `Playing ${track.title}.`
            );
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
          saveCurrentResumeCheckpoint();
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
          playTrackImmediately(nextTrack, undefined, `Playing next track: ${nextTrack.title}.`);
          return;
        }

        case 'transport_prev': {
          if (activeQueue.length === 0) return;
          const prevIdx =
            (currentTrackIndex - 1 + activeQueue.length) % activeQueue.length;
          const prevTrack = activeQueue[prevIdx];
          setCurrentTrackIndex(prevIdx);
          playTrackImmediately(prevTrack, undefined, `Playing previous track: ${prevTrack.title}.`);
          return;
        }

        case 'skip_seconds': {
          if (!currentTrack || currentTrack.isLiveStream) {
            speakApollo('Quick jump is unavailable on live radio streams.');
            return;
          }
          const nextPos = audioEngine.skipBy(action.deltaSec);
          setCurrentTimeSec(nextPos);
          const dirLabel = action.deltaSec >= 0 ? 'Skipped forward' : 'Rewound';
          const msg = `${dirLabel} ${Math.abs(action.deltaSec)} seconds to ${formatTime(nextPos)}.`;
          appendVoiceLog('apollo', msg);
          setStatusNotice(msg);
          return;
        }

        case 'set_speed': {
          setPlaybackSpeed(action.speed);
          const msg = `Playback speed set to ${action.speed}x.`;
          appendVoiceLog('apollo', msg);
          setStatusNotice(msg);
          return;
        }

        case 'set_sleep_timer': {
          applySleepTimerOption(action.option);
          const label =
            action.option === 'off'
              ? 'Sleep timer turned off.'
              : action.option === 'end_of_track'
                ? 'Sleep timer set for end of track.'
                : `Sleep timer set for ${action.option.replace('m', ' minutes')}.`;
          speakApollo(label);
          return;
        }

        case 'add_bookmark': {
          const bm = handleAddBookmarkAtCurrent();
          if (bm) {
            speakApollo(`Bookmark saved at ${formatTime(bm.positionSec)}.`);
          } else {
            speakApollo('Start an audiobook, podcast, or track to add a bookmark.');
          }
          return;
        }

        case 'unknown':
        default:
          speakApollo(
            'Command not recognized. Try NEW PLAYLIST [Song 1] THEN ..., SKIP FORWARD 30, REWIND 15, SPEED 1.5, BOOKMARK, or SLEEP TIMER 30.'
          );
      }
    },
    [
      appendVoiceLog,
      fullLibrary,
      pendingConfirmation,
      executeEraseConfirmed,
      speakApollo,
      playTrackImmediately,
      toggleMicOffAndResumeIfPending,
      activeQueue,
      savedPlaylists,
      activeSavedPlaylistNumber,
      currentTrack,
      currentTrackIndex,
      saveCurrentResumeCheckpoint,
      applySleepTimerOption,
      handleAddBookmarkAtCurrent,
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

  useEffect(() => {
    voiceAltsHandlerRef.current = handleVoiceCommandAlternatives;
    fullLibraryRef.current = fullLibrary;
    pendingConfirmRef.current = pendingConfirmation;
  }, [handleVoiceCommandAlternatives, fullLibrary, pendingConfirmation]);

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
                  pendingConfirmRef.current
                );
                if (
                  quick.type === 'mic_off' ||
                  quick.type === 'confirm_yes' ||
                  quick.type === 'confirm_no' ||
                  quick.type === 'transport_pause' ||
                  quick.type === 'transport_next' ||
                  quick.type === 'transport_prev' ||
                  quick.type === 'skip_seconds' ||
                  quick.type === 'set_speed' ||
                  quick.type === 'set_sleep_timer' ||
                  quick.type === 'add_bookmark' ||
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
    if (isMicActive) {
      deactivateMic();
      pendingResumeRef.current = false;
      audioEngine.play(currentTrack, currentTimeSec);
      setIsPlaying(true);
      setStatusNotice(`Playing: ${currentTrack.title}`);
      return;
    }
    if (isPlaying) {
      saveCurrentResumeCheckpoint();
      audioEngine.pause();
      setIsPlaying(false);
      pendingResumeRef.current = false;
    } else {
      audioEngine.play(currentTrack, currentTimeSec);
      setIsPlaying(true);
    }
  };

  const handleSkipSeconds = (deltaSec: number) => {
    if (!currentTrack || currentTrack.isLiveStream) return;
    const next = audioEngine.skipBy(deltaSec);
    setCurrentTimeSec(next);
    if (shouldAutoResumeTrack(currentTrack)) {
      setResumePositions((prev) => ({
        ...prev,
        [currentTrack.id]: Math.floor(next),
      }));
    }
  };

  const handleNextTrack = () => {
    if (activeQueue.length === 0) return;
    saveCurrentResumeCheckpoint();
    const nextIdx = (currentTrackIndex + 1) % activeQueue.length;
    const nextTrack = activeQueue[nextIdx];
    const startAt = shouldAutoResumeTrack(nextTrack)
      ? resumePositionsRef.current[nextTrack.id] ?? 0
      : 0;
    setCurrentTrackIndex(nextIdx);
    setCurrentTimeSec(startAt);
    pendingTrackRef.current = nextTrack;
    audioEngine.loadTrack(nextTrack, startAt);
    if (isPlaying || isMicActive) {
      deactivateMic();
      pendingResumeRef.current = false;
      audioEngine.play(nextTrack, startAt);
      setIsPlaying(true);
    }
  };

  const handlePrevTrack = () => {
    if (activeQueue.length === 0) return;
    if (currentTimeSec > 4 && !currentTrack?.isLiveStream) {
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
    saveCurrentResumeCheckpoint();
    const prevIdx =
      (currentTrackIndex - 1 + activeQueue.length) % activeQueue.length;
    const prevTrack = activeQueue[prevIdx];
    const startAt = shouldAutoResumeTrack(prevTrack)
      ? resumePositionsRef.current[prevTrack.id] ?? 0
      : 0;
    setCurrentTrackIndex(prevIdx);
    setCurrentTimeSec(startAt);
    pendingTrackRef.current = prevTrack;
    audioEngine.loadTrack(prevTrack, startAt);
    if (isPlaying || isMicActive) {
      deactivateMic();
      pendingResumeRef.current = false;
      audioEngine.play(prevTrack, startAt);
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
    saveCurrentResumeCheckpoint();
    deactivateMic();
    const startAt = shouldAutoResumeTrack(trk)
      ? resumePositionsRef.current[trk.id] ?? 0
      : 0;
    setCurrentTrackIndex(idx);
    setCurrentTimeSec(startAt);
    pendingResumeRef.current = false;
    audioEngine.loadTrack(trk, startAt);
    audioEngine.play(trk, startAt);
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
    saveCurrentResumeCheckpoint();
    deactivateMic();
    const startAt = shouldAutoResumeTrack(track)
      ? resumePositionsRef.current[track.id] ?? 0
      : 0;
    setQueueIds([track.id]);
    setCurrentTrackIndex(0);
    setCurrentTimeSec(startAt);
    setActiveSavedPlaylistNumber(null);
    pendingResumeRef.current = false;
    audioEngine.loadTrack(track, startAt);
    audioEngine.play(track, startAt);
    setIsPlaying(true);
    if (startAt > 5) {
      setStatusNotice(`Resuming "${track.title}" at ${formatTime(startAt)}.`);
    }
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
      imported.push(trk);
    }
    setLocalTracks((prev) => [...imported, ...prev]);
    if (imported.length > 0) {
      const chapterTotal = imported.reduce(
        (acc, t) => acc + (t.chapters?.length ?? 0),
        0
      );
      setStatusNotice(
        `Saved ${imported.length} ${imported.length === 1 ? 'item' : 'items'} (${imported
          .map((t) => t.format)
          .join(', ')}${chapterTotal > 0 ? `, ${chapterTotal} chapters` : ''}) to device library.`
      );
      selectNavTab('library');
    }
    e.target.value = '';
  };

  const handleUpdateTrackCategory = useCallback(
    (trackId: string, category: MediaCategory) => {
      setLocalTracks((prev) =>
        prev.map((t) => {
          if (t.id !== trackId) return t;
          const updated: Track = {
            ...t,
            mediaCategory: category,
            genre:
              category === 'audiobook'
                ? 'Audiobook'
                : category === 'podcast'
                  ? 'Podcast'
                  : t.format === 'FLAC' || t.format === 'ALAC' || t.format === 'AIFF'
                    ? 'Hi-Res Local'
                    : 'Local Audio',
          };
          void updateLocalTrackMetadataInDb(updated);
          return updated;
        })
      );
      setStatusNotice(`Moved track to ${category} shelf.`);
    },
    []
  );

  const handleSubscribePodcast = useCallback(async (feedUrl: string) => {
    const feed = await fetchPodcastRss(feedUrl);
    setPodcastSubscriptions((prev) => {
      const filtered = prev.filter((p) => p.feedUrl !== feed.feedUrl);
      return [feed, ...filtered];
    });
    setStatusNotice(`Subscribed to podcast "${feed.title}" (${feed.episodes.length} episodes).`);
  }, []);

  const handleRefreshPodcast = useCallback(async (existingFeed: PodcastSubscription) => {
    const refreshed = await fetchPodcastRss(existingFeed.feedUrl);
    setPodcastSubscriptions((prev) =>
      prev.map((p) => (p.id === existingFeed.id ? refreshed : p))
    );
    setStatusNotice(`Refreshed "${refreshed.title}".`);
  }, []);

  const handleRemovePodcast = useCallback((feedId: string) => {
    setPodcastSubscriptions((prev) => prev.filter((p) => p.id !== feedId));
    setStatusNotice('Unsubscribed from podcast feed.');
  }, []);

  const handleAddRadioStation = useCallback(
    async (name: string, streamUrl: string, genre: string) => {
      const station = createRadioTrack(name, streamUrl, genre);
      setRadioStations((prev) => [station, ...prev]);
      setStatusNotice(`Added internet radio station "${station.title}".`);
    },
    []
  );

  const handleRemoveRadioStation = useCallback((stationId: string) => {
    setRadioStations((prev) => prev.filter((s) => s.id !== stationId));
    setStatusNotice('Removed internet radio station.');
  }, []);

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

  const voiceEqActive =
    eq.bass === EQ_PRESETS.voice_clarity.bands.bass &&
    eq.mid === EQ_PRESETS.voice_clarity.bands.mid &&
    eq.treble === EQ_PRESETS.voice_clarity.bands.treble;

  const currentTrackBookmarks = useMemo(
    () => (currentTrack ? bookmarks.filter((b) => b.trackId === currentTrack.id) : []),
    [bookmarks, currentTrack]
  );

  return (
    <div className="min-h-screen bg-[#0B0C0E] text-[#F4F4F5] flex flex-col pb-28 md:pb-8">
      {/* Hidden multi-codec local file importer */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".mp3,.flac,.wav,.aac,.alac,.m4a,.m4b,.aiff,.aif,.ogg,.opus,audio/*"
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
                    {currentTrack.isLiveStream ? (
                      <div className="flex items-center justify-between text-xs font-mono text-amber-400 py-1">
                        <span>LIVE INTERNET RADIO STREAM</span>
                        <span>{formatTime(currentTimeSec)} elapsed</span>
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        <input
                          type="range"
                          aria-label="Track playback position"
                          min={0}
                          max={Math.max(1, currentTrack.durationSec)}
                          value={Math.min(currentTimeSec, Math.max(1, currentTrack.durationSec))}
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
                    )}

                    {/* Tactile Transport Buttons (-15s / +30s Quick Jumps) + Volume */}
                    <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
                      <div className="flex items-center gap-2 sm:gap-2.5">
                        <button
                          type="button"
                          onClick={handlePrevTrack}
                          aria-label="Reverse or previous track"
                          className="min-h-[46px] min-w-[44px] rounded-xl bg-white/6 hover:bg-white/12 text-zinc-100 flex items-center justify-center transition-colors"
                        >
                          <SkipBack className="w-4 h-4" />
                        </button>

                        {!currentTrack.isLiveStream && (
                          <button
                            type="button"
                            onClick={() => handleSkipSeconds(-15)}
                            aria-label="Rewind 15 seconds"
                            className="min-h-[46px] px-2.5 rounded-xl bg-white/6 hover:bg-white/12 text-zinc-200 text-xs font-mono inline-flex items-center gap-1 transition-colors"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>15s</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={handlePlayPause}
                          aria-label={isPlaying ? 'Pause playback' : 'Play track'}
                          className="min-h-[50px] min-w-[64px] px-5 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 transition-colors bg-amber-500 hover:bg-amber-400 text-zinc-950"
                        >
                          {isPlaying ? (
                            <Pause className="w-5 h-5 fill-current" />
                          ) : (
                            <Play className="w-5 h-5 fill-current" />
                          )}
                        </button>

                        {!currentTrack.isLiveStream && (
                          <button
                            type="button"
                            onClick={() => handleSkipSeconds(30)}
                            aria-label="Skip forward 30 seconds"
                            className="min-h-[46px] px-2.5 rounded-xl bg-white/6 hover:bg-white/12 text-zinc-200 text-xs font-mono inline-flex items-center gap-1 transition-colors"
                          >
                            <span>30s</span>
                            <RotateCw className="w-3.5 h-3.5" />
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={handleNextTrack}
                          aria-label="Forward or next track"
                          className="min-h-[46px] min-w-[44px] rounded-xl bg-white/6 hover:bg-white/12 text-zinc-100 flex items-center justify-center transition-colors"
                        >
                          <SkipForward className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="flex items-center gap-2.5 min-w-[140px] flex-1 max-w-[200px]">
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

                    {/* Audiobook & Spoken Media Controls: Speed, Sleep Timer, Voice Clarity EQ, Bookmark */}
                    <div className="pt-2 border-t border-white/8 flex flex-wrap items-center gap-2 text-xs">
                      {!currentTrack.isLiveStream && (
                        <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/8 text-zinc-300">
                          <Gauge className="w-3.5 h-3.5 text-amber-400" />
                          <select
                            aria-label="Playback speed"
                            value={playbackSpeed}
                            onChange={(e) => setPlaybackSpeed(Number(e.target.value))}
                            className="bg-transparent font-mono text-xs text-zinc-100 focus:outline-none"
                          >
                            {SPEED_OPTIONS.map((spd) => (
                              <option key={spd} value={spd} className="bg-[#14161A]">
                                {spd}x
                              </option>
                            ))}
                          </select>
                        </label>
                      )}

                      <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/8 text-zinc-300">
                        <Moon className="w-3.5 h-3.5 text-amber-400" />
                        <select
                          aria-label="Sleep timer"
                          value={sleepTimer}
                          onChange={(e) =>
                            applySleepTimerOption(e.target.value as SleepTimerOption)
                          }
                          className="bg-transparent text-xs text-zinc-100 focus:outline-none"
                        >
                          <option value="off" className="bg-[#14161A]">Sleep Off</option>
                          <option value="15m" className="bg-[#14161A]">Sleep 15m</option>
                          <option value="30m" className="bg-[#14161A]">Sleep 30m</option>
                          <option value="60m" className="bg-[#14161A]">Sleep 60m</option>
                          <option value="end_of_track" className="bg-[#14161A]">End of Track</option>
                        </select>
                        {sleepRemainingSec !== null && (
                          <span className="font-mono text-[11px] text-amber-300 tabular-nums">
                            ({formatTime(sleepRemainingSec)})
                          </span>
                        )}
                      </label>

                      <button
                        type="button"
                        onClick={() =>
                          setEq(
                            voiceEqActive
                              ? { ...EQ_PRESETS.flat.bands }
                              : { ...EQ_PRESETS.voice_clarity.bands }
                          )
                        }
                        className={`min-h-[34px] px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                          voiceEqActive
                            ? 'bg-amber-500 text-zinc-950 border-amber-400 font-semibold'
                            : 'bg-white/5 hover:bg-white/10 border-white/8 text-zinc-300'
                        }`}
                      >
                        Voice EQ
                      </button>

                      {!currentTrack.isLiveStream && (
                        <button
                          type="button"
                          onClick={() => handleAddBookmarkAtCurrent()}
                          className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/8 text-zinc-200 inline-flex items-center gap-1.5 transition-colors"
                        >
                          <BookmarkPlus className="w-3.5 h-3.5 text-amber-400" />
                          <span>Bookmark</span>
                        </button>
                      )}
                    </div>

                    {/* Chapters & Bookmarks Shelf */}
                    {((currentTrack.chapters && currentTrack.chapters.length > 0) ||
                      currentTrackBookmarks.length > 0) && (
                      <div className="pt-3 border-t border-white/8 space-y-3">
                        {currentTrack.chapters && currentTrack.chapters.length > 0 && (
                          <div className="space-y-1.5">
                            <p className="text-xs font-semibold text-zinc-300">
                              Chapters ({currentTrack.chapters.length})
                            </p>
                            <div className="max-h-36 overflow-y-auto divide-y divide-white/6 rounded-lg border border-white/8 bg-[#101216]">
                              {currentTrack.chapters.map((ch, idx) => {
                                const nextStart =
                                  currentTrack.chapters?.[idx + 1]?.startSec ??
                                  Number.MAX_SAFE_INTEGER;
                                const isCurrentChapter =
                                  currentTimeSec >= ch.startSec &&
                                  currentTimeSec < nextStart;
                                return (
                                  <button
                                    key={ch.id}
                                    type="button"
                                    onClick={() => {
                                      setCurrentTimeSec(ch.startSec);
                                      audioEngine.seek(ch.startSec);
                                      if (!isPlaying) {
                                        audioEngine.play(currentTrack, ch.startSec);
                                        setIsPlaying(true);
                                      }
                                    }}
                                    className={`w-full px-3 py-2 flex items-center justify-between gap-3 text-left text-xs transition-colors ${
                                      isCurrentChapter
                                        ? 'bg-amber-500/12 text-amber-300 font-medium'
                                        : 'text-zinc-300 hover:bg-white/5'
                                    }`}
                                  >
                                    <span className="truncate">{ch.title}</span>
                                    <span className="font-mono text-[11px] tabular-nums text-zinc-400 shrink-0">
                                      {formatTime(ch.startSec)}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {currentTrackBookmarks.length > 0 && (
                          <div className="space-y-1.5">
                            <p className="text-xs font-semibold text-zinc-300">
                              Saved Bookmarks ({currentTrackBookmarks.length})
                            </p>
                            <div className="space-y-1">
                              {currentTrackBookmarks.map((bm) => (
                                <div
                                  key={bm.id}
                                  className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-[#101216] border border-white/8 text-xs"
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setCurrentTimeSec(bm.positionSec);
                                      audioEngine.seek(bm.positionSec);
                                      if (!isPlaying) {
                                        audioEngine.play(currentTrack, bm.positionSec);
                                        setIsPlaying(true);
                                      }
                                    }}
                                    className="flex-1 min-w-0 text-left text-zinc-200 hover:text-amber-300 truncate"
                                  >
                                    {bm.title}
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={`Delete bookmark ${bm.title}`}
                                    onClick={() =>
                                      setBookmarks((prev) =>
                                        prev.filter((item) => item.id !== bm.id)
                                      )
                                    }
                                    className="text-zinc-500 hover:text-rose-300 px-1.5"
                                  >
                                    ×
                                  </button>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="py-10 text-center space-y-4">
                    <div className="space-y-1.5">
                      <p className="text-sm font-medium text-zinc-200">
                        No track loaded in the active player.
                      </p>
                      <p className="text-xs text-zinc-400 max-w-md mx-auto">
                        Use Import Audio in the top bar for Music &amp; Audiobooks (.m4b, .flac, .alac, .wav, .aiff, .mp3, .aac, .ogg) or open Library to subscribe to Podcast RSS &amp; Internet Radio.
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
            </div>
          </div>
        )}

        {/* LIBRARY VIEW */}
        {activeTab === 'library' && (
          <div className="rounded-2xl bg-[#13151A] border border-white/8 p-5 sm:p-6">
            <LibraryAndPlaylists
              library={fullLibrary}
              podcasts={podcastSubscriptions}
              radioStations={radioStations}
              resumePositions={resumePositions}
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
              onUpdateTrackCategory={handleUpdateTrackCategory}
              onSubscribePodcast={handleSubscribePodcast}
              onRefreshPodcast={handleRefreshPodcast}
              onRemovePodcast={handleRemovePodcast}
              onAddRadioStation={handleAddRadioStation}
              onRemoveRadioStation={handleRemoveRadioStation}
            />
          </div>
        )}

        {/* SAVED PLAYLISTS VIEW */}
        {activeTab === 'playlists' && (
          <div className="rounded-2xl bg-[#13151A] border border-white/8 p-5 sm:p-6">
            <LibraryAndPlaylists
              library={fullLibrary}
              podcasts={podcastSubscriptions}
              radioStations={radioStations}
              resumePositions={resumePositions}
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
              onUpdateTrackCategory={handleUpdateTrackCategory}
              onSubscribePodcast={handleSubscribePodcast}
              onRefreshPodcast={handleRefreshPodcast}
              onRemovePodcast={handleRemovePodcast}
              onAddRadioStation={handleAddRadioStation}
              onRemoveRadioStation={handleRemoveRadioStation}
            />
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
