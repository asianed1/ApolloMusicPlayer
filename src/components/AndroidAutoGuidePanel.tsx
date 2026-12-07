import { Car, CheckCircle2, Mic, Smartphone } from 'lucide-react';

interface AndroidAutoGuidePanelProps {
  isAndroidAutoConnected: boolean;
  trackCount: number;
  audiobookCount: number;
  podcastCount: number;
  radioCount: number;
  playlistCount: number;
}

const ASSISTANT_EXAMPLES = [
  '"Hey Google, play Hotel California on ApolloMusicPlayer"',
  '"Hey Google, play Playlist 1 on ApolloMusicPlayer"',
  '"Hey Google, play Global News Podcast on ApolloMusicPlayer"',
  '"Hey Google, pause" / "Next track" / "Skip forward 30 seconds"',
];

export function AndroidAutoGuidePanel({
  isAndroidAutoConnected,
  trackCount,
  audiobookCount,
  podcastCount,
  radioCount,
  playlistCount,
}: AndroidAutoGuidePanelProps) {
  return (
    <section className="space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
            <Car className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-zinc-100">
              Android Auto &amp; Google Assistant
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Native MediaBrowserServiceCompat templates + car Assistant voice control
            </p>
          </div>
        </div>
        <span
          className={`text-xs font-mono shrink-0 ${
            isAndroidAutoConnected ? 'text-amber-400' : 'text-zinc-400'
          }`}
        >
          {isAndroidAutoConnected ? 'Connected' : 'Ready'}
        </span>
      </div>

      {/* Synced Car Library Summary */}
      <div className="rounded-xl bg-[#111317] border border-white/8 p-4 space-y-3">
        <div className="flex items-center gap-2 text-xs font-medium text-zinc-200">
          <Smartphone className="w-4 h-4 text-amber-400 shrink-0" />
          <span>Phone &amp; Car Sync Summary</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
          <div className="p-2.5 rounded-lg bg-[#15181E] border border-white/6">
            <div className="font-mono text-sm font-semibold text-zinc-100 tabular-nums">
              {trackCount}
            </div>
            <div className="text-zinc-400">Music Tracks</div>
          </div>
          <div className="p-2.5 rounded-lg bg-[#15181E] border border-white/6">
            <div className="font-mono text-sm font-semibold text-zinc-100 tabular-nums">
              {playlistCount}
            </div>
            <div className="text-zinc-400">Playlists</div>
          </div>
          <div className="p-2.5 rounded-lg bg-[#15181E] border border-white/6">
            <div className="font-mono text-sm font-semibold text-zinc-100 tabular-nums">
              {audiobookCount}
            </div>
            <div className="text-zinc-400">Audiobooks</div>
          </div>
          <div className="p-2.5 rounded-lg bg-[#15181E] border border-white/6">
            <div className="font-mono text-sm font-semibold text-zinc-100 tabular-nums">
              {podcastCount}
            </div>
            <div className="text-zinc-400">Podcasts</div>
          </div>
          <div className="p-2.5 rounded-lg bg-[#15181E] border border-white/6">
            <div className="font-mono text-sm font-semibold text-zinc-100 tabular-nums">
              {radioCount}
            </div>
            <div className="text-zinc-400">Radio Streams</div>
          </div>
        </div>
      </div>

      {/* Car Screen Controls */}
      <div className="rounded-xl bg-[#111317] border border-white/8 p-4 space-y-2.5 text-xs text-zinc-300">
        <div className="flex items-center gap-2 font-medium text-zinc-100">
          <CheckCircle2 className="w-4 h-4 text-amber-400 shrink-0" />
          <span>Included Android Auto Car Screen Controls</span>
        </div>
        <ul className="space-y-1.5 text-zinc-400 pl-6 list-disc">
          <li>4 root browse tabs: Music &amp; Playlists, Audiobooks (+ Chapters), Podcasts, and Radio</li>
          <li>Car screen buttons for Play/Pause, Next/Previous, -15s Rewind, +30s Forward, and Speed cycling</li>
          <li>Automatic audiobook &amp; podcast timestamp sync between phone and car</li>
        </ul>
      </div>

      {/* Google Assistant Integration */}
      <div className="rounded-xl bg-[#111317] border border-white/8 p-4 space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-medium text-zinc-100">
          <Mic className="w-4 h-4 text-amber-400 shrink-0" />
          <span>Google Assistant Voice Commands (Phone &amp; Car)</span>
        </div>
        <div className="space-y-1.5">
          {ASSISTANT_EXAMPLES.map((cmd) => (
            <div
              key={cmd}
              className="px-3 py-2 rounded-lg bg-[#0B0C0E] border border-white/6 font-mono text-[11px] text-zinc-300"
            >
              {cmd}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
