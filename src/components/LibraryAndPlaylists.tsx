import { useMemo, useState } from 'react';
import { ListPlus, Play, Save, Search, Trash2, Upload } from 'lucide-react';
import { getBrowserCodecSupportMatrix } from '../services/codecEngine';
import { MAX_PLAYLIST_SONGS } from '../services/voiceEngine';
import { AudioFormat, SavedPlaylist, Track } from '../types/audio';

interface LibraryAndPlaylistsProps {
  library: Track[];
  currentTrackId: string | null;
  queueIds: string[];
  activeQueueTracks: Track[];
  savedPlaylists: SavedPlaylist[];
  activeSavedPlaylistNumber: number | null;
  onPlayTrack: (track: Track) => void;
  onAddToScratchQueue: (track: Track) => void;
  onSaveActivePlaylist: () => void;
  onPlaySavedPlaylist: (playlistNumber: number, startTrackId?: string) => void;
  onRequestErasePlaylist: (playlistNumber: number) => void;
  onDeleteTrack: (track: Track) => void;
  onTriggerFileImport: () => void;
}

const FORMAT_FILTERS: Array<'ALL' | AudioFormat> = [
  'ALL',
  'FLAC',
  'ALAC',
  'WAV',
  'AIFF',
  'MP3',
  'AAC',
  'OGG',
];

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function LibraryAndPlaylists({
  library,
  currentTrackId,
  queueIds,
  activeQueueTracks,
  savedPlaylists,
  activeSavedPlaylistNumber,
  onPlayTrack,
  onAddToScratchQueue,
  onSaveActivePlaylist,
  onPlaySavedPlaylist,
  onRequestErasePlaylist,
  onDeleteTrack,
  onTriggerFileImport,
}: LibraryAndPlaylistsProps) {
  const [search, setSearch] = useState('');
  const [formatFilter, setFormatFilter] = useState<'ALL' | AudioFormat>('ALL');
  const codecMatrix = useMemo(() => getBrowserCodecSupportMatrix(), []);

  const filteredTracks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return library.filter((t) => {
      if (formatFilter !== 'ALL' && t.format !== formatFilter) return false;
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.genre.toLowerCase().includes(q) ||
        t.format.toLowerCase().includes(q)
      );
    });
  }, [library, search, formatFilter]);

  return (
    <div className="space-y-8">
      {/* Active Queue Save Bar (build & save playlists directly in Library tab) */}
      <section className="rounded-xl border border-white/10 bg-[#111317] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold text-zinc-100">
              Current Playlist Queue
            </h3>
            <span className="font-mono text-xs tabular-nums text-amber-400">
              {activeQueueTracks.length} / {MAX_PLAYLIST_SONGS}
            </span>
          </div>
          <p className="text-xs text-zinc-400 truncate mt-0.5">
            {activeQueueTracks.length > 0
              ? activeQueueTracks.map((t, idx) => `${idx + 1}. ${t.title}`).join(' · ')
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

      {/* Numbered Saved Playlists */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-zinc-100">Saved Numbered Playlists</h3>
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
            No saved playlists yet. Build a sequence with <span className="font-mono text-zinc-200">NEW PLAYLIST [Song 1] THEN [Song 2] THEN [...Song 10 max]</span> and say <span className="font-mono text-zinc-200">SAVE PLAYLIST</span>.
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
                          <span className="text-xs font-mono text-amber-400">· Active</span>
                        )}
                      </div>
                      <p className="text-xs text-zinc-400 mt-0.5 font-mono tabular-nums">
                        {plTracks.length} {plTracks.length === 1 ? 'track' : 'tracks'}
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
                        <span className="font-mono text-zinc-500 mr-1">{i + 1}.</span>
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

      {/* Multi-Format Audio Library */}
      <section className="space-y-4">
        <div>
          <h3 className="text-base font-semibold text-zinc-100">
            Device Audio Library
          </h3>
          <p className="text-xs text-zinc-400 mt-0.5">
            Supports .flac, .alac, .wav, .aiff, .mp3, .aac, .ogg · Tap + to queue songs, then tap Save Playlist above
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
              placeholder="Filter by song, artist, genre, or codec..."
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
          <div className="py-8 text-center text-sm text-zinc-400 border-y border-white/8 space-y-3">
            <p>
              {library.length === 0
                ? 'No audio files in library yet. Import .mp3, .flac, .wav, .aiff, .alac, .aac, or .ogg files from your device.'
                : 'No tracks match your filter.'}
            </p>
            {library.length === 0 && (
              <button
                type="button"
                onClick={onTriggerFileImport}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold inline-flex items-center gap-2 transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Import Audio</span>
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-white/6 border-y border-white/8">
            {filteredTracks.map((track) => {
              const isPlayingThis = currentTrackId === track.id;
              const inQueue = queueIds.includes(track.id);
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
                        {track.artist} · {track.genre} ·{' '}
                        <span className="font-mono text-[11px] tabular-nums">
                          {track.format} {track.bitDepth}-bit/{(track.sampleRate / 1000).toFixed(1)}kHz
                        </span>
                      </p>
                    </div>
                  </button>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className="hidden sm:inline font-mono text-xs tabular-nums text-zinc-400">
                      {formatDuration(track.durationSec)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onAddToScratchQueue(track)}
                      aria-label={`Add ${track.title} to active playlist`}
                      className={`min-h-[44px] min-w-[44px] px-2.5 rounded-lg flex items-center justify-center gap-1 text-xs font-medium transition-colors ${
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
                      className="min-h-[44px] min-w-[44px] rounded-lg bg-white/5 hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300 flex items-center justify-center transition-colors"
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
              <div className="font-mono font-semibold text-zinc-100">{c.format}</div>
              <div className="text-zinc-400">{c.extension}</div>
              <div className="font-mono text-[11px] text-amber-400">{c.supported}</div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
