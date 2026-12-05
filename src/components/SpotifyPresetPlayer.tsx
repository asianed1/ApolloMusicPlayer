import { useState } from 'react';
import { Check, Edit3, ExternalLink, Radio, Trash2 } from 'lucide-react';
import {
  MAX_SPOTIFY_SLOTS,
  SpotifyEmbedKind,
  SpotifyStreamSlot,
} from '../types/audio';

interface SpotifyPresetPlayerProps {
  slots: SpotifyStreamSlot[];
  activeSlotNumber: number | null;
  isMicActive: boolean;
  onSelectSlot: (slotNumber: number) => void;
  onSaveSlot: (
    slotNumber: number,
    label: string,
    spotifyUrl: string,
    spotifyKind: SpotifyEmbedKind,
    spotifyId: string
  ) => void;
  onClearSlot: (slotNumber: number) => void;
}

export function createDefaultSpotifySlots(): SpotifyStreamSlot[] {
  return Array.from({ length: MAX_SPOTIFY_SLOTS }, (_, i) => ({
    slot: i + 1,
    label: '',
    spotifyUrl: '',
    spotifyKind: '',
    spotifyId: '',
  }));
}

export function parseSpotifyUrl(
  urlOrUri: string
): { kind: SpotifyEmbedKind; id: string; canonicalUrl: string } | null {
  const trimmed = urlOrUri.trim();
  const uriMatch = trimmed.match(
    /^spotify:(track|playlist|album|artist|show|episode):([a-zA-Z0-9]+)$/
  );
  if (uriMatch) {
    const kind = uriMatch[1] as SpotifyEmbedKind;
    const id = uriMatch[2];
    return {
      kind,
      id,
      canonicalUrl: `https://open.spotify.com/${kind}/${id}`,
    };
  }
  const urlMatch = trimmed.match(
    /open\.spotify\.com\/(?:intl-[a-z-]+\/)?(track|playlist|album|artist|show|episode)\/([a-zA-Z0-9]+)/
  );
  if (urlMatch) {
    const kind = urlMatch[1] as SpotifyEmbedKind;
    const id = urlMatch[2];
    return {
      kind,
      id,
      canonicalUrl: `https://open.spotify.com/${kind}/${id}`,
    };
  }
  return null;
}

export function SpotifyPresetPlayer({
  slots,
  activeSlotNumber,
  isMicActive,
  onSelectSlot,
  onSaveSlot,
  onClearSlot,
}: SpotifyPresetPlayerProps) {
  const [editingSlot, setEditingSlot] = useState<number>(1);
  const [labelInput, setLabelInput] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeSlot =
    activeSlotNumber !== null
      ? slots.find((s) => s.slot === activeSlotNumber && Boolean(s.spotifyUrl)) ?? null
      : null;

  const openEditorForSlot = (slot: SpotifyStreamSlot) => {
    setEditingSlot(slot.slot);
    setLabelInput(slot.label);
    setUrlInput(slot.spotifyUrl);
    setErrorMsg(null);
  };

  const handleSaveSlot = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const parsed = parseSpotifyUrl(urlInput);
    if (!parsed) {
      setErrorMsg(
        'Enter a valid Spotify track, album, playlist, artist, or show URL.'
      );
      return;
    }

    const cleanLabel =
      labelInput.trim() ||
      `Spotify ${parsed.kind.charAt(0).toUpperCase() + parsed.kind.slice(1)} #${editingSlot}`;

    onSaveSlot(editingSlot, cleanLabel, parsed.canonicalUrl, parsed.kind, parsed.id);
    setLabelInput('');
    setUrlInput('');
    const nextEmpty = slots.find((s) => s.slot !== editingSlot && !s.spotifyUrl);
    if (nextEmpty) {
      setEditingSlot(nextEmpty.slot);
    }
  };

  const configuredCount = slots.filter((s) => Boolean(s.spotifyUrl)).length;

  return (
    <section className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-zinc-100">
            Spotify Stream Selector (12 Slots)
          </h3>
          <p className="text-xs text-zinc-400 mt-0.5">
            Program up to 12 direct Spotify URLs (not queue-adjustable; Spotify account required). Tap a slot or say “SPOTIFY [1–12]” or “SPOTIFY [label]”.
          </p>
        </div>
        <span className="font-mono text-xs tabular-nums text-zinc-400 shrink-0">
          {configuredCount} / {MAX_SPOTIFY_SLOTS}
        </span>
      </div>

      {/* Active Spotify Embedded Player */}
      {activeSlot && activeSlot.spotifyKind && activeSlot.spotifyId && (
        <div className="rounded-xl border border-amber-500/30 bg-[#111317] p-3 space-y-2">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span className="flex items-center gap-1.5 text-zinc-100 font-medium truncate">
              <Radio className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="font-mono text-amber-400">
                #{activeSlot.slot.toString().padStart(2, '0')}
              </span>
              <span className="truncate">{activeSlot.label}</span>
            </span>
            <span className="font-mono text-[11px] tabular-nums shrink-0">
              {isMicActive ? 'Paused (Listening)' : 'Spotify Stream'}
            </span>
          </div>
          {isMicActive ? (
            <div className="h-[152px] rounded-lg bg-[#0B0C0E] border border-white/5 flex items-center justify-center px-4 text-center text-xs text-zinc-400">
              Spotify stream paused while listening. Issue any play or Spotify command to resume streaming immediately.
            </div>
          ) : (
            <iframe
              title={`Spotify embed slot ${activeSlot.slot}: ${activeSlot.label}`}
              src={`https://open.spotify.com/embed/${activeSlot.spotifyKind}/${activeSlot.spotifyId}?utm_source=generator&theme=0`}
              width="100%"
              height="152"
              allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
              loading="lazy"
              className="rounded-lg border-0 bg-[#0B0C0E]"
            />
          )}
        </div>
      )}

      {/* 12 Fixed User-Programmable Slots */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {slots.map((slot) => {
          const isProgrammed = Boolean(slot.spotifyUrl);
          const isActive = activeSlotNumber === slot.slot && isProgrammed;
          const isEditingThis = editingSlot === slot.slot;

          return (
            <div
              key={slot.slot}
              className={`rounded-xl border px-3 py-2 flex items-center justify-between gap-2 transition-colors ${
                isActive
                  ? 'border-amber-500/60 bg-amber-500/10'
                  : isEditingThis
                    ? 'border-white/25 bg-[#161920]'
                    : 'border-white/8 bg-[#111317]'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  if (isProgrammed) {
                    onSelectSlot(slot.slot);
                  } else {
                    openEditorForSlot(slot);
                  }
                }}
                className="flex-1 min-w-0 min-h-[44px] flex items-center gap-2.5 text-left"
              >
                <span
                  className={`font-mono text-xs tabular-nums w-6 shrink-0 ${
                    isActive
                      ? 'text-amber-400 font-semibold'
                      : isProgrammed
                        ? 'text-zinc-300'
                        : 'text-zinc-500'
                  }`}
                >
                  {slot.slot.toString().padStart(2, '0')}
                </span>
                <div className="min-w-0 flex-1">
                  <p
                    className={`text-xs font-medium truncate ${
                      isActive
                        ? 'text-amber-300'
                        : isProgrammed
                          ? 'text-zinc-100'
                          : 'text-zinc-500'
                    }`}
                  >
                    {isProgrammed ? slot.label : 'Empty slot · Tap to program'}
                  </p>
                  {isProgrammed && (
                    <p className="text-[11px] text-zinc-400 font-mono truncate">
                      Spotify {slot.spotifyKind}
                    </p>
                  )}
                </div>
              </button>

              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => openEditorForSlot(slot)}
                  aria-label={`Program or edit Spotify slot ${slot.slot}`}
                  className="min-h-[40px] min-w-[36px] rounded-lg hover:bg-white/10 text-zinc-400 hover:text-zinc-100 flex items-center justify-center transition-colors"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                </button>
                {isProgrammed && (
                  <>
                    <a
                      href={slot.spotifyUrl}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Open Spotify slot ${slot.slot} externally`}
                      className="min-h-[40px] min-w-[36px] rounded-lg hover:bg-white/10 text-zinc-400 hover:text-zinc-100 flex items-center justify-center transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                    <button
                      type="button"
                      onClick={() => onClearSlot(slot.slot)}
                      aria-label={`Clear Spotify slot ${slot.slot}`}
                      className="min-h-[40px] min-w-[36px] rounded-lg hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300 flex items-center justify-center transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Slot Programmer Form */}
      <form
        onSubmit={handleSaveSlot}
        className="rounded-xl border border-white/8 bg-[#111317] p-3.5 space-y-2.5"
      >
        <div className="flex items-center justify-between gap-3">
          <label
            htmlFor="spotify-slot-select"
            className="text-xs font-medium text-zinc-200"
          >
            Program Spotify Slot
          </label>
          <select
            id="spotify-slot-select"
            value={editingSlot}
            onChange={(e) => {
              const chosen = slots.find((s) => s.slot === Number(e.target.value));
              if (chosen) openEditorForSlot(chosen);
            }}
            className="h-9 px-2.5 rounded-lg bg-[#0B0C0E] border border-white/12 text-xs font-mono text-zinc-100 focus:outline-none focus:border-amber-500"
          >
            {slots.map((s) => (
              <option key={s.slot} value={s.slot}>
                Slot {s.slot.toString().padStart(2, '0')}
                {s.label ? ` · ${s.label}` : ' (Empty)'}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <input
            type="text"
            value={labelInput}
            onChange={(e) => setLabelInput(e.target.value)}
            placeholder="Voice/display name (e.g. Morning Jazz)"
            className="w-full h-11 px-3 rounded-lg bg-[#0B0C0E] border border-white/10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
          />
          <input
            type="text"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="https://open.spotify.com/..."
            className="w-full h-11 px-3 rounded-lg bg-[#0B0C0E] border border-white/10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
          />
        </div>

        {errorMsg && <p className="text-xs text-rose-400">{errorMsg}</p>}

        <button
          type="submit"
          className="min-h-[44px] px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap"
        >
          <Check className="w-4 h-4" />
          <span>Save to Slot #{editingSlot.toString().padStart(2, '0')}</span>
        </button>
      </form>
    </section>
  );
}
