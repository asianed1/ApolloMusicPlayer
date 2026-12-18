import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Disc3,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Square,
  Upload,
  Volume2,
} from 'lucide-react';
import { HardwareRoutingPanel } from './components/HardwareRoutingPanel';
import { TabbedMediaLibrary } from './components/TabbedMediaLibrary';
import { SpectrumVisualizer } from './components/SpectrumVisualizer';
import { BUILTIN_TRACKS, DEFAULT_OUTPUT_ROUTES } from './data/library';
import {
  deleteNativeTrackFromAndroidAuto,
  getNativeMediaVolume,
  getNativeSyncedTrackIds,
  getResumePositionsFromAndroidAuto,
  isNativeAndroid,
  NativeAudioOutputsSnapshot,
  selectNativeAudioOutput,
  setNativeMediaVolume,
  setNativePreampDb,
  subscribeNativeAudioOutputs,
  syncCatalogToAndroidAuto,
  syncTrackBlobToAndroidAuto,
} from './services/androidAutoBridge';
import { audioEngine, EqBands } from './services/audioEngine';
import {
  DirectUsbCapability,
  getDirectUsbCapability,
  pauseDirectUsbPcmPlayback,
  resumeDirectUsbPcmPlayback,
  seekDirectUsbPcmPlayback,
  startDirectUsbPcmPlayback,
  stopDirectUsbPcmPlayback,
  subscribeDirectUsbEvents,
} from './services/directUsbAudioBridge';
import { inspectAndImportAudioFile } from './services/codecEngine';
import {
  createRadioTrack,
  episodeToTrack,
  fetchPodcastRss,
  PRESET_PODCAST_FEEDS,
  PRESET_RADIO_STATIONS,
} from './services/mediaFeedService';
import {
  deleteLocalTrackFromDb,
  loadLocalTrackEntriesFromDb,
  loadPlaybackSpeed,
  loadPodcastSubscriptions,
  loadRadioStations,
  loadResumePositions,
  saveLocalTrackToDb,
  savePlaybackSpeed,
  savePodcastSubscriptions,
  saveRadioStations,
  saveResumePositions,
} from './services/localLibraryStore';
import {
  probeBrowserAudioOutputs,
  promptBrowserAudioOutput,
  resolveActiveOutputRoute,
  subscribeBatteryStatus,
} from './services/hardwareService';
import {
  BatteryState,
  OutputDeviceType,
  OutputRoute,
  PodcastSubscription,
  SavedPlaylist,
  Track,
} from './types/audio';

const SPEED_OPTIONS = [0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 2.5];
const STORAGE_PLAYLISTS_KEY = 'apollo_saved_playlists_v1';
const STORAGE_QUEUE_KEY = 'apollo_active_queue_v1';
const STORAGE_PREAMP_KEY = 'apollo_preamp_db_v1';
const STORAGE_DIRECT_USB_KEY = 'apollo_direct_usb_pcm_v1';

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

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [volume, setVolume] = useState(1.0);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(() => loadPlaybackSpeed());
  const [resumePositions, setResumePositions] = useState<Record<string, number>>(() =>
    loadResumePositions()
  );

  const [routes, setRoutes] = useState<OutputRoute[]>(DEFAULT_OUTPUT_ROUTES);
  const [outputNotice, setOutputNotice] = useState<string | null>(null);
  const [battery, setBattery] = useState<BatteryState>({
    level: 86,
    charging: false,
    supported: false,
    simulatedOverride: false,
  });
  const [eq, setEq] = useState<EqBands>({ bass: 0, mid: 0, treble: 0 });
  const [preampDb, setPreampDb] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_PREAMP_KEY);
      if (saved !== null) {
        const parsed = Number(saved);
        if (Number.isFinite(parsed)) return Math.max(0, Math.min(12, parsed));
      }
    } catch {
      // ignore
    }
    return 0;
  });
  const [directUsbEnabled, setDirectUsbEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_DIRECT_USB_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [directUsbCapability, setDirectUsbCapability] =
    useState<DirectUsbCapability | null>(null);
  const [directUsbSession, setDirectUsbSession] = useState<{
    active: boolean;
    sampleRate?: number;
    bitDepth?: number;
    deviceLabel?: string;
  } | null>(null);

  const currentTimeRef = useRef(0);
  const isPlayingRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const importCategoryRef = useRef<'audiobook' | undefined>(undefined);
  const activeQueueRef = useRef<Track[]>([]);
  const currentIndexRef = useRef(0);
  const resumePositionsRef = useRef<Record<string, number>>(resumePositions);
  const routesRef = useRef<OutputRoute[]>(routes);
  const directUsbActiveRef = useRef(false);
  const directUsbEnabledRef = useRef(directUsbEnabled);

  const activeQueue = useMemo(
    () =>
      queueIds
        .map((id) => fullLibrary.find((t) => t.id === id))
        .filter((t): t is Track => Boolean(t)),
    [queueIds, fullLibrary]
  );

  const currentTrack = activeQueue[currentTrackIndex] ?? activeQueue[0] ?? null;
  const activeRoute = useMemo(() => resolveActiveOutputRoute(routes), [routes]);
  const hiFiActive = useMemo(
    () => battery.charging || battery.level >= 20,
    [battery]
  );

  useEffect(() => {
    activeQueueRef.current = activeQueue;
    currentIndexRef.current = currentTrackIndex;
  }, [activeQueue, currentTrackIndex]);

  useEffect(() => {
    currentTimeRef.current = currentTimeSec;
  }, [currentTimeSec]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    directUsbEnabledRef.current = directUsbEnabled;
  }, [directUsbEnabled]);

  useEffect(() => {
    routesRef.current = routes;
  }, [routes]);

  useEffect(() => {
    resumePositionsRef.current = resumePositions;
    saveResumePositions(resumePositions);
  }, [resumePositions]);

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

  useEffect(() => {
    let active = true;
    void (async () => {
      const entries = await loadLocalTrackEntriesFromDb();
      if (!active || entries.length === 0) return;
      const storedTracks = entries.map((e) => e.track);
      setLocalTracks((prev) => {
        const existingIds = new Set(prev.map((t) => t.id));
        const fresh = storedTracks.filter((t) => !existingIds.has(t.id));
        return fresh.length > 0 ? [...prev, ...fresh] : prev;
      });

      const syncedIds = await getNativeSyncedTrackIds();
      for (const entry of entries) {
        if (!active) break;
        if (!syncedIds.has(entry.track.id)) {
          await syncTrackBlobToAndroidAuto(entry.track, entry.fileBlob);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const syncFromCarResume = () => {
      if (document.visibilityState !== 'visible') return;
      void getResumePositionsFromAndroidAuto().then((nativePos) => {
        if (!nativePos) return;
        setResumePositions((prev) => {
          const merged = { ...prev };
          let changed = false;
          for (const [id, sec] of Object.entries(nativePos)) {
            if (typeof sec === 'number' && sec > 0 && merged[id] !== sec) {
              merged[id] = sec;
              changed = true;
            }
          }
          return changed ? merged : prev;
        });
      });
    };
    document.addEventListener('visibilitychange', syncFromCarResume);
    return () => document.removeEventListener('visibilitychange', syncFromCarResume);
  }, []);

  useEffect(() => {
    void syncCatalogToAndroidAuto({
      localTracks,
      savedPlaylists,
      queueIds,
      podcastSubscriptions,
      radioStations,
      resumePositions,
      playbackSpeed,
    });
  }, [
    localTracks,
    savedPlaylists,
    queueIds,
    podcastSubscriptions,
    radioStations,
    resumePositions,
    playbackSpeed,
  ]);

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
          // Remains available in Podcasts & Radio list
        });
    }
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const SEED_RADIO_KEY = 'apollo_preset_radio_seeded_v1';
    try {
      if (localStorage.getItem(SEED_RADIO_KEY) || radioStations.length > 0) return;
      localStorage.setItem(SEED_RADIO_KEY, '1');
    } catch {
      return;
    }

    const seeded = PRESET_RADIO_STATIONS.map((preset) =>
      createRadioTrack(preset.title, preset.streamUrl, preset.genre, preset.artist)
    );
    setRadioStations(seeded);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  useEffect(() => {
    let cleanup = () => {};
    void subscribeBatteryStatus((realState) => {
      setBattery(realState);
    }).then((fn) => {
      cleanup = fn;
    });
    return () => cleanup();
  }, []);

  useEffect(() => {
    audioEngine.setVolume(volume);
  }, [volume]);

  useEffect(() => {
    audioEngine.setHiFiMode(hiFiActive);
    audioEngine.setEq(eq);
  }, [hiFiActive, eq, isPlaying]);

  useEffect(() => {
    audioEngine.setPreampDb(preampDb);
    void setNativePreampDb(preampDb);
  }, [preampDb]);

  useEffect(() => {
    if (!isNativeAndroid()) {
      void audioEngine.setOutputSinkId(activeRoute.sinkId);
    } else {
      void getDirectUsbCapability().then(setDirectUsbCapability);
      if (activeRoute.id !== 'usb_c' && directUsbActiveRef.current) {
        const cur = activeQueueRef.current[currentIndexRef.current];
        const resumeAt = currentTimeRef.current;
        const wasPlaying = isPlayingRef.current;
        directUsbActiveRef.current = false;
        setDirectUsbSession(null);
        void stopDirectUsbPcmPlayback();
        if (cur && wasPlaying) {
          audioEngine.ensureContext();
          audioEngine.loadTrack(cur, resumeAt);
          audioEngine.play(cur, resumeAt);
        }
      }
    }
    if (activeRoute.id === 'bluetooth') {
      try {
        if (localStorage.getItem(STORAGE_PREAMP_KEY) === null) {
          setPreampDb(6);
        }
      } catch {
        // ignore
      }
    }
  }, [activeRoute]);

  useEffect(() => {
    const mergeNativeSnapshot = (snapshot: NativeAudioOutputsSnapshot) => {
      setRoutes((prev) => {
        const order: OutputDeviceType[] = [
          snapshot.preferredRouteId,
          'headphone_jack',
          'usb_c',
          'bluetooth',
          'device_speaker',
        ].filter((id, idx, arr) => arr.indexOf(id) === idx) as OutputDeviceType[];

        return prev.map((r) => {
          const match = snapshot.outputs.find((o) => o.id === r.id);
          const priorityIdx = order.indexOf(r.id);
          return {
            ...r,
            connected: match ? match.connected : r.id === 'device_speaker',
            sublabel: match?.label ? match.label : r.sublabel,
            priority: priorityIdx >= 0 ? priorityIdx + 1 : r.priority,
          };
        });
      });
    };

    if (isNativeAndroid()) {
      let cleanup = () => {};
      void subscribeNativeAudioOutputs((snapshot) => {
        mergeNativeSnapshot(snapshot);
        const btConnected = snapshot.outputs?.some(
          (o) => o.id === 'bluetooth' && o.connected
        );
        if (btConnected) {
          try {
            if (localStorage.getItem(STORAGE_PREAMP_KEY) === null) {
              setPreampDb(6);
            }
          } catch {
            // ignore
          }
          void getNativeMediaVolume().then((vol) => {
            if (vol && vol.ratio < 0.85) {
              void setNativeMediaVolume(1.0, false);
            }
          });
        }
      }).then((fn) => {
        cleanup = fn;
      });
      return () => cleanup();
    }

    let active = true;
    const refreshBrowserOutputs = async () => {
      const res = await probeBrowserAudioOutputs(routesRef.current);
      if (!active) return;
      setRoutes((prev) =>
        prev.map((r) => {
          const probed = res.routes.find((p) => p.id === r.id);
          if (!probed) return r;
          return {
            ...r,
            connected: probed.connected,
            sinkId: probed.sinkId,
            sublabel: probed.sublabel,
          };
        })
      );
    };

    void refreshBrowserOutputs();
    const mediaDevices =
      typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    mediaDevices?.addEventListener?.('devicechange', refreshBrowserOutputs);
    return () => {
      active = false;
      mediaDevices?.removeEventListener?.('devicechange', refreshBrowserOutputs);
    };
  }, []);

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
          audioEngine.play(nextTrack, nextStart);
          setIsPlaying(true);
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

  const initialLoadedRef = useRef(false);

  useEffect(() => {
    if (!initialLoadedRef.current && currentTrack) {
      initialLoadedRef.current = true;
      const startAt = shouldAutoResumeTrack(currentTrack)
        ? resumePositionsRef.current[currentTrack.id] ?? 0
        : 0;
      setCurrentTimeSec(startAt);
      audioEngine.loadTrack(currentTrack, startAt);
    }
  }, [currentTrack]);

  const startPlaybackWithRouting = useCallback(
    (track: Track, startAt: number, routeSnapshot?: OutputRoute[]) => {
      const resolvedRoute = resolveActiveOutputRoute(routeSnapshot ?? routesRef.current);
      const canTryDirectUsb =
        directUsbEnabledRef.current &&
        isNativeAndroid() &&
        resolvedRoute.id === 'usb_c' &&
        track.sourceType === 'local-file' &&
        !track.isLiveStream;

      if (!canTryDirectUsb) {
        if (directUsbActiveRef.current) {
          directUsbActiveRef.current = false;
          setDirectUsbSession(null);
          void stopDirectUsbPcmPlayback();
        }
        audioEngine.ensureContext();
        audioEngine.loadTrack(track, startAt);
        audioEngine.play(track, startAt);
        return;
      }

      audioEngine.pause();
      directUsbActiveRef.current = true;

      void startDirectUsbPcmPlayback(track.id, startAt).then((res) => {
        const stillCurrent =
          activeQueueRef.current[currentIndexRef.current]?.id === track.id;
        if (!stillCurrent || !isPlayingRef.current || !directUsbActiveRef.current) {
          if (res.active) {
            void stopDirectUsbPcmPlayback();
          }
          return;
        }

        if (res.active) {
          setDirectUsbSession({
            active: true,
            sampleRate: res.sampleRate,
            bitDepth: res.bitDepth,
            deviceLabel: res.deviceLabel,
          });
          const khz = res.sampleRate / 1000;
          const rateText = `${Number.isInteger(khz) ? khz : khz.toFixed(1)} kHz`;
          setOutputNotice(`Direct USB-C PCM: ${rateText} / ${res.bitDepth}-bit`);
        } else {
          directUsbActiveRef.current = false;
          setDirectUsbSession(null);
          if (res.reason) {
            setOutputNotice(`Standard Mixer (${res.reason})`);
          }
          audioEngine.ensureContext();
          audioEngine.loadTrack(track, startAt);
          audioEngine.play(track, startAt);
        }
      });
    },
    []
  );

  useEffect(() => {
    if (!isNativeAndroid()) return;
    let cleanup = () => {};
    void subscribeDirectUsbEvents({
      onProgress: (ev) => {
        if (!directUsbActiveRef.current) return;
        const cur = activeQueueRef.current[currentIndexRef.current];
        if (!cur || cur.id !== ev.trackId) return;
        setCurrentTimeSec(ev.currentTimeSec);
        if (shouldAutoResumeTrack(cur) && ev.currentTimeSec > 2) {
          const bucket = Math.floor(ev.currentTimeSec / 3);
          if (bucket !== lastSavedBucketRef.current) {
            lastSavedBucketRef.current = bucket;
            setResumePositions((prev) => ({
              ...prev,
              [cur.id]: Math.floor(ev.currentTimeSec),
            }));
          }
        }
      },
      onEnded: (trackId) => {
        if (!directUsbActiveRef.current) return;
        const q = activeQueueRef.current;
        const idx = currentIndexRef.current;
        const finishedTrack = q[idx];
        if (!finishedTrack || finishedTrack.id !== trackId) return;

        directUsbActiveRef.current = false;
        setDirectUsbSession(null);

        if (shouldAutoResumeTrack(finishedTrack)) {
          setResumePositions((prev) => {
            const next = { ...prev };
            delete next[finishedTrack.id];
            return next;
          });
        }

        if (idx + 1 < q.length) {
          const nextIdx = idx + 1;
          const nextTrack = q[nextIdx];
          const nextStart = shouldAutoResumeTrack(nextTrack)
            ? resumePositionsRef.current[nextTrack.id] ?? 0
            : 0;
          setCurrentTrackIndex(nextIdx);
          setCurrentTimeSec(nextStart);
          setIsPlaying(true);
          startPlaybackWithRouting(nextTrack, nextStart);
        } else {
          setIsPlaying(false);
          setCurrentTimeSec(0);
        }
      },
      onError: (trackId, reason) => {
        if (!directUsbActiveRef.current) return;
        const cur = activeQueueRef.current[currentIndexRef.current];
        directUsbActiveRef.current = false;
        setDirectUsbSession(null);
        setOutputNotice(`Standard Mixer (${reason || 'Direct USB-C fallback'})`);
        if (cur && cur.id === trackId && isPlayingRef.current) {
          audioEngine.ensureContext();
          audioEngine.loadTrack(cur, currentTimeRef.current);
          audioEngine.play(cur, currentTimeRef.current);
        }
      },
    }).then((fn) => {
      cleanup = fn;
    });
    return () => cleanup();
  }, [startPlaybackWithRouting]);

  useEffect(() => {
    return () => {
      void stopDirectUsbPcmPlayback();
      audioEngine.dispose();
    };
  }, []);

  const mediaSessionActionsRef = useRef({
    play: () => {},
    pause: () => {},
    next: () => {},
    prev: () => {},
    seekForward: () => {},
    seekBackward: () => {},
  });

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
      navigator.mediaSession.setActionHandler('seekforward', () =>
        mediaSessionActionsRef.current.seekForward()
      );
      navigator.mediaSession.setActionHandler('seekbackward', () =>
        mediaSessionActionsRef.current.seekBackward()
      );
    } catch {
      // ignore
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
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
    } catch {
      // ignore
    }
  }, [currentTrack, isPlaying]);

  const saveCurrentResumeCheckpoint = useCallback(() => {
    const cur = activeQueueRef.current[currentIndexRef.current];
    if (cur && shouldAutoResumeTrack(cur) && currentTimeRef.current > 2) {
      setResumePositions((prev) => ({
        ...prev,
        [cur.id]: Math.floor(currentTimeRef.current),
      }));
    }
  }, []);

  const handlePlayPause = () => {
    if (!currentTrack) return;
    if (isPlaying) {
      saveCurrentResumeCheckpoint();
      if (directUsbActiveRef.current) {
        void pauseDirectUsbPcmPlayback();
      } else {
        audioEngine.pause();
      }
      setIsPlaying(false);
    } else {
      setIsPlaying(true);
      if (directUsbActiveRef.current) {
        void resumeDirectUsbPcmPlayback();
      } else {
        startPlaybackWithRouting(currentTrack, currentTimeSec);
      }
    }
  };

  const handleStopPlayback = () => {
    if (!currentTrack) return;
    saveCurrentResumeCheckpoint();
    if (directUsbActiveRef.current) {
      directUsbActiveRef.current = false;
      setDirectUsbSession(null);
      void stopDirectUsbPcmPlayback();
    } else {
      audioEngine.pause();
    }
    setIsPlaying(false);
    if (!currentTrack.isLiveStream && !shouldAutoResumeTrack(currentTrack)) {
      if (!directUsbActiveRef.current) {
        audioEngine.seek(0);
      }
      setCurrentTimeSec(0);
    }
  };

  const handleSkipSeconds = (deltaSec: number) => {
    if (!currentTrack || currentTrack.isLiveStream) return;
    const next = directUsbActiveRef.current
      ? Math.max(
          0,
          Math.min(
            currentTrack.durationSec > 0
              ? currentTrack.durationSec
              : Number.MAX_SAFE_INTEGER,
            currentTimeRef.current + deltaSec
          )
        )
      : audioEngine.skipBy(deltaSec);
    if (directUsbActiveRef.current) {
      void seekDirectUsbPcmPlayback(next);
    }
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
    if (isPlaying) {
      setIsPlaying(true);
      startPlaybackWithRouting(nextTrack, startAt);
    } else {
      if (directUsbActiveRef.current) {
        directUsbActiveRef.current = false;
        setDirectUsbSession(null);
        void stopDirectUsbPcmPlayback();
      }
      audioEngine.loadTrack(nextTrack, startAt);
    }
  };

  const handlePrevTrack = () => {
    if (activeQueue.length === 0) return;
    if (currentTimeSec > 4 && !currentTrack?.isLiveStream) {
      if (directUsbActiveRef.current) {
        void seekDirectUsbPcmPlayback(0);
      } else {
        audioEngine.seek(0);
      }
      setCurrentTimeSec(0);
      return;
    }
    saveCurrentResumeCheckpoint();
    const prevIdx = (currentTrackIndex - 1 + activeQueue.length) % activeQueue.length;
    const prevTrack = activeQueue[prevIdx];
    const startAt = shouldAutoResumeTrack(prevTrack)
      ? resumePositionsRef.current[prevTrack.id] ?? 0
      : 0;
    setCurrentTrackIndex(prevIdx);
    setCurrentTimeSec(startAt);
    if (isPlaying) {
      setIsPlaying(true);
      startPlaybackWithRouting(prevTrack, startAt);
    } else {
      if (directUsbActiveRef.current) {
        directUsbActiveRef.current = false;
        setDirectUsbSession(null);
        void stopDirectUsbPcmPlayback();
      }
      audioEngine.loadTrack(prevTrack, startAt);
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
    seekForward: () => handleSkipSeconds(30),
    seekBackward: () => handleSkipSeconds(-15),
  };

  const handleSelectTrackFromQueue = (idx: number) => {
    const trk = activeQueue[idx];
    if (!trk) return;
    saveCurrentResumeCheckpoint();
    const startAt = shouldAutoResumeTrack(trk)
      ? resumePositionsRef.current[trk.id] ?? 0
      : 0;
    setCurrentTrackIndex(idx);
    setCurrentTimeSec(startAt);
    setIsPlaying(true);
    startPlaybackWithRouting(trk, startAt);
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

  const handleRemoveQueueItem = (idx: number) => {
    setQueueIds((prev) => prev.filter((_, i) => i !== idx));
    setActiveSavedPlaylistNumber(null);
    if (currentTrackIndex >= idx && currentTrackIndex > 0) {
      setCurrentTrackIndex((c) => c - 1);
    }
  };

  const handlePlayLibraryTrack = (track: Track) => {
    saveCurrentResumeCheckpoint();
    const startAt = shouldAutoResumeTrack(track)
      ? resumePositionsRef.current[track.id] ?? 0
      : 0;
    setQueueIds([track.id]);
    setCurrentTrackIndex(0);
    setCurrentTimeSec(startAt);
    setActiveSavedPlaylistNumber(null);
    setIsPlaying(true);
    startPlaybackWithRouting(track, startAt);
  };

  const handleToggleQueueTrack = (track: Track) => {
    const isIncluded = queueIds.includes(track.id);
    const nextQueue = isIncluded
      ? queueIds.filter((id) => id !== track.id)
      : [...queueIds, track.id];

    setQueueIds(nextQueue);
    if (isIncluded) {
      setCurrentTrackIndex((idx) =>
        Math.max(0, Math.min(idx, Math.max(0, nextQueue.length - 1)))
      );
    }

    if (activeSavedPlaylistNumber !== null) {
      setSavedPlaylists((prev) =>
        prev.map((pl) =>
          pl.number === activeSavedPlaylistNumber
            ? { ...pl, trackIds: nextQueue }
            : pl
        )
      );
    }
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
          : `${firstTitle} + ${activeQueue.length - 1}`,
      trackIds: activeQueue.map((t) => t.id),
      createdAt: Date.now(),
    };
    setSavedPlaylists((prev) => [...prev, saved]);
    setActiveSavedPlaylistNumber(nextNum);
  };

  const handlePlaySavedPlaylist = (playlistNumber: number) => {
    const pl = savedPlaylists.find((p) => p.number === playlistNumber);
    if (!pl) return;
    const resolved = pl.trackIds
      .map((id) => fullLibrary.find((t) => t.id === id))
      .filter((t): t is Track => Boolean(t));
    if (resolved.length === 0) return;

    setQueueIds(resolved.map((t) => t.id));
    setCurrentTrackIndex(0);
    setCurrentTimeSec(0);
    setActiveSavedPlaylistNumber(playlistNumber);
    setIsPlaying(true);
    startPlaybackWithRouting(resolved[0], 0);
  };

  const handleDeletePlaylist = (playlistNumber: number) => {
    setSavedPlaylists((prev) => prev.filter((p) => p.number !== playlistNumber));
    if (activeSavedPlaylistNumber === playlistNumber) {
      setActiveSavedPlaylistNumber(null);
      setQueueIds([]);
      setCurrentTrackIndex(0);
      setCurrentTimeSec(0);
      if (directUsbActiveRef.current) {
        directUsbActiveRef.current = false;
        setDirectUsbSession(null);
        void stopDirectUsbPcmPlayback();
      }
      audioEngine.pause();
      setIsPlaying(false);
    }
  };

  const handleOpenImport = useCallback((category?: 'music' | 'audiobook') => {
    importCategoryRef.current = category === 'audiobook' ? 'audiobook' : undefined;
    fileInputRef.current?.click();
  }, []);

  const handleImportFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const preferredCategory = importCategoryRef.current;
    importCategoryRef.current = undefined;
    const ctx = audioEngine.ensureContext();
    const imported: Track[] = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const trk = await inspectAndImportAudioFile(file, ctx, preferredCategory);
      await saveLocalTrackToDb(trk, file);
      void syncTrackBlobToAndroidAuto(trk, file);
      imported.push(trk);
    }
    setLocalTracks((prev) => [...imported, ...prev]);
    e.target.value = '';
  };

  const handleSubscribePodcast = useCallback(async (feedUrl: string) => {
    const feed = await fetchPodcastRss(feedUrl);
    setPodcastSubscriptions((prev) => {
      const filtered = prev.filter((p) => p.feedUrl !== feed.feedUrl);
      return [feed, ...filtered];
    });
  }, []);

  const handleRefreshPodcast = useCallback(async (existingFeed: PodcastSubscription) => {
    const refreshed = await fetchPodcastRss(existingFeed.feedUrl);
    setPodcastSubscriptions((prev) =>
      prev.map((p) => (p.id === existingFeed.id ? refreshed : p))
    );
  }, []);

  const handleRemovePodcast = useCallback((feedId: string) => {
    setPodcastSubscriptions((prev) => prev.filter((p) => p.id !== feedId));
  }, []);

  const handleAddRadioStation = useCallback(
    async (name: string, streamUrl: string, genre: string, artist?: string) => {
      const station = createRadioTrack(name, streamUrl, genre, artist);
      setRadioStations((prev) =>
        prev.some((s) => s.streamUrl === station.streamUrl)
          ? prev
          : [station, ...prev]
      );
    },
    []
  );

  const handleRemoveRadioStation = useCallback((stationId: string) => {
    setRadioStations((prev) => prev.filter((s) => s.id !== stationId));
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
      void deleteNativeTrackFromAndroidAuto(track.id);

      const nextQueueIds = queueIds.filter((id) => id !== track.id);
      setQueueIds(nextQueueIds);

      if (currentTrack?.id === track.id) {
        if (directUsbActiveRef.current) {
          directUsbActiveRef.current = false;
          setDirectUsbSession(null);
          void stopDirectUsbPcmPlayback();
        }
        audioEngine.pause();
        setIsPlaying(false);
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

  const prioritizeSelectedRoute = (
    sourceRoutes: OutputRoute[],
    selectedId: OutputDeviceType,
    overrides?: Partial<OutputRoute>
  ): OutputRoute[] => {
    const others = sourceRoutes.filter((r) => r.id !== selectedId);
    return sourceRoutes.map((r) => {
      if (r.id === selectedId) {
        return { ...r, ...overrides, priority: 1 };
      }
      const otherIdx = others.findIndex((o) => o.id === r.id);
      return { ...r, priority: otherIdx + 2 };
    });
  };

  const handleSelectOutput = async (selectedId: OutputDeviceType) => {
    const outputLabels: Record<OutputDeviceType, string> = {
      device_speaker: 'Speaker',
      headphone_jack: 'Headphone Jack',
      bluetooth: 'Bluetooth',
      usb_c: 'USB-C',
    };

    if (isNativeAndroid()) {
      const res = await selectNativeAudioOutput(selectedId);
      if (!res) {
        setRoutes((prev) => prioritizeSelectedRoute(prev, selectedId));
        return;
      }

      setRoutes((prev) => {
        const merged = prev.map((r) => {
          const match = res.outputs?.find((o) => o.id === r.id);
          return match
            ? {
                ...r,
                connected: match.connected,
                sublabel: match.label ? match.label : r.sublabel,
              }
            : r;
        });
        return res.connected
          ? prioritizeSelectedRoute(merged, selectedId, { connected: true })
          : merged;
      });

      if (res.connected) {
        if (res.actionTaken === 'applied_and_panel_opened') {
          setOutputNotice(
            `Switched to ${res.label || outputLabels[selectedId]} — confirm in system panel if external audio stays active`
          );
        } else {
          setOutputNotice(`Output: ${res.label || outputLabels[selectedId]}`);
        }
      } else if (res.actionTaken === 'opened_bluetooth_settings') {
        setOutputNotice('Bluetooth not connected — opened Bluetooth Settings');
      } else if (selectedId === 'headphone_jack') {
        setOutputNotice('Plug headphones into the headphone jack first');
      } else if (selectedId === 'usb_c') {
        setOutputNotice('Plug in a USB-C audio adapter or DAC first');
      } else {
        setOutputNotice('No Bluetooth audio device connected — enable in Settings');
      }
      return;
    }

    // Desktop / Web Browser routing
    const { routes: probedRoutes } = await probeBrowserAudioOutputs(routes);
    const matched = probedRoutes.find((r) => r.id === selectedId);

    if (selectedId === 'device_speaker') {
      const applied = await audioEngine.setOutputSinkId('default');
      setRoutes(
        prioritizeSelectedRoute(probedRoutes, 'device_speaker', {
          connected: true,
          sinkId: 'default',
        })
      );
      setOutputNotice(
        applied
          ? 'Output: Speaker'
          : 'Selected Speaker (confirm in browser or OS sound settings)'
      );
      return;
    }

    if (matched?.connected && matched.sinkId) {
      const applied = await audioEngine.setOutputSinkId(matched.sinkId);
      setRoutes(prioritizeSelectedRoute(probedRoutes, selectedId));
      setOutputNotice(
        applied
          ? `Output: ${matched.sublabel || outputLabels[selectedId]}`
          : 'Browser blocked audio routing — select device in OS sound settings'
      );
      return;
    }

    // Try browser native audio output picker (Chrome/Edge) when labels are hidden or port wasn't matched
    const picked = await promptBrowserAudioOutput();
    if (picked) {
      const applied = await audioEngine.setOutputSinkId(picked.deviceId);
      setRoutes(
        prioritizeSelectedRoute(probedRoutes, selectedId, {
          connected: true,
          sinkId: picked.deviceId,
          sublabel: picked.label,
        })
      );
      setOutputNotice(
        applied
          ? `Output: ${picked.label}`
          : `Selected ${picked.label} (browser blocked direct sink switching)`
      );
      return;
    }

    setRoutes(probedRoutes);
    if (selectedId === 'bluetooth') {
      setOutputNotice('Pair & connect Bluetooth in your device Settings first');
    } else if (selectedId === 'headphone_jack') {
      setOutputNotice('Plug in wired headphones, or switch output in OS sound settings');
    } else {
      setOutputNotice('Plug in USB-C audio device, or switch output in OS sound settings');
    }
  };

  const handleChangePreampDb = (db: number) => {
    const clamped = Math.max(0, Math.min(12, Math.round(db)));
    setPreampDb(clamped);
    try {
      localStorage.setItem(STORAGE_PREAMP_KEY, String(clamped));
    } catch {
      // ignore
    }
  };

  const handleToggleDirectUsb = async (enabled: boolean) => {
    setDirectUsbEnabled(enabled);
    directUsbEnabledRef.current = enabled;
    try {
      localStorage.setItem(STORAGE_DIRECT_USB_KEY, String(enabled));
    } catch {
      // ignore
    }

    const cap = await getDirectUsbCapability();
    setDirectUsbCapability(cap);

    if (!enabled && directUsbActiveRef.current) {
      const pos = currentTimeRef.current;
      const cur = activeQueueRef.current[currentIndexRef.current];
      const wasPlaying = isPlayingRef.current;
      directUsbActiveRef.current = false;
      setDirectUsbSession(null);
      await stopDirectUsbPcmPlayback();
      setOutputNotice('Switched back to standard audio mixer');
      if (cur && wasPlaying) {
        audioEngine.ensureContext();
        audioEngine.loadTrack(cur, pos);
        audioEngine.play(cur, pos);
      }
      return;
    }

    if (
      enabled &&
      isPlayingRef.current &&
      currentTrack &&
      activeRoute.id === 'usb_c' &&
      currentTrack.sourceType === 'local-file' &&
      !currentTrack.isLiveStream
    ) {
      startPlaybackWithRouting(currentTrack, currentTimeRef.current);
    } else if (enabled && !cap.supported) {
      setOutputNotice(cap.reason);
    }
  };

  const handleMaxPhoneVolume = async () => {
    const res = await setNativeMediaVolume(1.0, true);
    setVolume(1.0);
    if (res) {
      const pct = Math.round(res.ratio * 100);
      setOutputNotice(
        pct >= 95
          ? 'Phone media volume set to 100% — adjust car stereo knob'
          : `Phone media volume at ${pct}% (approve Android volume warning if prompted)`
      );
    }
  };

  const isSpokenMedia = shouldAutoResumeTrack(currentTrack);

  return (
    <div className="min-h-screen bg-[#0B0C0E] text-[#F4F4F5] flex flex-col pb-10">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".mp3,.flac,.wav,.aac,.alac,.m4a,.m4b,.aiff,.aif,.ogg,.opus,audio/*"
        onChange={handleImportFiles}
        className="hidden"
      />

      {/* Minimal Header: Brand + Import Audio */}
      <header className="sticky top-0 z-30 min-h-14 pt-[env(safe-area-inset-top)] bg-[#0B0C0E]/90 backdrop-blur-md border-b border-white/8">
        <div className="max-w-6xl mx-auto h-14 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0">
            <img
              src="/apollo-logo.svg"
              alt="ApolloMusicPlayer logo"
              className="w-8 h-8 rounded-full shrink-0 bg-white"
            />
            <span>
              <span className="text-blue-500">Apollo</span>
              <span className="text-zinc-100">MusicPlayer</span>
            </span>
          </div>

          <button
            type="button"
            onClick={() => handleOpenImport()}
            className="min-h-[40px] px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Import Audio</span>
          </button>
        </div>
      </header>

      {/* Single Clean View */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 pt-5">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Player (top-left on desktop, 1st on mobile) */}
          <section className="lg:col-span-6 lg:col-start-1 lg:row-start-1 rounded-2xl bg-[#13151A] border border-white/8 p-5 space-y-4">
              {currentTrack ? (
                <>
                  {/* Track Title / Singer / Format */}
                  <div className="flex items-center gap-4">
                    {currentTrack.coverUrl ? (
                      <img
                        src={currentTrack.coverUrl}
                        alt={currentTrack.title}
                        referrerPolicy="no-referrer"
                        className="w-16 h-16 rounded-xl object-cover shrink-0 bg-zinc-900"
                      />
                    ) : (
                      <div className="w-16 h-16 rounded-xl bg-[#1B1E24] border border-white/10 flex items-center justify-center shrink-0">
                        <Disc3 className="w-6 h-6 text-amber-400" />
                      </div>
                    )}

                    <div className="min-w-0 flex-1">
                      <h1 className="font-display text-xl font-bold text-zinc-100 truncate">
                        {currentTrack.title}
                      </h1>
                      <p className="text-sm text-zinc-400 truncate">
                        {currentTrack.artist}
                        <span className="font-mono text-xs text-amber-400 ml-2">
                          {currentTrack.format}
                        </span>
                      </p>
                    </div>
                  </div>

                  {/* Oscilloscope */}
                  <SpectrumVisualizer
                    isPlaying={isPlaying}
                    hiFiActive={hiFiActive}
                  />

                  {/* Time */}
                  {currentTrack.isLiveStream ? (
                    <div className="flex items-center justify-between text-xs font-mono text-amber-400 tabular-nums">
                      <span>LIVE</span>
                      <span>{formatTime(currentTimeSec)}</span>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <input
                        type="range"
                        aria-label="Track playback position"
                        min={0}
                        max={Math.max(1, currentTrack.durationSec)}
                        value={Math.min(
                          currentTimeSec,
                          Math.max(1, currentTrack.durationSec)
                        )}
                        onChange={(e) => {
                          const next = Number(e.target.value);
                          setCurrentTimeSec(next);
                          if (directUsbActiveRef.current) {
                            void seekDirectUsbPcmPlayback(next);
                          } else {
                            audioEngine.seek(next);
                          }
                        }}
                        className="apollo-range w-full bg-white/10 rounded-full h-1"
                      />
                      <div className="flex items-center justify-between text-xs font-mono tabular-nums text-zinc-400">
                        <span>{formatTime(currentTimeSec)}</span>
                        <span>{formatTime(currentTrack.durationSec)}</span>
                      </div>
                    </div>
                  )}

                  {/* REV / PLAY / FWD + Volume */}
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handlePrevTrack}
                        aria-label="REV"
                        className="min-h-[44px] px-3 rounded-xl bg-white/6 hover:bg-white/12 text-zinc-100 text-xs font-mono inline-flex items-center gap-1 transition-colors"
                      >
                        <SkipBack className="w-4 h-4" />
                        <span>REV</span>
                      </button>

                      {isSpokenMedia && !currentTrack.isLiveStream && (
                        <button
                          type="button"
                          onClick={() => handleSkipSeconds(-15)}
                          aria-label="Rewind 15 seconds"
                          className="min-h-[44px] px-2.5 rounded-xl bg-white/6 hover:bg-white/12 text-zinc-300 text-xs font-mono inline-flex items-center gap-1"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>15</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={handlePlayPause}
                        aria-label={isPlaying ? 'Pause' : 'Play'}
                        className="min-h-[48px] min-w-[64px] px-5 rounded-xl font-semibold text-sm flex items-center justify-center bg-amber-500 hover:bg-amber-400 text-zinc-950 transition-colors"
                      >
                        {isPlaying ? (
                          <Pause className="w-5 h-5 fill-current" />
                        ) : (
                          <Play className="w-5 h-5 fill-current" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={handleStopPlayback}
                        aria-label="Stop"
                        className="min-h-[44px] min-w-[44px] px-3 rounded-xl bg-white/6 hover:bg-white/12 text-zinc-200 flex items-center justify-center transition-colors"
                      >
                        <Square className="w-4 h-4 fill-current" />
                      </button>

                      {isSpokenMedia && !currentTrack.isLiveStream && (
                        <button
                          type="button"
                          onClick={() => handleSkipSeconds(30)}
                          aria-label="Forward 30 seconds"
                          className="min-h-[44px] px-2.5 rounded-xl bg-white/6 hover:bg-white/12 text-zinc-300 text-xs font-mono inline-flex items-center gap-1"
                        >
                          <span>30</span>
                          <RotateCw className="w-3.5 h-3.5" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={handleNextTrack}
                        aria-label="FWD"
                        className="min-h-[44px] px-3 rounded-xl bg-white/6 hover:bg-white/12 text-zinc-100 text-xs font-mono inline-flex items-center gap-1 transition-colors"
                      >
                        <span>FWD</span>
                        <SkipForward className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2 min-w-[110px] flex-1 max-w-[160px]">
                      <Volume2 className="w-4 h-4 text-zinc-400 shrink-0" />
                      <input
                        type="range"
                        aria-label="Volume"
                        min={0}
                        max={1}
                        step={0.02}
                        value={volume}
                        onChange={(e) => setVolume(Number(e.target.value))}
                        className="apollo-range w-full bg-white/10 rounded-full h-1"
                      />
                    </div>
                  </div>

                  {/* Speed + Chapters (only shown for spoken audiobooks/podcasts) */}
                  {isSpokenMedia && !currentTrack.isLiveStream && (
                    <div className="pt-2 border-t border-white/8 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-zinc-400">Speed</span>
                        <select
                          aria-label="Playback speed"
                          value={playbackSpeed}
                          onChange={(e) => setPlaybackSpeed(Number(e.target.value))}
                          className="bg-[#181B21] border border-white/10 rounded-lg px-2 py-1 font-mono text-xs text-zinc-100 focus:outline-none"
                        >
                          {SPEED_OPTIONS.map((spd) => (
                            <option key={spd} value={spd}>
                              {spd}x
                            </option>
                          ))}
                        </select>
                      </div>

                      {currentTrack.chapters && currentTrack.chapters.length > 0 && (
                        <div className="max-h-32 overflow-y-auto divide-y divide-white/6 rounded-lg border border-white/8 bg-[#101216]">
                          {currentTrack.chapters.map((ch, idx) => {
                            const nextStart =
                              currentTrack.chapters?.[idx + 1]?.startSec ??
                              Number.MAX_SAFE_INTEGER;
                            const activeCh =
                              currentTimeSec >= ch.startSec &&
                              currentTimeSec < nextStart;
                            return (
                              <button
                                key={ch.id}
                                type="button"
                                onClick={() => {
                                  setCurrentTimeSec(ch.startSec);
                                  if (directUsbActiveRef.current) {
                                    void seekDirectUsbPcmPlayback(ch.startSec);
                                    if (!isPlaying) {
                                      void resumeDirectUsbPcmPlayback();
                                      setIsPlaying(true);
                                    }
                                  } else {
                                    audioEngine.seek(ch.startSec);
                                    if (!isPlaying) {
                                      audioEngine.play(currentTrack, ch.startSec);
                                      setIsPlaying(true);
                                    }
                                  }
                                }}
                                className={`w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left text-xs ${
                                  activeCh
                                    ? 'bg-amber-500/12 text-amber-300'
                                    : 'text-zinc-300 hover:bg-white/5'
                                }`}
                              >
                                <span className="truncate">{ch.title}</span>
                                <span className="font-mono text-[11px] tabular-nums text-zinc-500 shrink-0">
                                  {formatTime(ch.startSec)}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div className="py-6 text-center space-y-2">
                  <p className="text-sm text-zinc-300">Ready</p>
                  <p className="text-xs text-zinc-500">
                    Select a song, podcast, or radio station.
                  </p>
                </div>
              )}
            </section>

          {/* Tabbed Media Library (2nd on mobile right below player, full right column on desktop) */}
          <div className="lg:col-span-6 lg:col-start-7 lg:row-start-1 lg:row-span-2">
            <TabbedMediaLibrary
              library={fullLibrary}
              podcasts={podcastSubscriptions}
              radioStations={radioStations}
              currentTrackId={currentTrack?.id ?? null}
              queueIds={queueIds}
              activeQueueTracks={activeQueue}
              currentTrackIndex={currentTrackIndex}
              savedPlaylists={savedPlaylists}
              activeSavedPlaylistNumber={activeSavedPlaylistNumber}
              resumePositions={resumePositions}
              onImportAudio={(cat) => handleOpenImport(cat)}
              onPlayTrack={handlePlayLibraryTrack}
              onSelectQueueTrack={handleSelectTrackFromQueue}
              onMoveQueueItem={handleMoveQueueItem}
              onRemoveQueueItem={handleRemoveQueueItem}
              onToggleInPlaylist={handleToggleQueueTrack}
              onSaveActivePlaylist={handleSaveCurrentQueue}
              onPlaySavedPlaylist={handlePlaySavedPlaylist}
              onDeletePlaylist={handleDeletePlaylist}
              onDeleteTrack={handleDeleteTrack}
              onSubscribePodcast={handleSubscribePodcast}
              onRefreshPodcast={handleRefreshPodcast}
              onRemovePodcast={handleRemovePodcast}
              onAddRadioStation={handleAddRadioStation}
              onRemoveRadioStation={handleRemoveRadioStation}
            />
          </div>

          {/* Tone & Output (3rd on mobile below library tabs, bottom-left on desktop) */}
          <section className="lg:col-span-6 lg:col-start-1 lg:row-start-2 rounded-2xl bg-[#13151A] border border-white/8 p-5">
            <HardwareRoutingPanel
              routes={routes}
              activeRoute={activeRoute}
              onSelectOutput={handleSelectOutput}
              outputNotice={outputNotice}
              eq={eq}
              onChangeEq={setEq}
              preampDb={preampDb}
              onChangePreampDb={handleChangePreampDb}
              onMaxPhoneVolume={isNativeAndroid() ? handleMaxPhoneVolume : undefined}
              directUsbEnabled={directUsbEnabled}
              onToggleDirectUsb={handleToggleDirectUsb}
              directUsbCapability={directUsbCapability}
              directUsbSession={directUsbSession}
            />
          </section>
        </div>
      </main>
    </div>
  );
}
