import { useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  ListPlus,
  Play,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import { SavedPlaylist, Track } from '../types/audio';

interface LibraryAndPlaylistsProps {
  library: Track[];
  currentTrackId: string | null;
  queueIds: string[];
  activeQueueTracks: Track[];
  currentTrackIndex: number;
  savedPlaylists: SavedPlaylist[];
  activeSavedPlaylistNumber: number | null;
  onPlayTrack: (track: Track) => void;
  onSelectQueueTrack: (idx: number) => void;
  onMoveQueueItem: (idx: number, dir: 'up' | 'down') => void;
  onRemoveQueueItem: (idx: number) => void;
  onAddToScratchQueue: (track: Track) => void;
  onAddTrackToSavedPlaylist: (playlistNumber: number, track: Track) => void;
  onCreatePlaylistWithTrack: (track: Track) => void;
  onSaveActivePlaylist: () => void;
  onPlaySavedPlaylist: (playlistNumber: number) => void;
  onDeletePlaylist: (playlistNumber: number) => void;
  onDeleteTrack: (track: Track) => void;
}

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
  currentTrackId,
  queueIds,
  activeQueueTracks,
  currentTrackIndex,
  savedPlaylists,
  activeSavedPlaylistNumber,
  onPlayTrack,
  onSelectQueueTrack,
  onMoveQueueItem,
  onRemoveQueueItem,
  onAddToScratchQueue,
  onAddTrackToSavedPlaylist,
  onCreatePlaylistWithTrack,
  onSaveActivePlaylist,
  onPlaySavedPlaylist,
  onDeletePlaylist,
  onDeleteTrack,
}: LibraryAndPlaylistsProps) {
  const [pickerTrackId, setPickerTrackId] = useState<string | null>(null);

  const localSongs = library.filter(
    (t) => t.sourceType === 'local-file' || t.sourceType === 'builtin-synth'
  );

  return (
    <div className="space-y-6">
      {/* Library */}
      <section className="rounded-2xl bg-[#13151A] border border-white/8 p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Library
          </h2>
          <span className="font-mono text-xs tabular-nums text-zinc-500">
            {localSongs.length}
          </span>
        </div>

        {localSongs.length === 0 ? (
          <p className="text-xs text-zinc-500 py-3 border-t border-white/8">
            Tap Import Audio to add songs or audiobooks.
          </p>
        ) : (
          <div className="divide-y divide-white/6 border-t border-white/8 max-h-80 overflow-y-auto">
            {localSongs.map((track) => {
              const isPlayingThis = currentTrackId === track.id;
              const isInQueue = queueIds.includes(track.id);
              const isPickerOpen = pickerTrackId === track.id;

              return (
                <div key={track.id} className="py-2 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onPlayTrack(track)}
                      className="flex-1 min-w-0 min-h-[40px] flex items-center justify-between gap-3 text-left"
                    >
                      <div className="min-w-0">
                        <p
                          className={`text-sm font-medium truncate ${
                            isPlayingThis
                              ? 'text-amber-400'
                              : 'text-zinc-100 hover:text-amber-200'
                          }`}
                        >
                          {track.title}
                        </p>
                        <p className="text-xs text-zinc-400 truncate">
                          {track.artist}
                        </p>
                      </div>
                      <span className="font-mono text-[11px] tabular-nums text-zinc-400 shrink-0">
                        {track.format} · {formatDuration(track.durationSec)}
                      </span>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setPickerTrackId(isPickerOpen ? null : track.id)
                        }
                        aria-expanded={isPickerOpen}
                        aria-label={`Select playlist for ${track.title}`}
                        className={`min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center transition-colors ${
                          isPickerOpen
                            ? 'bg-amber-500 text-zinc-950'
                            : isInQueue
                              ? 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
                              : 'bg-white/5 hover:bg-white/10 text-zinc-300'
                        }`}
                      >
                        <ListPlus className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteTrack(track)}
                        aria-label={`Delete ${track.title}`}
                        className="min-h-[36px] min-w-[36px] rounded-lg hover:bg-rose-500/20 text-zinc-500 hover:text-rose-300 flex items-center justify-center"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {isPickerOpen && (
                    <div className="flex flex-wrap items-center gap-1.5 pl-1 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          onAddToScratchQueue(track);
                          setPickerTrackId(null);
                        }}
                        className="min-h-[32px] px-2.5 rounded-lg bg-white/8 hover:bg-white/15 text-xs text-zinc-100 inline-flex items-center gap-1"
                      >
                        {isInQueue ? (
                          <Check className="w-3 h-3 text-amber-400" />
                        ) : (
                          <Plus className="w-3 h-3 text-amber-400" />
                        )}
                        <span>Queue</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          onCreatePlaylistWithTrack(track);
                          setPickerTrackId(null);
                        }}
                        className="min-h-[32px] px-2.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-xs font-medium text-amber-300 inline-flex items-center gap-1"
                      >
                        <Plus className="w-3 h-3" />
                        <span>New Playlist</span>
                      </button>

                      {savedPlaylists.map((pl) => {
                        const alreadyInPl = pl.trackIds.includes(track.id);
                        return (
                          <button
                            key={pl.number}
                            type="button"
                            onClick={() => {
                              onAddTrackToSavedPlaylist(pl.number, track);
                              setPickerTrackId(null);
                            }}
                            className="min-h-[32px] px-2.5 rounded-lg bg-[#1C2027] hover:bg-white/15 border border-white/10 text-xs text-zinc-200 inline-flex items-center gap-1 max-w-[180px]"
                          >
                            {alreadyInPl ? (
                              <Check className="w-3 h-3 text-amber-400 shrink-0" />
                            ) : (
                              <Plus className="w-3 h-3 text-zinc-400 shrink-0" />
                            )}
                            <span className="truncate">
                              #{pl.number} {pl.name}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Saved Playlists & Active Queue */}
      <section className="rounded-2xl bg-[#13151A] border border-white/8 p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
            Playlists
          </h2>
          {activeQueueTracks.length > 0 && (
            <button
              type="button"
              onClick={onSaveActivePlaylist}
              className="min-h-[32px] px-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold inline-flex items-center gap-1"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save</span>
            </button>
          )}
        </div>

        {/* Saved Numbered Playlists */}
        {savedPlaylists.length > 0 && (
          <div className="divide-y divide-white/6 border-t border-white/8">
            {savedPlaylists.map((pl) => {
              const isActive = activeSavedPlaylistNumber === pl.number;
              return (
                <div
                  key={pl.number}
                  className="py-2 flex items-center justify-between gap-2"
                >
                  <button
                    type="button"
                    onClick={() => onPlaySavedPlaylist(pl.number)}
                    className="flex-1 min-w-0 text-left flex items-center gap-2"
                  >
                    <span className="font-mono text-xs text-amber-400 shrink-0">
                      #{pl.number}
                    </span>
                    <span
                      className={`text-sm font-medium truncate ${
                        isActive ? 'text-amber-300' : 'text-zinc-100'
                      }`}
                    >
                      {pl.name}
                    </span>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onPlaySavedPlaylist(pl.number)}
                      aria-label={`Play playlist ${pl.number}`}
                      className="min-h-[34px] min-w-[34px] rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 flex items-center justify-center"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeletePlaylist(pl.number)}
                      aria-label={`Delete playlist ${pl.number}`}
                      className="min-h-[34px] min-w-[34px] rounded-lg hover:bg-rose-500/20 text-zinc-500 hover:text-rose-300 flex items-center justify-center"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Current Queue */}
        {activeQueueTracks.length > 0 && (
          <div className="divide-y divide-white/6 border-t border-white/8 max-h-52 overflow-y-auto">
            {activeQueueTracks.map((trk, idx) => {
              const isCurrent = idx === currentTrackIndex;
              return (
                <div
                  key={`${trk.id}-${idx}`}
                  className="py-1.5 flex items-center justify-between gap-2"
                >
                  <button
                    type="button"
                    onClick={() => onSelectQueueTrack(idx)}
                    className="flex-1 min-w-0 text-left flex items-center gap-2"
                  >
                    <span className="font-mono text-xs text-zinc-500 w-4 shrink-0">
                      {idx + 1}.
                    </span>
                    <span
                      className={`text-xs truncate ${
                        isCurrent ? 'text-amber-300 font-semibold' : 'text-zinc-300'
                      }`}
                    >
                      {trk.title}
                    </span>
                  </button>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => onMoveQueueItem(idx, 'up')}
                      aria-label={`Move ${trk.title} up`}
                      className="min-h-[30px] min-w-[28px] rounded hover:bg-white/10 disabled:opacity-25 flex items-center justify-center text-zinc-400"
                    >
                      <ChevronUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === activeQueueTracks.length - 1}
                      onClick={() => onMoveQueueItem(idx, 'down')}
                      aria-label={`Move ${trk.title} down`}
                      className="min-h-[30px] min-w-[28px] rounded hover:bg-white/10 disabled:opacity-25 flex items-center justify-center text-zinc-400"
                    >
                      <ChevronDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveQueueItem(idx)}
                      aria-label={`Remove ${trk.title}`}
                      className="min-h-[30px] min-w-[28px] rounded hover:bg-rose-500/20 flex items-center justify-center text-zinc-500 hover:text-rose-300"
                    >
                      ×
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {savedPlaylists.length === 0 && activeQueueTracks.length === 0 && (
          <p className="text-xs text-zinc-500 py-2 border-t border-white/8">
            No saved playlists yet.
          </p>
        )}
      </section>
    </div>
  );
}
