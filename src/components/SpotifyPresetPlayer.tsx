import { useState } from 'react';
import { ExternalLink, Plus, Radio, Trash2 } from 'lucide-react';
import { Track } from '../types/audio';

interface SpotifyPresetPlayerProps {
  activeTrack: Track | null;
  isMicActive: boolean;
  isPlaying: boolean;
  spotifyPresets: Track[];
  onAddSpotifyPreset: (track: Track) => void;
  onDeleteSpotifyPreset: (track: Track) => void;
  onSelectTrack: (track: Track) => void;
}

function parseSpotifyUrl(urlOrUri: string): { kind: 'track' | 'playlist' | 'album'; id: string } | null {
  const trimmed = urlOrUri.trim();
  const uriMatch = trimmed.match(/^spotify:(track|playlist|album):([a-zA-Z0-9]+)$/);
  if (uriMatch) {
    return { kind: uriMatch[1] as 'track' | 'playlist' | 'album', id: uriMatch[2] };
  }
  const urlMatch = trimmed.match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?(track|playlist|album)\/([a-zA-Z0-9]+)/);
  if (urlMatch) {
    return { kind: urlMatch[1] as 'track' | 'playlist' | 'album', id: urlMatch[2] };
  }
  return null;
}

export function SpotifyPresetPlayer({
  activeTrack,
  isMicActive,
  isPlaying,
  spotifyPresets,
  onAddSpotifyPreset,
  onDeleteSpotifyPreset,
  onSelectTrack,
}: SpotifyPresetPlayerProps) {
  const [urlInput, setUrlInput] = useState('');
  const [titleInput, setTitleInput] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleAddPreset = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const parsed = parseSpotifyUrl(urlInput);
    if (!parsed) {
      setErrorMsg('Enter a valid Spotify track, album, or playlist URL.');
      return;
    }

    const newPreset: Track = {
      id: `sp-${parsed.id}-${Date.now()}`,
      title: titleInput.trim() || `Spotify ${parsed.kind} (${parsed.id.slice(0, 6)})`,
      artist: 'Spotify Preset Stream',
      album: 'Spotify Cloud Stream',
      genre: 'Stream',
      format: 'SPOTIFY',
      codec: 'Spotify Ogg Vorbis 320kbps',
      sampleRate: 44100,
      bitDepth: 16,
      bitrateKbps: 320,
      durationSec: 210,
      sourceType: 'spotify-preset',
      spotifyUri: `spotify:${parsed.kind}:${parsed.id}`,
    };

    onAddSpotifyPreset(newPreset);
    setUrlInput('');
    setTitleInput('');
  };

  const activeSpotifyParsed =
    activeTrack?.sourceType === 'spotify-preset' && activeTrack.spotifyUri
      ? parseSpotifyUrl(activeTrack.spotifyUri)
      : null;

  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-semibold text-zinc-100">Spotify Stream Presets</h3>
          <p className="text-xs text-zinc-400 mt-0.5">
            Preset Spotify URLs alongside your local lossless library. Full-length playback requires an active Spotify session in your browser.
          </p>
        </div>
      </div>

      {activeSpotifyParsed && (
        <div className="rounded-xl border border-white/10 bg-[#111317] p-3 space-y-2">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span className="flex items-center gap-1.5 text-zinc-200 font-medium">
              <Radio className="w-3.5 h-3.5 text-amber-400" />
              Active Spotify Stream
            </span>
            <span className="font-mono text-[11px] tabular-nums">
              {isMicActive ? 'Gated (Mic On)' : isPlaying ? 'Stream Ready' : 'Paused'}
            </span>
          </div>
          {isMicActive ? (
            <div className="h-[152px] rounded-lg bg-[#0B0C0E] border border-white/5 flex items-center justify-center px-4 text-center text-xs text-zinc-400">
              Spotify stream gated while microphone is active. Turn Mic off to resume stream.
            </div>
          ) : (
            <iframe
              title={`Spotify embed for ${activeTrack?.title}`}
              src={`https://open.spotify.com/embed/${activeSpotifyParsed.kind}/${activeSpotifyParsed.id}?utm_source=generator&theme=0`}
              width="100%"
              height="152"
              allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
              loading="lazy"
              className="rounded-lg border-0 bg-[#0B0C0E]"
            />
          )}
        </div>
      )}

      {spotifyPresets.length === 0 ? (
        <div className="py-5 text-xs text-zinc-400 border-y border-white/8">
          No Spotify stream URLs saved yet. Paste a Spotify track, album, or playlist URL below.
        </div>
      ) : (
        <div className="divide-y divide-white/6 border-y border-white/8">
          {spotifyPresets.map((preset) => {
            const isActive = activeTrack?.id === preset.id;
            return (
              <div
                key={preset.id}
                className="py-3 flex items-center justify-between gap-3"
              >
                <button
                  type="button"
                  onClick={() => onSelectTrack(preset)}
                  className="flex-1 text-left min-h-[44px] flex flex-col justify-center hover:text-amber-300 transition-colors"
                >
                  <span className={`text-sm font-medium truncate ${isActive ? 'text-amber-400' : 'text-zinc-100'}`}>
                    {preset.title}
                  </span>
                  <span className="text-xs text-zinc-400 mt-0.5 font-mono">
                    {preset.artist} · {preset.codec}
                  </span>
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  <a
                    href={
                      preset.spotifyUri
                        ? `https://open.spotify.com/${preset.spotifyUri.split(':')[1]}/${preset.spotifyUri.split(':')[2]}`
                        : 'https://open.spotify.com'
                    }
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`Open ${preset.title} in Spotify`}
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center text-zinc-400 hover:text-zinc-100 transition-colors"
                  >
                    <ExternalLink className="w-4 h-4" />
                  </a>
                  <button
                    type="button"
                    onClick={() => onDeleteSpotifyPreset(preset)}
                    aria-label={`Delete ${preset.title} preset`}
                    className="min-h-[44px] min-w-[44px] rounded-lg hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300 flex items-center justify-center transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <form onSubmit={handleAddPreset} className="space-y-2.5 pt-1">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <input
            type="text"
            value={titleInput}
            onChange={(e) => setTitleInput(e.target.value)}
            placeholder="Preset label (e.g. Morning Focus)"
            className="w-full h-11 px-3 rounded-lg bg-[#14161A] border border-white/10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
          />
          <input
            type="text"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="https://open.spotify.com/track/..."
            className="w-full h-11 px-3 rounded-lg bg-[#14161A] border border-white/10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
          />
        </div>
        {errorMsg && <p className="text-xs text-rose-400">{errorMsg}</p>}
        <button
          type="submit"
          className="min-h-[44px] px-4 py-2 rounded-lg bg-white/8 hover:bg-white/14 text-sm font-medium text-zinc-100 inline-flex items-center gap-2 transition-colors whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          Add Spotify Preset
        </button>
      </form>
    </section>
  );
}
