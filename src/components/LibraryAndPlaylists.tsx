import { useMemo, useState } from 'react';
import {
  BookOpen,
  Headphones,
  ListPlus,
  Play,
  Podcast,
  Save,
  Search,
  Trash2,
} from 'lucide-react';
import { getBrowserCodecSupportMatrix } from '../services/codecEngine';
import {
  AudioFormat,
  MediaCategory,
  PodcastSubscription,
  SavedPlaylist,
  Track,
} from '../types/audio';
import { PodcastRadioManager } from './PodcastRadioManager';

export type LibrarySectionTab = 'all' | 'music' | 'audiobook' | 'podcasts_radio';

interface LibraryAndPlaylistsProps {
  library: Track[];
  podcasts: PodcastSubscription[];
  radioStations: Track[];
  resumePositions: Record<string, number>;
  currentTrackId: string | null;
  queueIds: string[];
  activeQueueTracks: Track[];
  savedPlaylists: SavedPlaylist[];
  activeSavedPlaylistNumber: number | null;
  initialCategoryTab?: LibrarySectionTab;
  onPlayTrack: (track: Track) => void;
  onAddToScratchQueue: (track: Track) => void;
  onSaveActivePlaylist: () => void;
  onPlaySavedPlaylist: (playlistNumber: number, startTrackId?: string) => void;
  onRequestErasePlaylist: (playlistNumber: number) => void;
  onDeleteTrack: (track: Track) => void;
  onUpdateTrackCategory: (trackId: string, category: MediaCategory) => void;
  onSubscribePodcast: (feedUrl: string) => Promise<void>;
  onRefreshPodcast: (feed: PodcastSubscription) => Promise<void>;
  onRemovePodcast: (feedId: string) => void;
  onAddRadioStation: (name: string, streamUrl: string, genre: string) => Promise<void>;
  onRemoveRadioStation: (stationId: string) => void;
}

const FORMAT_FILTERS: Array<'ALL' | AudioFormat> = [
  'ALL',
  'M4B',
  'FLAC',
  'ALAC',
  'WAV',
  'AIFF',
  'MP3',
  'AAC',
  'OGG',
];

function formatDuration(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function LibraryAndPlaylists({
  library,
  podcasts,
  radioStations,
  resumePositions,
  currentTrackId,
  queueIds,
  activeQueueTracks,
  savedPlaylists,
  activeSavedPlaylistNumber,
  initialCategoryTab = 'music',
  onPlayTrack,
  onAddToScratchQueue,
  onSaveActivePlaylist,
  onPlaySavedPlaylist,
  onRequestErasePlaylist,
  onDeleteTrack,
  onUpdateTrackCategory,
  onSubscribePodcast,
  onRefreshPodcast,
  onRemovePodcast,
  onAddRadioStation,
  onRemoveRadioStation,
}: LibraryAndPlaylistsProps) {
  const [categoryTab, setCategoryTab] = useState<LibrarySectionTab>(initialCategoryTab);
  const [search, setSearch] = useState('');
  const [formatFilter, setFormatFilter] = useState<'ALL' | AudioFormat>('ALL');
  const codecMatrix = useMemo(() => getBrowserCodecSupportMatrix(), []);

  const localAudioLibrary = useMemo(
    () =>
      library.filter(
        (t) => t.sourceType === 'local-file' || t.sourceType === 'builtin-synth'
      ),
    [library]
  );

  const musicCount = useMemo(
    () =>
      localAudioLibrary.filter(
        (t) => (t.mediaCategory ?? 'music') === 'music'
      ).length,
    [localAudioLibrary]
  );

  const audiobookCount = useMemo(
    () =>
      localAudioLibrary.filter(
        (t) => (t.mediaCategory ?? 'music') === 'audiobook'
      ).length,
    [localAudioLibrary]
  );

  const podcastRadioCount = podcasts.length + radioStations.length;

  const filteredTracks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return localAudioLibrary.filter((t) => {
      const cat = t.mediaCategory ?? 'music';
      if (categoryTab === 'music' && cat !== 'music') return false;
      if (categoryTab === 'audiobook' && cat !== 'audiobook') return false;
      if (formatFilter !== 'ALL' && t.format !== formatFilter) return false;
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.album.toLowerCase().includes(q) ||
        t.genre.toLowerCase().includes(q) ||
        t.format.toLowerCase().includes(q)
      );
    });
  }, [localAudioLibrary, categoryTab, search, formatFilter]);

  return (
    <div className="space-y-8">
      {/* Category Separation Header */}
      <div className="flex flex-wrap items-center gap-2 border-b border-white/8 pb-4">
        {(
          [
            {
              id: 'music',
              label: `Music (${musicCount})`,
              icon: Headphones,
            },
            {
              id: 'audiobook',
              label: `Audiobooks (${audiobookCount})`,
              icon: BookOpen,
            },
            {
              id: 'podcasts_radio',
              label: `Podcasts & Radio (${podcastRadioCount})`,
              icon: Podcast,
            },
            {
              id: 'all',
              label: `All Local (${localAudioLibrary.length})`,
              icon: Headphones,
            },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = categoryTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCategoryTab(tab.id)}
              className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap ${
                active
                  ? 'bg-amber-500 text-zinc-950'
                  : 'bg-[#14161A] text-zinc-300 hover:bg-[#1B1E24] border border-white/8'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Active Queue & Numbered Playlists (Shown on Music / All views so spoken-word stays cleanly separated) */}
      {(categoryTab === 'music' || categoryTab === 'all') && (
        <>
          <section className="rounded-xl border border-white/10 bg-[#111317] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-zinc-100">
                  Current Playlist Queue
                </h3>
                <span className="font-mono text-xs tabular-nums text-amber-400">
                  {activeQueueTracks.length}{' '}
                  {activeQueueTracks.length === 1 ? 'item' : 'items'}
                </span>
              </div>
              <p className="text-xs text-zinc-400 truncate mt-0.5">
                {activeQueueTracks.length > 0
                  ? activeQueueTracks
                      .map((t, idx) => `${idx + 1}. ${t.title}`)
                      .join(' · ')
                  : 'Tap + next to tracks below to assemble a playlist, then save it here.'}
              </p>
            </div>
            <button
              type="button"
              onClick={onSaveActivePlaylist}
              disabled={activeQueueTracks.length === 0}
              className="min-h-[44px] px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-zinc-950 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save Playlist</span>
            </button>
          </section>

          <section className="space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-semibold text-zinc-100">
                  Saved Numbered Playlists
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Say “PLAY 1” or “PLAY [song] PLAYLIST” or “ERASE PLAYLIST [number]”
                </p>
              </div>
              <span className="font-mono text-xs tabular-nums text-zinc-400">
                {savedPlaylists.length} saved
              </span>
            </div>

            {savedPlaylists.length === 0 ? (
              <div className="rounded-xl border border-white/8 bg-[#111317] p-5 text-sm text-zinc-400">
                No saved playlists yet. Build a sequence with{' '}
                <span className="font-mono text-zinc-200">
                  NEW PLAYLIST [Song 1] THEN [Song 2] THEN ...
                </span>{' '}
                and say{' '}
                <span className="font-mono text-zinc-200">SAVE PLAYLIST</span>.
              </div>
            ) : (
              <div className="divide-y divide-white/8 border-y border-white/8">
                {savedPlaylists.map((pl) => {
                  const plTracks = pl.trackIds
                    .map((id) => library.find((t) => t.id === id))
                    .filter((t): t is Track => Boolean(t));
                  const isActive = activeSavedPlaylistNumber === pl.number;

                  return (
                    <div key={pl.number} className="py-3.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-sm font-semibold tabular-nums text-amber-400">
                              #{pl.number}
                            </span>
                            <span className="text-sm font-semibold text-zinc-100 truncate">
                              {pl.name}
                            </span>
                            {isActive && (
                              <span className="text-xs font-mono text-amber-400">
                                · Active
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-zinc-400 mt-0.5 font-mono tabular-nums">
                            {plTracks.length}{' '}
                            {plTracks.length === 1 ? 'track' : 'tracks'}
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => onPlaySavedPlaylist(pl.number)}
                            className="min-h-[44px] px-3.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                          >
                            <Play className="w-3.5 h-3.5 fill-current" />
                            <span>Play {pl.number}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onRequestErasePlaylist(pl.number)}
                            aria-label={`Erase playlist ${pl.number}`}
                            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg bg-white/6 hover:bg-rose-500/20 text-zinc-300 hover:text-rose-300 transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-zinc-400">
                        {plTracks.map((trk, i) => (
                          <button
                            key={`${pl.number}-${trk.id}-${i}`}
                            type="button"
                            onClick={() => onPlaySavedPlaylist(pl.number, trk.id)}
                            className="hover:text-amber-300 transition-colors text-left"
                          >
                            <span className="font-mono text-zinc-500 mr-1">
                              {i + 1}.
                            </span>
                            {trk.title}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}

      {/* Podcasts & Internet Radio View */}
      {categoryTab === 'podcasts_radio' && (
        <PodcastRadioManager
          podcasts={podcasts}
          radioStations={radioStations}
          currentTrackId={currentTrackId}
          resumePositions={resumePositions}
          onSubscribePodcast={onSubscribePodcast}
          onRefreshPodcast={onRefreshPodcast}
          onRemovePodcast={onRemovePodcast}
          onAddRadioStation={onAddRadioStation}
          onRemoveRadioStation={onRemoveRadioStation}
          onPlayTrack={onPlayTrack}
          onAddToQueue={onAddToScratchQueue}
        />
      )}

      {/* Multi-Format Local Library (Music / Audiobooks / All) */}
      {categoryTab !== 'podcasts_radio' && (
        <section className="space-y-4">
          <div>
            <h3 className="text-base font-semibold text-zinc-100">
              {categoryTab === 'audiobook'
                ? 'Audiobooks Shelf'
                : categoryTab === 'music'
                  ? 'Music Library'
                  : 'All Local Audio Files'}
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              {categoryTab === 'audiobook'
                ? 'Supports DRM-free .m4b chapters and .mp3/.m4a/.ogg audiobooks with automatic position resume.'
                : 'Supports .flac, .alac, .wav, .aiff, .m4b, .mp3, .aac, .ogg/.opus · Reclassify files between Music & Audiobooks anytime.'}
            </p>
          </div>

          {/* Search & Format Filter Tabs */}
          <div className="space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter by title, author/artist, album, or codec..."
                className="w-full h-11 pl-9 pr-3 rounded-lg bg-[#14161A] border border-white/10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="flex items-center gap-1 overflow-x-auto pb-1">
              {FORMAT_FILTERS.map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setFormatFilter(fmt)}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-mono transition-colors whitespace-nowrap shrink-0 ${
                    formatFilter === fmt
                      ? 'bg-amber-500 text-zinc-950 font-semibold'
                      : 'bg-[#14161A] text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  {fmt}
                </button>
              ))}
            </div>
          </div>

          {/* Track Rows */}
          {filteredTracks.length === 0 ? (
            <div className="py-8 text-center text-sm text-zinc-400 border-y border-white/8">
              <p>
                {localAudioLibrary.length === 0
                  ? 'No audio files imported yet. Tap Import Audio in the top bar to add .m4b, .flac, .alac, .wav, .aiff, .mp3, .aac, or .ogg files.'
                  : `No items in ${
                      categoryTab === 'audiobook' ? 'Audiobooks' : 'this view'
                    } match your filter.`}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-white/6 border-y border-white/8">
              {filteredTracks.map((track) => {
                const isPlayingThis = currentTrackId === track.id;
                const inQueue = queueIds.includes(track.id);
                const category = track.mediaCategory ?? 'music';
                const savedPos = resumePositions[track.id];
                const chapterCount = track.chapters?.length ?? 0;

                return (
                  <div
                    key={track.id}
                    className="py-2.5 flex items-center justify-between gap-3"
                  >
                    <button
                      type="button"
                      onClick={() => onPlayTrack(track)}
                      className="flex-1 min-w-0 min-h-[48px] flex items-center gap-3 text-left group"
                    >
                      {track.coverUrl ? (
                        <img
                          src={track.coverUrl}
                          alt={track.title}
                          referrerPolicy="no-referrer"
                          className="w-11 h-11 rounded-lg object-cover shrink-0 bg-zinc-900"
                        />
                      ) : (
                        <div className="w-11 h-11 rounded-lg bg-[#181B20] border border-white/8 flex items-center justify-center font-mono text-[10px] text-amber-400 shrink-0">
                          {track.format}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p
                          className={`text-sm font-medium truncate transition-colors ${
                            isPlayingThis
                              ? 'text-amber-400'
                              : 'text-zinc-100 group-hover:text-amber-200'
                          }`}
                        >
                          {track.title}
                        </p>
                        <p className="text-xs text-zinc-400 truncate mt-0.5">
                          {track.artist}
                          {chapterCount > 0 ? ` · ${chapterCount} ch` : ''}
                          {savedPos && savedPos > 5 && category !== 'music'
                            ? ` · Resume ${formatDuration(savedPos)}`
                            : ''}
                          {' · '}
                          <span className="font-mono text-[11px] tabular-nums">
                            {track.format} {track.bitDepth}-bit/
                            {(track.sampleRate / 1000).toFixed(1)}kHz
                          </span>
                        </p>
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="hidden sm:inline font-mono text-xs tabular-nums text-zinc-400 mr-1">
                        {formatDuration(track.durationSec)}
                      </span>
                      <select
                        aria-label={`Category for ${track.title}`}
                        value={category}
                        onChange={(e) =>
                          onUpdateTrackCategory(
                            track.id,
                            e.target.value as MediaCategory
                          )
                        }
                        className="h-9 px-2 rounded-lg bg-[#14161A] border border-white/10 text-[11px] text-zinc-300 focus:outline-none focus:border-amber-500"
                      >
                        <option value="music">Music</option>
                        <option value="audiobook">Audiobook</option>
                        <option value="podcast">Podcast</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => onAddToScratchQueue(track)}
                        aria-label={`Add ${track.title} to active playlist`}
                        className={`min-h-[40px] min-w-[40px] px-2 rounded-lg flex items-center justify-center gap-1 text-xs font-medium transition-colors ${
                          inQueue
                            ? 'bg-amber-500/15 text-amber-300'
                            : 'bg-white/5 hover:bg-white/10 text-zinc-300'
                        }`}
                      >
                        <ListPlus className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteTrack(track)}
                        aria-label={`Delete ${track.title} from library`}
                        className="min-h-[40px] min-w-[40px] rounded-lg bg-white/5 hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300 flex items-center justify-center transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Codec Decoder Support Matrix */}
      <section className="space-y-3">
        <h4 className="text-sm font-semibold text-zinc-200">
          Resident Codec & Decoder Pipeline
        </h4>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          {codecMatrix.map((c) => (
            <div
              key={c.format}
              className="p-3 rounded-xl bg-[#111317] border border-white/8 space-y-1"
            >
              <div className="font-mono font-semibold text-zinc-100">
                {c.format}
              </div>
              <div className="text-zinc-400">{c.extension}</div>
              <div className="font-mono text-[11px] text-amber-400">
                {c.supported}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
