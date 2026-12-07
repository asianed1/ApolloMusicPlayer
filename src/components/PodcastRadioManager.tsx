import { useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  ListPlus,
  Play,
  Plus,
  Podcast,
  Radio,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
} from 'lucide-react';
import {
  episodeToTrack,
  PodcastSearchResult,
  PRESET_PODCAST_FEEDS,
  searchApplePodcasts,
} from '../services/mediaFeedService';
import { PodcastSubscription, SavedPlaylist, Track } from '../types/audio';

interface PodcastRadioManagerProps {
  podcasts: PodcastSubscription[];
  radioStations: Track[];
  currentTrackId: string | null;
  queueIds: string[];
  savedPlaylists: SavedPlaylist[];
  resumePositions: Record<string, number>;
  onSubscribePodcast: (feedUrl: string) => Promise<void>;
  onRefreshPodcast: (feed: PodcastSubscription) => Promise<void>;
  onRemovePodcast: (feedId: string) => void;
  onAddRadioStation: (name: string, streamUrl: string, genre: string) => Promise<void>;
  onRemoveRadioStation: (stationId: string) => void;
  onPlayTrack: (track: Track) => void;
  onAddToQueue: (track: Track) => void;
  onAddTrackToSavedPlaylist: (playlistNumber: number, track: Track) => void;
  onCreatePlaylistWithTrack: (track: Track) => void;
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
  queueIds,
  savedPlaylists,
  resumePositions,
  onSubscribePodcast,
  onRefreshPodcast,
  onRemovePodcast,
  onAddRadioStation,
  onRemoveRadioStation,
  onPlayTrack,
  onAddToQueue,
  onAddTrackToSavedPlaylist,
  onCreatePlaylistWithTrack,
}: PodcastRadioManagerProps) {
  const [showReprogram, setShowReprogram] = useState(false);
  const [expandedFeedId, setExpandedFeedId] = useState<string | null>(null);
  const [pickerTrackId, setPickerTrackId] = useState<string | null>(null);
  const [subscribingUrl, setSubscribingUrl] = useState<string | null>(null);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [appleQuery, setAppleQuery] = useState('');
  const [appleBusy, setAppleBusy] = useState(false);
  const [appleResults, setAppleResults] = useState<PodcastSearchResult[]>([]);
  const [rssUrl, setRssUrl] = useState('');

  const [stationName, setStationName] = useState('');
  const [stationUrl, setStationUrl] = useState('');

  const subscribedUrls = new Set(podcasts.map((p) => p.feedUrl));
  const unsubscribedPresets = PRESET_PODCAST_FEEDS.filter(
    (p) => !subscribedUrls.has(p.feedUrl)
  );

  const subscribeUrl = async (feedUrl: string) => {
    setErrorMsg(null);
    setSubscribingUrl(feedUrl);
    try {
      await onSubscribePodcast(feedUrl);
      setExpandedFeedId(`pod-${feedUrl}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load feed.');
    } finally {
      setSubscribingUrl(null);
    }
  };

  const handleSearchApple = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!appleQuery.trim()) return;
    setErrorMsg(null);
    setAppleBusy(true);
    try {
      const results = await searchApplePodcasts(appleQuery.trim());
      setAppleResults(results);
      if (results.length === 0) setErrorMsg('No podcasts found.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setAppleBusy(false);
    }
  };

  const handleAddRss = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rssUrl.trim()) return;
    await subscribeUrl(rssUrl.trim());
    setRssUrl('');
  };

  const handleAddStation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stationUrl.trim()) return;
    setErrorMsg(null);
    try {
      await onAddRadioStation(stationName.trim(), stationUrl.trim(), 'Radio');
      setStationName('');
      setStationUrl('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid stream URL.');
    }
  };

  const handleRefresh = async (feed: PodcastSubscription) => {
    setErrorMsg(null);
    setRefreshingId(feed.id);
    try {
      await onRefreshPodcast(feed);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Refresh failed.');
    } finally {
      setRefreshingId(null);
    }
  };

  return (
    <section className="rounded-2xl bg-[#13151A] border border-white/8 p-4 sm:p-5 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
          Podcasts &amp; Radio
        </h2>
        <button
          type="button"
          onClick={() => setShowReprogram((prev) => !prev)}
          className={`min-h-[34px] px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
            showReprogram
              ? 'bg-amber-500 text-zinc-950 font-semibold'
              : 'bg-white/6 hover:bg-white/12 text-zinc-300'
          }`}
        >
          <Settings2 className="w-3.5 h-3.5" />
          <span>{showReprogram ? 'Done' : 'Reprogram'}</span>
        </button>
      </div>

      {errorMsg && (
        <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
          {errorMsg}
        </p>
      )}

      {/* Reprogram Drawer: Apple Podcasts search, custom RSS URL, custom Radio stream */}
      {showReprogram && (
        <div className="rounded-xl bg-[#0E1014] border border-white/10 p-3.5 space-y-3">
          <form onSubmit={handleSearchApple} className="flex gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={appleQuery}
                onChange={(e) => setAppleQuery(e.target.value)}
                placeholder="Search Apple Podcasts..."
                className="w-full h-10 pl-8 pr-3 rounded-lg bg-[#14161A] border border-white/10 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
              />
            </div>
            <button
              type="submit"
              disabled={appleBusy}
              className="min-h-[40px] px-3 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-medium text-zinc-100 whitespace-nowrap"
            >
              {appleBusy ? '...' : 'Search'}
            </button>
          </form>

          {appleResults.length > 0 && (
            <div className="max-h-44 overflow-y-auto divide-y divide-white/6 rounded-lg border border-white/8 bg-[#13151A]">
              {appleResults.map((item) => {
                const added = subscribedUrls.has(item.feedUrl);
                return (
                  <div
                    key={item.id}
                    className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="text-zinc-100 font-medium truncate">{item.title}</p>
                      <p className="text-zinc-400 truncate">{item.author}</p>
                    </div>
                    <button
                      type="button"
                      disabled={subscribingUrl === item.feedUrl}
                      onClick={() => subscribeUrl(item.feedUrl)}
                      className={`min-h-[32px] px-2.5 rounded-md font-medium shrink-0 ${
                        added
                          ? 'bg-white/8 text-amber-300'
                          : 'bg-amber-500 text-zinc-950 font-semibold'
                      }`}
                    >
                      {subscribingUrl === item.feedUrl ? '...' : added ? 'Added' : 'Add'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <form onSubmit={handleAddRss} className="flex gap-2">
            <input
              type="url"
              value={rssUrl}
              onChange={(e) => setRssUrl(e.target.value)}
              placeholder="Podcast RSS URL (https://...)"
              className="flex-1 h-10 px-3 rounded-lg bg-[#14161A] border border-white/10 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
            />
            <button
              type="submit"
              className="min-h-[40px] px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold whitespace-nowrap"
            >
              Add RSS
            </button>
          </form>

          <form onSubmit={handleAddStation} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={stationName}
              onChange={(e) => setStationName(e.target.value)}
              placeholder="Radio name"
              className="sm:w-36 h-10 px-3 rounded-lg bg-[#14161A] border border-white/10 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
            />
            <input
              type="url"
              value={stationUrl}
              onChange={(e) => setStationUrl(e.target.value)}
              placeholder="Radio stream URL (https://...)"
              className="flex-1 h-10 px-3 rounded-lg bg-[#14161A] border border-white/10 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
            />
            <button
              type="submit"
              className="min-h-[40px] px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold whitespace-nowrap"
            >
              Add Radio
            </button>
          </form>
        </div>
      )}

      {/* Clean Podcasts & Radio List */}
      <div className="divide-y divide-white/6 border-t border-white/8">
        {/* Subscribed Podcasts */}
        {podcasts.map((feed) => {
          const isExpanded = expandedFeedId === feed.id;
          return (
            <div key={feed.id} className="py-2">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setExpandedFeedId(isExpanded ? null : feed.id)}
                  className="flex-1 min-w-0 min-h-[40px] flex items-center gap-2.5 text-left"
                >
                  {isExpanded ? (
                    <ChevronDown className="w-4 h-4 text-amber-400 shrink-0" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0" />
                  )}
                  <Podcast className="w-4 h-4 text-amber-400 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-zinc-100 truncate">
                      {feed.title}
                    </p>
                    <p className="text-xs text-zinc-400 truncate">
                      {feed.author} · {feed.episodes.length} eps
                    </p>
                  </div>
                </button>

                {showReprogram && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleRefresh(feed)}
                      aria-label={`Refresh ${feed.title}`}
                      className="min-h-[36px] min-w-[36px] rounded-lg hover:bg-white/10 text-zinc-300 flex items-center justify-center"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${refreshingId === feed.id ? 'animate-spin' : ''}`}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemovePodcast(feed.id)}
                      aria-label={`Remove ${feed.title}`}
                      className="min-h-[36px] min-w-[36px] rounded-lg hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300 flex items-center justify-center"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {isExpanded && (
                <div className="mt-1.5 ml-6 divide-y divide-white/6 border-l border-white/10 pl-3 max-h-64 overflow-y-auto">
                  {feed.episodes.slice(0, 15).map((ep) => {
                    const trk = episodeToTrack(feed, ep);
                    const isCurrent = currentTrackId === trk.id;
                    const isInQueue = queueIds.includes(trk.id);
                    const isPickerOpen = pickerTrackId === trk.id;
                    const savedPos = resumePositions[trk.id];
                    return (
                      <div key={ep.id} className="py-2 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => onPlayTrack(trk)}
                            className="flex-1 min-w-0 text-left"
                          >
                            <p
                              className={`text-xs font-medium truncate ${
                                isCurrent ? 'text-amber-400' : 'text-zinc-200 hover:text-amber-200'
                              }`}
                            >
                              {ep.title}
                            </p>
                            <p className="text-[11px] font-mono text-zinc-500 tabular-nums">
                              {formatDuration(ep.durationSec)}
                              {savedPos && savedPos > 5 ? ` · ${formatDuration(savedPos)}` : ''}
                            </p>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setPickerTrackId(isPickerOpen ? null : trk.id)
                            }
                            aria-expanded={isPickerOpen}
                            aria-label={`Select playlist for ${ep.title}`}
                            className={`min-h-[32px] min-w-[32px] rounded-md flex items-center justify-center shrink-0 transition-colors ${
                              isPickerOpen
                                ? 'bg-amber-500 text-zinc-950'
                                : isInQueue
                                  ? 'bg-amber-500/20 text-amber-300'
                                  : 'bg-white/5 hover:bg-white/10 text-zinc-300'
                            }`}
                          >
                            <ListPlus className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {isPickerOpen && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            <button
                              type="button"
                              onClick={() => {
                                onAddToQueue(trk);
                                setPickerTrackId(null);
                              }}
                              className="min-h-[30px] px-2 rounded-md bg-white/8 hover:bg-white/15 text-[11px] text-zinc-100 inline-flex items-center gap-1"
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
                                onCreatePlaylistWithTrack(trk);
                                setPickerTrackId(null);
                              }}
                              className="min-h-[30px] px-2 rounded-md bg-amber-500/15 hover:bg-amber-500/25 text-[11px] font-medium text-amber-300 inline-flex items-center gap-1"
                            >
                              <Plus className="w-3 h-3" />
                              <span>New Playlist</span>
                            </button>

                            {savedPlaylists.map((pl) => {
                              const alreadyInPl = pl.trackIds.includes(trk.id);
                              return (
                                <button
                                  key={pl.number}
                                  type="button"
                                  onClick={() => {
                                    onAddTrackToSavedPlaylist(pl.number, trk);
                                    setPickerTrackId(null);
                                  }}
                                  className="min-h-[30px] px-2 rounded-md bg-[#1C2027] hover:bg-white/15 border border-white/10 text-[11px] text-zinc-200 inline-flex items-center gap-1 max-w-[160px]"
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
            </div>
          );
        })}

        {/* Remaining Preset NPR & BBC Podcasts */}
        {unsubscribedPresets.map((preset) => (
          <div key={preset.id} className="py-2 flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={subscribingUrl === preset.feedUrl}
              onClick={() => subscribeUrl(preset.feedUrl)}
              className="flex-1 min-w-0 min-h-[40px] flex items-center gap-2.5 text-left"
            >
              <Podcast className="w-4 h-4 text-zinc-500 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-zinc-200 truncate">
                  {preset.title}
                </p>
                <p className="text-xs text-zinc-400 truncate">{preset.author}</p>
              </div>
            </button>
            <button
              type="button"
              disabled={subscribingUrl === preset.feedUrl}
              onClick={() => subscribeUrl(preset.feedUrl)}
              className="min-h-[34px] px-2.5 rounded-lg bg-white/6 hover:bg-white/12 text-xs text-zinc-200 inline-flex items-center gap-1 shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{subscribingUrl === preset.feedUrl ? '...' : 'Load'}</span>
            </button>
          </div>
        ))}

        {/* Internet Radio Stations */}
        {radioStations.map((station) => {
          const isCurrent = currentTrackId === station.id;
          return (
            <div key={station.id} className="py-2 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => onPlayTrack(station)}
                className="flex-1 min-w-0 min-h-[40px] flex items-center gap-2.5 text-left"
              >
                <Radio className="w-4 h-4 text-amber-400 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p
                    className={`text-sm font-medium truncate ${
                      isCurrent ? 'text-amber-400' : 'text-zinc-100'
                    }`}
                  >
                    {station.title}
                  </p>
                  <p className="text-xs text-zinc-400 truncate">Live Radio</p>
                </div>
              </button>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => onPlayTrack(station)}
                  aria-label={`Play ${station.title}`}
                  className="min-h-[34px] min-w-[34px] rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 flex items-center justify-center"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                </button>
                {showReprogram && (
                  <button
                    type="button"
                    onClick={() => onRemoveRadioStation(station.id)}
                    aria-label={`Remove ${station.title}`}
                    className="min-h-[34px] min-w-[34px] rounded-lg hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300 flex items-center justify-center"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
