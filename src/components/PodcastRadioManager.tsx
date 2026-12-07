import { useState } from 'react';
import {
  Check,
  ListPlus,
  Play,
  Plus,
  Podcast,
  Radio,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import {
  episodeToTrack,
  PodcastSearchResult,
  PRESET_PODCAST_FEEDS,
  searchApplePodcasts,
} from '../services/mediaFeedService';
import { PodcastSubscription, Track } from '../types/audio';

interface PodcastRadioManagerProps {
  podcasts: PodcastSubscription[];
  radioStations: Track[];
  currentTrackId: string | null;
  resumePositions: Record<string, number>;
  onSubscribePodcast: (feedUrl: string) => Promise<void>;
  onRefreshPodcast: (feed: PodcastSubscription) => Promise<void>;
  onRemovePodcast: (feedId: string) => void;
  onAddRadioStation: (name: string, streamUrl: string, genre: string) => Promise<void>;
  onRemoveRadioStation: (stationId: string) => void;
  onPlayTrack: (track: Track) => void;
  onAddToQueue: (track: Track) => void;
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${rem.toString().padStart(2, '0')}`;
  return `${m}:${rem.toString().padStart(2, '0')}`;
}

export function PodcastRadioManager({
  podcasts,
  radioStations,
  currentTrackId,
  resumePositions,
  onSubscribePodcast,
  onRefreshPodcast,
  onRemovePodcast,
  onAddRadioStation,
  onRemoveRadioStation,
  onPlayTrack,
  onAddToQueue,
}: PodcastRadioManagerProps) {
  const [rssUrl, setRssUrl] = useState('');
  const [rssBusy, setRssBusy] = useState(false);
  const [subscribingUrl, setSubscribingUrl] = useState<string | null>(null);
  const [rssError, setRssError] = useState<string | null>(null);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [expandedFeedId, setExpandedFeedId] = useState<string | null>(
    podcasts[0]?.id ?? null
  );

  // Apple Podcasts Directory Search
  const [appleQuery, setAppleQuery] = useState('');
  const [appleBusy, setAppleBusy] = useState(false);
  const [appleResults, setAppleResults] = useState<PodcastSearchResult[]>([]);
  const [appleError, setAppleError] = useState<string | null>(null);

  const [stationName, setStationName] = useState('');
  const [stationUrl, setStationUrl] = useState('');
  const [stationGenre, setStationGenre] = useState('');
  const [radioError, setRadioError] = useState<string | null>(null);

  const subscribedUrls = new Set(podcasts.map((p) => p.feedUrl));

  const subscribeToFeedUrl = async (feedUrl: string, label?: string) => {
    setRssError(null);
    setSubscribingUrl(feedUrl);
    try {
      await onSubscribePodcast(feedUrl);
      setExpandedFeedId(`pod-${feedUrl}`);
    } catch (err) {
      const base =
        err instanceof Error ? err.message : 'Unable to load podcast RSS feed.';
      const isCorsFetchFail =
        base.toLowerCase().includes('failed to fetch') ||
        base.toLowerCase().includes('networkerror');
      setRssError(
        isCorsFetchFail
          ? `${label ? `${label}: ` : ''}Remote RSS server blocked browser CORS preview; inside the installed Android APK this feed fetches natively.`
          : base
      );
    } finally {
      setSubscribingUrl(null);
    }
  };

  const handleSubscribe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rssUrl.trim()) return;
    setRssBusy(true);
    try {
      await subscribeToFeedUrl(rssUrl.trim());
      setRssUrl('');
    } finally {
      setRssBusy(false);
    }
  };

  const handleSearchApple = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!appleQuery.trim()) return;
    setAppleError(null);
    setAppleBusy(true);
    try {
      const results = await searchApplePodcasts(appleQuery.trim());
      setAppleResults(results);
      if (results.length === 0) {
        setAppleError('No matching podcasts with public RSS feeds found.');
      }
    } catch (err) {
      setAppleError(
        err instanceof Error ? err.message : 'Unable to search Apple Podcasts directory.'
      );
    } finally {
      setAppleBusy(false);
    }
  };

  const handleRefresh = async (feed: PodcastSubscription) => {
    setRssError(null);
    setRefreshingId(feed.id);
    try {
      await onRefreshPodcast(feed);
    } catch (err) {
      setRssError(err instanceof Error ? err.message : 'Unable to refresh feed.');
    } finally {
      setRefreshingId(null);
    }
  };

  const handleAddStation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stationUrl.trim()) return;
    setRadioError(null);
    try {
      await onAddRadioStation(
        stationName.trim(),
        stationUrl.trim(),
        stationGenre.trim() || 'Internet Radio'
      );
      setStationName('');
      setStationUrl('');
      setStationGenre('');
    } catch (err) {
      setRadioError(err instanceof Error ? err.message : 'Invalid stream URL.');
    }
  };

  return (
    <div className="space-y-8">
      {/* Preset NPR & BBC Shows + Apple Podcasts Search + Custom RSS */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <Podcast className="w-4 h-4 text-amber-400" />
          <div>
            <h4 className="text-sm font-semibold text-zinc-100">
              Podcast Presets, Apple Podcasts Directory &amp; Custom RSS
            </h4>
            <p className="text-xs text-zinc-400">
              One-tap subscribe to NPR &amp; BBC feeds, search Apple Podcasts for real RSS shows, or paste any RSS feed URL.
            </p>
          </div>
        </div>

        {/* Featured Presets: NPR & BBC */}
        <div className="space-y-2">
          <p className="text-xs font-medium text-zinc-300">
            Preset Podcasts (NPR &amp; BBC)
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {PRESET_PODCAST_FEEDS.map((preset) => {
              const isSubscribed = subscribedUrls.has(preset.feedUrl);
              const isLoadingThis = subscribingUrl === preset.feedUrl;
              return (
                <div
                  key={preset.id}
                  className="p-3 rounded-xl bg-[#111317] border border-white/8 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-zinc-100 truncate">
                      {preset.title}
                    </p>
                    <p className="text-[11px] text-zinc-400 truncate">
                      {preset.author} · {preset.genre}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isLoadingThis}
                    onClick={() => subscribeToFeedUrl(preset.feedUrl, preset.title)}
                    className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 transition-colors ${
                      isSubscribed
                        ? 'bg-white/8 text-amber-300 hover:bg-white/12'
                        : 'bg-amber-500 hover:bg-amber-400 text-zinc-950'
                    } disabled:opacity-50`}
                  >
                    {isLoadingThis ? (
                      <span>Loading...</span>
                    ) : isSubscribed ? (
                      <>
                        <Check className="w-3 h-3" />
                        <span>Subscribed</span>
                      </>
                    ) : (
                      <>
                        <Plus className="w-3 h-3" />
                        <span>Subscribe</span>
                      </>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* Search Apple Podcasts Directory */}
        <div className="space-y-2.5 pt-1">
          <p className="text-xs font-medium text-zinc-300">
            Discover &amp; Select Shows from Apple Podcasts
          </p>
          <form onSubmit={handleSearchApple} className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={appleQuery}
                onChange={(e) => setAppleQuery(e.target.value)}
                placeholder="Search Apple Podcasts (e.g. Radiolab, TED, History, Jazz)..."
                className="w-full h-11 pl-9 pr-3 rounded-lg bg-[#14161A] border border-white/10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
              />
            </div>
            <button
              type="submit"
              disabled={appleBusy}
              className="min-h-[44px] px-4 rounded-lg bg-white/10 hover:bg-white/15 disabled:opacity-50 text-zinc-100 text-xs font-semibold whitespace-nowrap transition-colors"
            >
              {appleBusy ? 'Searching...' : 'Search Apple Podcasts'}
            </button>
          </form>

          {appleError && (
            <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
              {appleError}
            </p>
          )}

          {appleResults.length > 0 && (
            <div className="max-h-72 overflow-y-auto divide-y divide-white/6 rounded-xl border border-white/10 bg-[#111317]">
              {appleResults.map((item) => {
                const isSubscribed = subscribedUrls.has(item.feedUrl);
                const isLoadingThis = subscribingUrl === item.feedUrl;
                return (
                  <div
                    key={item.id}
                    className="p-3 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {item.coverUrl ? (
                        <img
                          src={item.coverUrl}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          className="w-10 h-10 rounded-lg object-cover shrink-0 bg-zinc-900"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-lg bg-[#181B20] border border-white/8 flex items-center justify-center shrink-0 text-amber-400">
                          <Podcast className="w-4 h-4" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-zinc-100 truncate">
                          {item.title}
                        </p>
                        <p className="text-xs text-zinc-400 truncate">
                          {item.author} · {item.genre}
                          {item.episodeCount ? ` · ${item.episodeCount} eps` : ''}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={isLoadingThis}
                      onClick={() => subscribeToFeedUrl(item.feedUrl, item.title)}
                      className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1 shrink-0 transition-colors ${
                        isSubscribed
                          ? 'bg-white/8 text-amber-300 hover:bg-white/12'
                          : 'bg-amber-500 hover:bg-amber-400 text-zinc-950'
                      } disabled:opacity-50`}
                    >
                      {isLoadingThis
                        ? 'Adding...'
                        : isSubscribed
                          ? 'Subscribed'
                          : 'Subscribe'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Custom Direct RSS URL */}
        <form onSubmit={handleSubscribe} className="flex flex-col sm:flex-row gap-2 pt-1">
          <input
            type="url"
            value={rssUrl}
            onChange={(e) => setRssUrl(e.target.value)}
            placeholder="Or paste any custom podcast RSS URL (https://...)..."
            className="flex-1 h-11 px-3 rounded-lg bg-[#14161A] border border-white/10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
          />
          <button
            type="submit"
            disabled={rssBusy}
            className="min-h-[44px] px-4 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 text-xs font-semibold whitespace-nowrap transition-colors"
          >
            {rssBusy ? 'Loading Feed...' : 'Subscribe RSS'}
          </button>
        </form>

        {rssError && (
          <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
            {rssError}
          </p>
        )}

        {/* Active Subscribed Feeds */}
        {podcasts.length === 0 ? (
          <div className="rounded-xl border border-white/8 bg-[#111317] p-4 text-xs text-zinc-400">
            No podcast RSS feeds subscribed yet. Tap any NPR/BBC preset above or search Apple Podcasts.
          </div>
        ) : (
          <div className="space-y-3">
            {podcasts.map((feed) => {
              const isExpanded = expandedFeedId === feed.id;
              return (
                <div
                  key={feed.id}
                  className="rounded-xl border border-white/10 bg-[#111317] overflow-hidden"
                >
                  <div className="p-3.5 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setExpandedFeedId(isExpanded ? null : feed.id)}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left"
                    >
                      {feed.coverUrl ? (
                        <img
                          src={feed.coverUrl}
                          alt={feed.title}
                          referrerPolicy="no-referrer"
                          className="w-11 h-11 rounded-lg object-cover shrink-0 bg-zinc-900"
                        />
                      ) : (
                        <div className="w-11 h-11 rounded-lg bg-[#181B20] border border-white/8 flex items-center justify-center shrink-0 text-amber-400">
                          <Podcast className="w-5 h-5" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-zinc-100 truncate">
                          {feed.title}
                        </p>
                        <p className="text-xs text-zinc-400 truncate">
                          {feed.author} · {feed.episodes.length} episodes
                        </p>
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleRefresh(feed)}
                        disabled={refreshingId === feed.id}
                        aria-label={`Refresh ${feed.title}`}
                        className="min-h-[40px] min-w-[40px] rounded-lg bg-white/5 hover:bg-white/10 text-zinc-300 flex items-center justify-center transition-colors"
                      >
                        <RefreshCw
                          className={`w-4 h-4 ${refreshingId === feed.id ? 'animate-spin' : ''}`}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemovePodcast(feed.id)}
                        aria-label={`Unsubscribe ${feed.title}`}
                        className="min-h-[40px] min-w-[40px] rounded-lg bg-white/5 hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300 flex items-center justify-center transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="border-t border-white/8 divide-y divide-white/6 max-h-80 overflow-y-auto">
                      {feed.episodes.slice(0, 25).map((ep) => {
                        const track = episodeToTrack(feed, ep);
                        const isPlayingThis = currentTrackId === track.id;
                        const savedPos = resumePositions[track.id];

                        return (
                          <div
                            key={ep.id}
                            className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                          >
                            <button
                              type="button"
                              onClick={() => onPlayTrack(track)}
                              className="flex-1 min-w-0 text-left space-y-0.5"
                            >
                              <p
                                className={`text-sm font-medium truncate ${
                                  isPlayingThis ? 'text-amber-400' : 'text-zinc-100 hover:text-amber-200'
                                }`}
                              >
                                {ep.title}
                              </p>
                              <p className="text-xs text-zinc-400 font-mono tabular-nums">
                                {formatDuration(ep.durationSec)}
                                {savedPos && savedPos > 10
                                  ? ` · Resume at ${formatDuration(savedPos)}`
                                  : ''}
                              </p>
                            </button>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => onPlayTrack(track)}
                                aria-label={`Play ${ep.title}`}
                                className="min-h-[38px] min-w-[38px] rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 flex items-center justify-center transition-colors"
                              >
                                <Play className="w-4 h-4 fill-current" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onAddToQueue(track)}
                                aria-label={`Queue ${ep.title}`}
                                className="min-h-[38px] min-w-[38px] rounded-lg bg-white/5 hover:bg-white/10 text-zinc-300 flex items-center justify-center transition-colors"
                              >
                                <ListPlus className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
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

      {/* Internet Radio Stations */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <Radio className="w-4 h-4 text-amber-400" />
          <div>
            <h4 className="text-sm font-semibold text-zinc-100">
              Internet Radio Streams
            </h4>
            <p className="text-xs text-zinc-400">
              Save direct Icecast, Shoutcast, MP3, AAC, or HLS stream URLs and stream inside Apollo.
            </p>
          </div>
        </div>

        <form onSubmit={handleAddStation} className="grid grid-cols-1 sm:grid-cols-12 gap-2">
          <input
            type="text"
            value={stationName}
            onChange={(e) => setStationName(e.target.value)}
            placeholder="Station name (e.g. Jazz24)"
            className="sm:col-span-4 h-11 px-3 rounded-lg bg-[#14161A] border border-white/10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
          />
          <input
            type="url"
            value={stationUrl}
            onChange={(e) => setStationUrl(e.target.value)}
            placeholder="https://stream.example.org/live.mp3"
            className="sm:col-span-4 h-11 px-3 rounded-lg bg-[#14161A] border border-white/10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
          />
          <input
            type="text"
            value={stationGenre}
            onChange={(e) => setStationGenre(e.target.value)}
            placeholder="Genre (optional)"
            className="sm:col-span-2 h-11 px-3 rounded-lg bg-[#14161A] border border-white/10 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
          />
          <button
            type="submit"
            className="sm:col-span-2 min-h-[44px] px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold whitespace-nowrap transition-colors"
          >
            Add Station
          </button>
        </form>

        {radioError && (
          <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
            {radioError}
          </p>
        )}

        {radioStations.length === 0 ? (
          <div className="rounded-xl border border-white/8 bg-[#111317] p-4 text-xs text-zinc-400">
            No internet radio stations saved yet.
          </div>
        ) : (
          <div className="divide-y divide-white/8 border-y border-white/8">
            {radioStations.map((station) => {
              const isPlayingThis = currentTrackId === station.id;
              return (
                <div
                  key={station.id}
                  className="py-2.5 flex items-center justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => onPlayTrack(station)}
                    className="flex-1 min-w-0 flex items-center gap-3 text-left"
                  >
                    <div className="w-10 h-10 rounded-lg bg-[#181B20] border border-white/8 flex items-center justify-center shrink-0 text-amber-400">
                      <Radio className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p
                        className={`text-sm font-medium truncate ${
                          isPlayingThis ? 'text-amber-400' : 'text-zinc-100'
                        }`}
                      >
                        {station.title}
                      </p>
                      <p className="text-xs text-zinc-400 truncate">
                        LIVE STREAM · {station.genre} · {station.format}
                      </p>
                    </div>
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onPlayTrack(station)}
                      className="min-h-[40px] px-3 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Listen</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveRadioStation(station.id)}
                      aria-label={`Remove ${station.title}`}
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
    </div>
  );
}
