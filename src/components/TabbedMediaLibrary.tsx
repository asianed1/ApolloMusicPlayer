import { useState } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ListMusic,
  ListPlus,
  Music,
  Play,
  Plus,
  Podcast,
  Radio,
  RefreshCw,
  Save,
  Search,
  Settings2,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  episodeToTrack,
  PodcastSearchResult,
  PRESET_PODCAST_FEEDS,
  PRESET_RADIO_STATIONS,
  searchApplePodcasts,
} from '../services/mediaFeedService';
import { PodcastSubscription, SavedPlaylist, Track } from '../types/audio';

export type LibraryTabId =
  | 'local_audio'
  | 'audiobooks'
  | 'podcast_rss'
  | 'live_radio'
  | 'playlists';

interface TabbedMediaLibraryProps {
  library: Track[];
  podcasts: PodcastSubscription[];
  radioStations: Track[];
  currentTrackId: string | null;
  queueIds: string[];
  activeQueueTracks: Track[];
  currentTrackIndex: number;
  savedPlaylists: SavedPlaylist[];
  activeSavedPlaylistNumber: number | null;
  resumePositions: Record<string, number>;
  onImportAudio: (category: 'music' | 'audiobook') => void;
  onPlayTrack: (track: Track) => void;
  onSelectQueueTrack: (idx: number) => void;
  onMoveQueueItem: (idx: number, dir: 'up' | 'down') => void;
  onRemoveQueueItem: (idx: number) => void;
  onToggleInPlaylist: (track: Track) => void;
  onSaveActivePlaylist: () => void;
  onPlaySavedPlaylist: (playlistNumber: number) => void;
  onDeletePlaylist: (playlistNumber: number) => void;
  onDeleteTrack: (track: Track) => void;
  onSubscribePodcast: (feedUrl: string) => Promise<void>;
  onRefreshPodcast: (feed: PodcastSubscription) => Promise<void>;
  onRemovePodcast: (feedId: string) => void;
  onAddRadioStation: (
    name: string,
    streamUrl: string,
    genre: string,
    artist?: string
  ) => Promise<void>;
  onRemoveRadioStation: (stationId: string) => void;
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

export function TabbedMediaLibrary({
  library,
  podcasts,
  radioStations,
  currentTrackId,
  queueIds,
  activeQueueTracks,
  currentTrackIndex,
  savedPlaylists,
  activeSavedPlaylistNumber,
  resumePositions,
  onImportAudio,
  onPlayTrack,
  onSelectQueueTrack,
  onMoveQueueItem,
  onRemoveQueueItem,
  onToggleInPlaylist,
  onSaveActivePlaylist,
  onPlaySavedPlaylist,
  onDeletePlaylist,
  onDeleteTrack,
  onSubscribePodcast,
  onRefreshPodcast,
  onRemovePodcast,
  onAddRadioStation,
  onRemoveRadioStation,
}: TabbedMediaLibraryProps) {
  const [activeTab, setActiveTab] = useState<LibraryTabId>('local_audio');

  // Podcast & Radio drawer controls
  const [showPodcastDrawer, setShowPodcastDrawer] = useState(false);
  const [showRadioDrawer, setShowRadioDrawer] = useState(false);
  const [expandedFeedId, setExpandedFeedId] = useState<string | null>(null);
  const [subscribingUrl, setSubscribingUrl] = useState<string | null>(null);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [feedError, setFeedError] = useState<string | null>(null);

  const [appleQuery, setAppleQuery] = useState('');
  const [appleBusy, setAppleBusy] = useState(false);
  const [appleResults, setAppleResults] = useState<PodcastSearchResult[]>([]);
  const [rssUrl, setRssUrl] = useState('');

  const [stationName, setStationName] = useState('');
  const [stationUrl, setStationUrl] = useState('');
  const [justSaved, setJustSaved] = useState(false);

  const handleSavePlaylistClick = () => {
    if (activeQueueTracks.length === 0) return;
    onSaveActivePlaylist();
    setJustSaved(true);
    window.setTimeout(() => setJustSaved(false), 1800);
  };

  const localMusic = library.filter(
    (t) =>
      (t.sourceType === 'local-file' || t.sourceType === 'builtin-synth') &&
      t.mediaCategory !== 'audiobook'
  );
  const audiobooks = library.filter(
    (t) => t.sourceType === 'local-file' && t.mediaCategory === 'audiobook'
  );

  const subscribedUrls = new Set(podcasts.map((p) => p.feedUrl));
  const unsubscribedPodcastPresets = PRESET_PODCAST_FEEDS.filter(
    (p) => !subscribedUrls.has(p.feedUrl)
  );

  const addedStationUrls = new Set(
    radioStations.map((s) => (s.streamUrl || '').trim())
  );
  const unaddedRadioPresets = PRESET_RADIO_STATIONS.filter(
    (p) => !addedStationUrls.has(p.streamUrl)
  );

  const tabs: Array<{
    id: LibraryTabId;
    label: string;
    mobileLabel: string;
    count: number;
  }> = [
    {
      id: 'local_audio',
      label: 'Local Audio',
      mobileLabel: 'Audio',
      count: localMusic.length,
    },
    {
      id: 'audiobooks',
      label: 'Audiobooks',
      mobileLabel: 'Books',
      count: audiobooks.length,
    },
    {
      id: 'podcast_rss',
      label: 'Podcast RSS',
      mobileLabel: 'Podcasts',
      count: podcasts.length,
    },
    {
      id: 'live_radio',
      label: 'Live Radio',
      mobileLabel: 'Radio',
      count: radioStations.length,
    },
    {
      id: 'playlists',
      label: 'Playlists',
      mobileLabel: 'Playlists',
      count: savedPlaylists.length,
    },
  ];

  const subscribeUrl = async (feedUrl: string) => {
    setFeedError(null);
    setSubscribingUrl(feedUrl);
    try {
      await onSubscribePodcast(feedUrl);
      setExpandedFeedId(`pod-${feedUrl}`);
    } catch (err) {
      setFeedError(err instanceof Error ? err.message : 'Unable to load feed.');
    } finally {
      setSubscribingUrl(null);
    }
  };

  const handleSearchApple = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!appleQuery.trim()) return;
    setFeedError(null);
    setAppleBusy(true);
    try {
      const results = await searchApplePodcasts(appleQuery.trim());
      setAppleResults(results);
      if (results.length === 0) setFeedError('No podcasts found.');
    } catch (err) {
      setFeedError(err instanceof Error ? err.message : 'Search failed.');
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

  const handleRefreshFeed = async (feed: PodcastSubscription) => {
    setFeedError(null);
    setRefreshingId(feed.id);
    try {
      await onRefreshPodcast(feed);
    } catch (err) {
      setFeedError(err instanceof Error ? err.message : 'Refresh failed.');
    } finally {
      setRefreshingId(null);
    }
  };

  const handleAddStation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stationUrl.trim()) return;
    setFeedError(null);
    try {
      await onAddRadioStation(stationName.trim(), stationUrl.trim(), 'Live Radio');
      setStationName('');
      setStationUrl('');
    } catch (err) {
      setFeedError(err instanceof Error ? err.message : 'Invalid stream URL.');
    }
  };

  return (
    <section className="rounded-2xl bg-[#13151A] border border-white/8 overflow-hidden flex flex-col">
      {/* Single-row 5-tab bar: always visible on mobile and desktop */}
      <div
        role="tablist"
        aria-label="Audio library categories"
        className="grid grid-cols-5 border-b border-white/8 bg-[#101216]"
      >
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => {
                setActiveTab(tab.id);
                setFeedError(null);
              }}
              className={`min-h-[46px] px-1.5 sm:px-2.5 text-[11px] sm:text-xs font-medium inline-flex items-center justify-center gap-1 border-b-2 transition-colors whitespace-nowrap ${
                isActive
                  ? 'border-amber-500 text-amber-400 font-semibold bg-white/[0.03]'
                  : 'border-transparent text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <span className="sm:hidden truncate">{tab.mobileLabel}</span>
              <span className="hidden sm:inline truncate">{tab.label}</span>
              <span
                className={`font-mono text-[10px] sm:text-[11px] tabular-nums shrink-0 ${
                  isActive ? 'text-amber-400/85' : 'text-zinc-500'
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Persistent Playlist Creation / Save Bar (always visible on media tabs) */}
      {activeTab !== 'playlists' && (
        <div className="px-4 py-2.5 bg-[#0E1014] border-b border-white/8 flex items-center justify-between gap-2">
          <div className="min-w-0 flex items-center gap-2 text-xs">
            <span className="text-zinc-400 truncate">
              {activeQueueTracks.length > 0 ? (
                <>
                  Playlist queue:{' '}
                  <span className="font-mono tabular-nums text-zinc-100 font-semibold">
                    {activeQueueTracks.length}
                  </span>
                </>
              ) : (
                'Tap + on tracks to build a playlist'
              )}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={activeQueueTracks.length === 0}
              onClick={handleSavePlaylistClick}
              className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                activeQueueTracks.length > 0
                  ? 'bg-amber-500 hover:bg-amber-400 text-zinc-950'
                  : 'bg-white/6 text-zinc-500 cursor-not-allowed'
              }`}
            >
              <Save className="w-3.5 h-3.5" />
              <span>{justSaved ? 'Saved!' : 'Save Playlist'}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('playlists')}
              className="min-h-[34px] px-2.5 rounded-lg bg-white/6 hover:bg-white/12 text-xs font-medium text-zinc-200 whitespace-nowrap"
            >
              View ({savedPlaylists.length})
            </button>
          </div>
        </div>
      )}

      {/* Tab Body */}
      <div className="p-4 sm:p-5 space-y-3 max-h-[480px] lg:max-h-[560px] overflow-y-auto">
        {feedError && (
          <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
            {feedError}
          </p>
        )}

        {/* TAB 1: Local Audio */}
        {activeTab === 'local_audio' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold tracking-wide text-zinc-400">
                Local Music Files
              </h2>
              <button
                type="button"
                onClick={() => onImportAudio('music')}
                className="min-h-[34px] px-3 rounded-lg bg-white/8 hover:bg-white/14 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Add Music</span>
              </button>
            </div>

            {localMusic.length === 0 ? (
              <div className="py-10 text-center space-y-2 border-t border-white/8">
                <Music className="w-6 h-6 text-zinc-600 mx-auto" />
                <p className="text-xs text-zinc-400">
                  No local music files imported yet.
                </p>
                <p className="text-[11px] text-zinc-500">
                  Supports FLAC, WAV, ALAC, AIFF, MP3, AAC, and OGG.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-white/6 border-t border-white/8">
                {localMusic.map((track) => {
                  const isPlayingThis = currentTrackId === track.id;
                  const isSelected = queueIds.includes(track.id);
                  return (
                    <div
                      key={track.id}
                      className="py-2 flex items-center justify-between gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => onPlayTrack(track)}
                        className="flex-1 min-w-0 min-h-[44px] flex items-center justify-between gap-3 text-left"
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
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleInPlaylist(track);
                          }}
                          aria-pressed={isSelected}
                          aria-label={
                            isSelected
                              ? `Remove ${track.title} from playlist`
                              : `Add ${track.title} to playlist`
                          }
                          className={`min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center transition-colors ${
                            isSelected
                              ? 'bg-amber-500 text-zinc-950 hover:bg-amber-400'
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
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: Audiobooks */}
        {activeTab === 'audiobooks' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold tracking-wide text-zinc-400">
                Audiobooks &amp; Chapters
              </h2>
              <button
                type="button"
                onClick={() => onImportAudio('audiobook')}
                className="min-h-[34px] px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Import Audiobook</span>
              </button>
            </div>

            {audiobooks.length === 0 ? (
              <div className="py-10 text-center space-y-2 border-t border-white/8">
                <BookOpen className="w-6 h-6 text-zinc-600 mx-auto" />
                <p className="text-xs text-zinc-400">
                  No audiobooks added yet.
                </p>
                <p className="text-[11px] text-zinc-500">
                  Import .m4b files or tap Import Audiobook for .mp3 / .m4a books with auto-resume.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-white/6 border-t border-white/8">
                {audiobooks.map((book) => {
                  const isPlayingThis = currentTrackId === book.id;
                  const isSelected = queueIds.includes(book.id);
                  const savedPos = resumePositions[book.id];
                  const chapterCount = book.chapters?.length ?? 0;

                  return (
                    <div
                      key={book.id}
                      className="py-2 flex items-center justify-between gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => onPlayTrack(book)}
                        className="flex-1 min-w-0 min-h-[44px] flex items-center justify-between gap-3 text-left"
                      >
                        <div className="min-w-0">
                          <p
                            className={`text-sm font-medium truncate ${
                              isPlayingThis
                                ? 'text-amber-400'
                                : 'text-zinc-100 hover:text-amber-200'
                            }`}
                          >
                            {book.title}
                          </p>
                          <p className="text-xs text-zinc-400 truncate">
                            {book.artist}
                            {chapterCount > 0 ? ` · ${chapterCount} ch` : ''}
                            {savedPos && savedPos > 5
                              ? ` · Resume ${formatDuration(savedPos)}`
                              : ''}
                          </p>
                        </div>
                        <span className="font-mono text-[11px] tabular-nums text-zinc-400 shrink-0">
                          {book.format} · {formatDuration(book.durationSec)}
                        </span>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleInPlaylist(book);
                          }}
                          aria-pressed={isSelected}
                          aria-label={
                            isSelected
                              ? `Remove ${book.title} from playlist`
                              : `Add ${book.title} to playlist`
                          }
                          className={`min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center transition-colors ${
                            isSelected
                              ? 'bg-amber-500 text-zinc-950 hover:bg-amber-400'
                              : 'bg-white/5 hover:bg-white/10 text-zinc-300'
                          }`}
                        >
                          <ListPlus className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteTrack(book)}
                          aria-label={`Delete ${book.title}`}
                          className="min-h-[36px] min-w-[36px] rounded-lg hover:bg-rose-500/20 text-zinc-500 hover:text-rose-300 flex items-center justify-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: Podcast RSS */}
        {activeTab === 'podcast_rss' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold tracking-wide text-zinc-400">
                Podcast RSS Feeds
              </h2>
              <button
                type="button"
                onClick={() => setShowPodcastDrawer((prev) => !prev)}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  showPodcastDrawer
                    ? 'bg-amber-500 text-zinc-950 font-semibold'
                    : 'bg-white/8 hover:bg-white/14 text-zinc-200'
                }`}
              >
                <Settings2 className="w-3.5 h-3.5" />
                <span>{showPodcastDrawer ? 'Done' : 'Search / Add RSS'}</span>
              </button>
            </div>

            {showPodcastDrawer && (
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
                            <p className="text-zinc-100 font-medium truncate">
                              {item.title}
                            </p>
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
                            {subscribingUrl === item.feedUrl
                              ? '...'
                              : added
                                ? 'Added'
                                : 'Add'}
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
              </div>
            )}

            <div className="divide-y divide-white/6 border-t border-white/8">
              {podcasts.map((feed) => {
                const isExpanded = expandedFeedId === feed.id;
                return (
                  <div key={feed.id} className="py-2">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedFeedId(isExpanded ? null : feed.id)
                        }
                        className="flex-1 min-w-0 min-h-[44px] flex items-center gap-2.5 text-left"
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

                      {showPodcastDrawer && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleRefreshFeed(feed)}
                            aria-label={`Refresh ${feed.title}`}
                            className="min-h-[36px] min-w-[36px] rounded-lg hover:bg-white/10 text-zinc-300 flex items-center justify-center"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${
                                refreshingId === feed.id ? 'animate-spin' : ''
                              }`}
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
                      <div className="mt-1.5 ml-6 divide-y divide-white/6 pl-3 max-h-64 overflow-y-auto">
                        {feed.episodes.slice(0, 15).map((ep) => {
                          const trk = episodeToTrack(feed, ep);
                          const isCurrent = currentTrackId === trk.id;
                          const isSelected = queueIds.includes(trk.id);
                          const savedPos = resumePositions[trk.id];
                          return (
                            <div
                              key={ep.id}
                              className="py-2 flex items-center justify-between gap-2"
                            >
                              <button
                                type="button"
                                onClick={() => onPlayTrack(trk)}
                                className="flex-1 min-w-0 text-left"
                              >
                                <p
                                  className={`text-xs font-medium truncate ${
                                    isCurrent
                                      ? 'text-amber-400'
                                      : 'text-zinc-200 hover:text-amber-200'
                                  }`}
                                >
                                  {ep.title}
                                </p>
                                <p className="text-[11px] font-mono text-zinc-500 tabular-nums">
                                  {formatDuration(ep.durationSec)}
                                  {savedPos && savedPos > 5
                                    ? ` · ${formatDuration(savedPos)}`
                                    : ''}
                                </p>
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onToggleInPlaylist(trk);
                                }}
                                aria-pressed={isSelected}
                                aria-label={
                                  isSelected
                                    ? `Remove ${ep.title} from playlist`
                                    : `Add ${ep.title} to playlist`
                                }
                                className={`min-h-[34px] min-w-[34px] rounded-md flex items-center justify-center shrink-0 transition-colors ${
                                  isSelected
                                    ? 'bg-amber-500 text-zinc-950 hover:bg-amber-400'
                                    : 'bg-white/5 hover:bg-white/10 text-zinc-300'
                                }`}
                              >
                                <ListPlus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}

              {unsubscribedPodcastPresets.map((preset) => (
                <div
                  key={preset.id}
                  className="py-2 flex items-center justify-between gap-2"
                >
                  <button
                    type="button"
                    disabled={subscribingUrl === preset.feedUrl}
                    onClick={() => subscribeUrl(preset.feedUrl)}
                    className="flex-1 min-w-0 min-h-[44px] flex items-center gap-2.5 text-left"
                  >
                    <Podcast className="w-4 h-4 text-zinc-500 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-zinc-200 truncate">
                        {preset.title}
                      </p>
                      <p className="text-xs text-zinc-400 truncate">
                        {preset.author} · {preset.genre}
                      </p>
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
            </div>
          </div>
        )}

        {/* TAB 4: Live Radio */}
        {activeTab === 'live_radio' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold tracking-wide text-zinc-400">
                Live Internet Radio Streams
              </h2>
              <button
                type="button"
                onClick={() => setShowRadioDrawer((prev) => !prev)}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  showRadioDrawer
                    ? 'bg-amber-500 text-zinc-950 font-semibold'
                    : 'bg-white/8 hover:bg-white/14 text-zinc-200'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{showRadioDrawer ? 'Done' : 'Add Station'}</span>
              </button>
            </div>

            {showRadioDrawer && (
              <form
                onSubmit={handleAddStation}
                className="rounded-xl bg-[#0E1014] border border-white/10 p-3.5 flex flex-col sm:flex-row gap-2"
              >
                <input
                  type="text"
                  value={stationName}
                  onChange={(e) => setStationName(e.target.value)}
                  placeholder="Station name"
                  className="sm:w-36 h-10 px-3 rounded-lg bg-[#14161A] border border-white/10 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
                />
                <input
                  type="url"
                  value={stationUrl}
                  onChange={(e) => setStationUrl(e.target.value)}
                  placeholder="Stream URL (https://...)"
                  className="flex-1 h-10 px-3 rounded-lg bg-[#14161A] border border-white/10 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
                />
                <button
                  type="submit"
                  className="min-h-[40px] px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold whitespace-nowrap"
                >
                  Add Radio
                </button>
              </form>
            )}

            <div className="divide-y divide-white/6 border-t border-white/8">
              {radioStations.map((station) => {
                const isCurrent = currentTrackId === station.id;
                const isSelected = queueIds.includes(station.id);
                return (
                  <div
                    key={station.id}
                    className="py-2 flex items-center justify-between gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => onPlayTrack(station)}
                      className="flex-1 min-w-0 min-h-[44px] flex items-center gap-2.5 text-left"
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
                        <p className="text-xs text-zinc-400 truncate">
                          {station.artist} · {station.genre}
                        </p>
                      </div>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleInPlaylist(station);
                        }}
                        aria-pressed={isSelected}
                        aria-label={
                          isSelected
                            ? `Remove ${station.title} from playlist`
                            : `Add ${station.title} to playlist`
                        }
                        className={`min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center transition-colors ${
                          isSelected
                            ? 'bg-amber-500 text-zinc-950 hover:bg-amber-400'
                            : 'bg-white/5 hover:bg-white/10 text-zinc-300'
                        }`}
                      >
                        <ListPlus className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onPlayTrack(station)}
                        aria-label={`Play ${station.title}`}
                        className="min-h-[36px] min-w-[36px] rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 flex items-center justify-center"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                      </button>
                      {showRadioDrawer && (
                        <button
                          type="button"
                          onClick={() => onRemoveRadioStation(station.id)}
                          aria-label={`Remove ${station.title}`}
                          className="min-h-[36px] min-w-[36px] rounded-lg hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300 flex items-center justify-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

              {unaddedRadioPresets.map((preset) => (
                <div
                  key={preset.id}
                  className="py-2 flex items-center justify-between gap-2"
                >
                  <button
                    type="button"
                    onClick={() =>
                      void onAddRadioStation(
                        preset.title,
                        preset.streamUrl,
                        preset.genre,
                        preset.artist
                      )
                    }
                    className="flex-1 min-w-0 min-h-[44px] flex items-center gap-2.5 text-left"
                  >
                    <Radio className="w-4 h-4 text-zinc-500 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-zinc-200 truncate">
                        {preset.title}
                      </p>
                      <p className="text-xs text-zinc-400 truncate">
                        {preset.artist} · {preset.genre}
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void onAddRadioStation(
                        preset.title,
                        preset.streamUrl,
                        preset.genre,
                        preset.artist
                      )
                    }
                    className="min-h-[34px] px-2.5 rounded-lg bg-white/6 hover:bg-white/12 text-xs text-zinc-200 inline-flex items-center gap-1 shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Load</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 5: Playlists */}
        {activeTab === 'playlists' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold tracking-wide text-zinc-400">
                Saved Playlists &amp; Active Queue
              </h2>
              {activeQueueTracks.length > 0 && (
                <button
                  type="button"
                  onClick={onSaveActivePlaylist}
                  className="min-h-[34px] px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Playlist</span>
                </button>
              )}
            </div>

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
                        className="flex-1 min-w-0 min-h-[40px] text-left flex items-center gap-2"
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
                          className="min-h-[36px] min-w-[36px] rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 flex items-center justify-center"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeletePlaylist(pl.number)}
                          aria-label={`Delete playlist ${pl.number}`}
                          className="min-h-[36px] min-w-[36px] rounded-lg hover:bg-rose-500/20 text-zinc-500 hover:text-rose-300 flex items-center justify-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {activeQueueTracks.length > 0 && (
              <div className="divide-y divide-white/6 border-t border-white/8">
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
                        className="flex-1 min-w-0 min-h-[38px] text-left flex items-center gap-2"
                      >
                        <span className="font-mono text-xs tabular-nums text-zinc-500 w-5 shrink-0">
                          {idx + 1}.
                        </span>
                        <span
                          className={`text-xs truncate ${
                            isCurrent
                              ? 'text-amber-300 font-semibold'
                              : 'text-zinc-300'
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
                          className="min-h-[34px] min-w-[30px] rounded hover:bg-white/10 disabled:opacity-25 flex items-center justify-center text-zinc-400"
                        >
                          <ChevronUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === activeQueueTracks.length - 1}
                          onClick={() => onMoveQueueItem(idx, 'down')}
                          aria-label={`Move ${trk.title} down`}
                          className="min-h-[34px] min-w-[30px] rounded hover:bg-white/10 disabled:opacity-25 flex items-center justify-center text-zinc-400"
                        >
                          <ChevronDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onRemoveQueueItem(idx)}
                          aria-label={`Remove ${trk.title}`}
                          className="min-h-[34px] min-w-[30px] rounded hover:bg-rose-500/20 flex items-center justify-center text-zinc-500 hover:text-rose-300"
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
              <div className="py-10 text-center space-y-2 border-t border-white/8">
                <ListMusic className="w-6 h-6 text-zinc-600 mx-auto" />
                <p className="text-xs text-zinc-400">No saved playlists yet.</p>
                <p className="text-[11px] text-zinc-500">
                  Tap the + list icon on any song, book, podcast, or station to build a playlist.
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
