import { useEffect, useRef, useState } from 'react';
import { Check, Edit3, ExternalLink, Radio, Trash2, X } from 'lucide-react';
import {
  MAX_SPOTIFY_SLOTS,
  SpotifyEmbedKind,
  SpotifyStreamSlot,
} from '../types/audio';

interface SpotifyPresetPlayerProps {
  slots: SpotifyStreamSlot[];
  activeSlotNumber: number | null;
  isMicActive: boolean;
  isAndroidAutoConnected?: boolean;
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
    /open\.spotify\.com\/(?:(?:embed|intl-[a-z-]+|user\/[^/]+)\/)*(track|playlist|album|artist|show|episode)\/([a-zA-Z0-9]+)/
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
  isAndroidAutoConnected = false,
  onSelectSlot,
  onSaveSlot,
  onClearSlot,
}: SpotifyPresetPlayerProps) {
  const [editingSlot, setEditingSlot] = useState<number | null>(null);
  const [labelInput, setLabelInput] = useState('');
  const [urlInput, setUrlInput] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const labelInputRef = useRef<HTMLInputElement | null>(null);
  const editorCardRef = useRef<HTMLDivElement | null>(null);

  const activeSlot =
    activeSlotNumber !== null
      ? slots.find((s) => s.slot === activeSlotNumber && Boolean(s.spotifyUrl)) ?? null
      : null;

  useEffect(() => {
    if (editingSlot !== null) {
      editorCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      const timer = window.setTimeout(() => {
        labelInputRef.current?.focus();
      }, 60);
      return () => window.clearTimeout(timer);
    }
  }, [editingSlot]);

  const openEditorForSlot = (slot: SpotifyStreamSlot) => {
    if (editingSlot === slot.slot) {
      setEditingSlot(null);
      setErrorMsg(null);
      return;
    }
    setEditingSlot(slot.slot);
    setLabelInput(slot.label);
    setUrlInput(slot.spotifyUrl);
    setErrorMsg(null);
  };

  const closeEditor = () => {
    setEditingSlot(null);
    setLabelInput('');
    setUrlInput('');
    setErrorMsg(null);
  };

  const handleSaveSlot = (e: React.FormEvent) => {
    e.preventDefault();
    if (editingSlot === null) return;
    setErrorMsg(null);

    if (/spotify\.link\//i.test(urlInput)) {
      setErrorMsg(
        'Short spotify.link URLs cannot be embedded directly. Open the link in a browser and copy the full open.spotify.com/... URL.'
      );
      return;
    }

    const parsed = parseSpotifyUrl(urlInput);
    if (!parsed) {
      setErrorMsg(
        'Enter a valid Spotify URL (e.g. https://open.spotify.com/playlist/... or track/...).'
      );
      return;
    }

    const cleanLabel =
      labelInput.trim() ||
      `Spotify ${parsed.kind.charAt(0).toUpperCase() + parsed.kind.slice(1)} #${editingSlot}`;

    onSaveSlot(editingSlot, cleanLabel, parsed.canonicalUrl, parsed.kind, parsed.id);
    closeEditor();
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
            Program up to 12 direct Spotify URLs (not queue-adjustable; Spotify account required). Tap an empty slot or edit icon to program, or say “SPOTIFY [1–12]”.
          </p>
          <p className="text-xs text-amber-400/90 mt-1">
            Note: Spotify Streams are disabled in Android Auto. Local audio tracks and saved playlists work natively on Android Auto.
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
              {isAndroidAutoConnected
                ? 'Disabled (Android Auto)'
                : isMicActive
                  ? 'Paused (Listening)'
                  : 'Spotify Stream'}
            </span>
          </div>
          {isAndroidAutoConnected ? (
            <div className="h-[152px] rounded-lg bg-[#0B0C0E] border border-white/5 flex items-center justify-center px-4 text-center text-xs text-amber-300">
              Spotify Streams are disabled in Android Auto. Select local tracks or saved playlists from the Android Auto display.
            </div>
          ) : isMicActive ? (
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

      {/* 12 Fixed User-Programmable Slots with Inline Editor */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {slots.map((slot) => {
          const isProgrammed = Boolean(slot.spotifyUrl);
          const isActive = activeSlotNumber === slot.slot && isProgrammed;
          const isEditingThis = editingSlot === slot.slot;

          return (
            <div
              key={slot.slot}
              ref={isEditingThis ? editorCardRef : undefined}
              className={`rounded-xl border transition-colors ${
                isEditingThis
                  ? 'sm:col-span-2 border-amber-500/60 bg-[#161920] p-3 space-y-3'
                  : isActive
                    ? 'border-amber-500/60 bg-amber-500/10 px-3 py-2'
                    : 'border-white/8 bg-[#111317] px-3 py-2'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (isProgrammed && !isEditingThis) {
                      onSelectSlot(slot.slot);
                    } else {
                      openEditorForSlot(slot);
                    }
                  }}
                  className="flex-1 min-w-0 min-h-[44px] touch-manipulation cursor-pointer flex items-center gap-2.5 text-left"
                >
                  <span
                    className={`font-mono text-xs tabular-nums w-6 shrink-0 ${
                      isActive || isEditingThis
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
                            : 'text-zinc-400'
                      }`}
                    >
                      {isEditingThis
                        ? `Programming Slot #${slot.slot.toString().padStart(2, '0')}`
                        : isProgrammed
                          ? slot.label
                          : 'Empty slot · Tap to program'}
                    </p>
                    {isProgrammed && !isEditingThis && (
                      <p className="text-[11px] text-zinc-400 font-mono truncate">
                        Spotify {slot.spotifyKind}
                      </p>
                    )}
                  </div>
                </button>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openEditorForSlot(slot);
                    }}
                    aria-label={
                      isEditingThis
                        ? `Close editor for Spotify slot ${slot.slot}`
                        : `Program or edit Spotify slot ${slot.slot}`
                    }
                    className={`min-h-[44px] min-w-[44px] rounded-lg touch-manipulation cursor-pointer flex items-center justify-center transition-colors ${
                      isEditingThis
                        ? 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
                        : 'bg-white/5 hover:bg-white/12 text-zinc-300 hover:text-white'
                    }`}
                  >
                    {isEditingThis ? (
                      <X className="w-4 h-4" />
                    ) : (
                      <Edit3 className="w-4 h-4" />
                    )}
                  </button>
                  {isProgrammed && !isEditingThis && (
                    <>
                      <a
                        href={slot.spotifyUrl}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Open Spotify slot ${slot.slot} externally`}
                        className="min-h-[44px] min-w-[44px] rounded-lg hover:bg-white/10 text-zinc-400 hover:text-zinc-100 flex items-center justify-center transition-colors"
                      >
                        <ExternalLink className="w-4 h-4" />
                      </a>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onClearSlot(slot.slot);
                        }}
                        aria-label={`Clear Spotify slot ${slot.slot}`}
                        className="min-h-[44px] min-w-[44px] rounded-lg touch-manipulation cursor-pointer hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300 flex items-center justify-center transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Inline Slot Editor Form — appears directly inside the tapped slot */}
              {isEditingThis && (
                <form onSubmit={handleSaveSlot} className="space-y-2.5 pt-2 border-t border-white/10">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      ref={labelInputRef}
                      type="text"
                      value={labelInput}
                      onChange={(e) => setLabelInput(e.target.value)}
                      placeholder="Voice/display name (e.g. Morning Jazz)"
                      className="w-full h-11 px-3 rounded-lg bg-[#0B0C0E] border border-white/15 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
                    />
                    <input
                      type="text"
                      value={urlInput}
                      onChange={(e) => setUrlInput(e.target.value)}
                      placeholder="https://open.spotify.com/..."
                      className="w-full h-11 px-3 rounded-lg bg-[#0B0C0E] border border-white/15 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
                    />
                  </div>

                  {errorMsg && <p className="text-xs text-rose-400">{errorMsg}</p>}

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="submit"
                      className="min-h-[44px] px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap touch-manipulation cursor-pointer"
                    >
                      <Check className="w-4 h-4" />
                      <span>Save Slot #{slot.slot.toString().padStart(2, '0')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={closeEditor}
                      className="min-h-[44px] px-3.5 py-2 rounded-lg bg-white/8 hover:bg-white/14 text-zinc-200 text-xs font-medium transition-colors whitespace-nowrap touch-manipulation cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
