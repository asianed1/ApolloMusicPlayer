import { Capacitor, CapacitorHttp } from '@capacitor/core';
import {
  PodcastEpisodeItem,
  PodcastSubscription,
  Track,
} from '../types/audio';

export function validateSafeMediaUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseItunesDuration(raw?: string | null): number {
  if (!raw) return 1800;
  const cleaned = raw.trim();
  if (!cleaned) return 1800;
  if (/^\d+$/.test(cleaned)) {
    return Math.max(1, parseInt(cleaned, 10));
  }
  const parts = cleaned.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n))) return 1800;
  if (parts.length === 3) {
    return Math.max(1, Math.round(parts[0] * 3600 + parts[1] * 60 + parts[2]));
  }
  if (parts.length === 2) {
    return Math.max(1, Math.round(parts[0] * 60 + parts[1]));
  }
  return 1800;
}

function extractTagTextFallback(block: string, tagNames: string[]): string {
  for (const tag of tagNames) {
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i');
    const m = block.match(re);
    if (m && m[1]) {
      const cleaned = decodeXmlEntities(m[1]);
      if (cleaned) return cleaned;
    }
  }
  return '';
}

function extractAttrFallback(block: string, tagName: string, attrName: string): string {
  const escapedTag = tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const escapedAttr = attrName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`<${escapedTag}[^>]*\\b${escapedAttr}=["']([^"']+)["'][^>]*>`, 'i');
  const m = block.match(re);
  return m?.[1]?.trim() ?? '';
}

/**
 * Safely parses podcast RSS 2.0 XML into plain-text show and episode objects.
 * Restricts all audio & artwork URLs strictly to http/https schemes.
 */
export function parsePodcastRssXml(
  xmlText: string,
  feedUrl: string
): PodcastSubscription {
  const safeFeedUrl = validateSafeMediaUrl(feedUrl);
  if (!safeFeedUrl) {
    throw new Error('Podcast RSS URL must use http:// or https://.');
  }

  let channelTitle = '';
  let channelAuthor = '';
  let channelDescription = '';
  let channelCoverUrl: string | undefined;
  const episodes: PodcastEpisodeItem[] = [];

  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(xmlText, 'text/xml');
    const parseError = doc.querySelector('parsererror');
    const channel = doc.querySelector('channel') ?? doc.querySelector('feed');
    if (parseError || !channel) {
      throw new Error('Invalid RSS or Atom podcast feed XML.');
    }

    const directChildText = (parent: Element, names: string[]): string => {
      for (const child of Array.from(parent.children)) {
        const local = child.localName || child.tagName;
        if (
          names.includes(child.tagName.toLowerCase()) ||
          names.includes(local.toLowerCase())
        ) {
          const val = (child.textContent || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
          if (val) return val;
        }
      }
      return '';
    };

    channelTitle = directChildText(channel, ['title']) || 'Podcast Feed';
    channelAuthor =
      directChildText(channel, ['author', 'itunes:author', 'managingeditor']) ||
      'Podcast Show';
    channelDescription = directChildText(channel, ['description', 'itunes:summary', 'subtitle']);

    for (const child of Array.from(channel.children)) {
      const name = child.tagName.toLowerCase();
      if (name === 'itunes:image') {
        const href = validateSafeMediaUrl(child.getAttribute('href') || '');
        if (href) {
          channelCoverUrl = href;
          break;
        }
      } else if (name === 'image') {
        const urlEl = child.querySelector('url');
        const href = validateSafeMediaUrl(urlEl?.textContent || '');
        if (href) {
          channelCoverUrl = href;
          break;
        }
      }
    }

    const items = Array.from(channel.querySelectorAll('item, entry')).slice(0, 60);
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const enclosure = item.querySelector('enclosure');
      const linkEnclosure = item.querySelector('link[rel="enclosure"]');
      const rawAudioUrl =
        enclosure?.getAttribute('url') || linkEnclosure?.getAttribute('href') || '';
      const safeAudioUrl = validateSafeMediaUrl(rawAudioUrl);
      if (!safeAudioUrl) continue;

      const title =
        directChildText(item, ['title']) || `Episode ${i + 1}`;
      const durationRaw = directChildText(item, ['duration', 'itunes:duration']);
      const pubDate = directChildText(item, ['pubdate', 'published', 'updated']);
      const description = directChildText(item, ['description', 'itunes:summary', 'summary']);

      let epCover: string | undefined;
      for (const child of Array.from(item.children)) {
        if (child.tagName.toLowerCase() === 'itunes:image') {
          const safe = validateSafeMediaUrl(child.getAttribute('href') || '');
          if (safe) epCover = safe;
        }
      }

      episodes.push({
        id: `pod-ep-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        title,
        audioUrl: safeAudioUrl,
        durationSec: parseItunesDuration(durationRaw),
        pubDate: pubDate || undefined,
        description: description ? description.slice(0, 280) : undefined,
        coverUrl: epCover ?? channelCoverUrl,
      });
    }
  } else {
    // Node/SSR-safe pure fallback parser used by unit audit tests
    const firstItemIdx = xmlText.search(/<(?:item|entry)\b/i);
    const headerBlock = firstItemIdx >= 0 ? xmlText.slice(0, firstItemIdx) : xmlText;

    channelTitle = extractTagTextFallback(headerBlock, ['title']) || 'Podcast Feed';
    channelAuthor =
      extractTagTextFallback(headerBlock, ['itunes:author', 'author']) || 'Podcast Show';
    channelDescription = extractTagTextFallback(headerBlock, [
      'description',
      'itunes:summary',
    ]);
    channelCoverUrl =
      validateSafeMediaUrl(extractAttrFallback(headerBlock, 'itunes:image', 'href')) ??
      undefined;

    const itemMatches = xmlText.match(/<(?:item|entry)\b[\s\S]*?<\/(?:item|entry)>/gi) ?? [];
    for (let i = 0; i < Math.min(itemMatches.length, 60); i++) {
      const block = itemMatches[i];
      const rawUrl =
        extractAttrFallback(block, 'enclosure', 'url') ||
        extractAttrFallback(block, 'link', 'href');
      const safeAudioUrl = validateSafeMediaUrl(rawUrl);
      if (!safeAudioUrl) continue;

      const epTitle = extractTagTextFallback(block, ['title']) || `Episode ${i + 1}`;
      const epDur = extractTagTextFallback(block, ['itunes:duration', 'duration']);
      const pubDate = extractTagTextFallback(block, ['pubDate', 'published']);
      const desc = extractTagTextFallback(block, ['description', 'itunes:summary']);
      const epCover =
        validateSafeMediaUrl(extractAttrFallback(block, 'itunes:image', 'href')) ??
        channelCoverUrl;

      episodes.push({
        id: `pod-ep-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        title: epTitle,
        audioUrl: safeAudioUrl,
        durationSec: parseItunesDuration(epDur),
        pubDate: pubDate || undefined,
        description: desc ? desc.slice(0, 280) : undefined,
        coverUrl: epCover,
      });
    }
  }

  return {
    id: `pod-${safeFeedUrl}`,
    title: channelTitle,
    author: channelAuthor,
    feedUrl: safeFeedUrl,
    coverUrl: channelCoverUrl,
    description: channelDescription ? channelDescription.slice(0, 280) : undefined,
    lastUpdated: Date.now(),
    episodes,
  };
}

export interface PresetPodcastFeed {
  id: string;
  title: string;
  author: string;
  genre: string;
  feedUrl: string;
}

export const PRESET_PODCAST_FEEDS: PresetPodcastFeed[] = [
  {
    id: 'preset-npr-up-first',
    title: 'Up First',
    author: 'NPR',
    genre: 'Daily News',
    feedUrl: 'https://feeds.npr.org/510318/podcast.xml',
  },
  {
    id: 'preset-npr-news-now',
    title: 'NPR News Now',
    author: 'NPR',
    genre: 'Hourly News',
    feedUrl: 'https://feeds.npr.org/510320/podcast.xml',
  },
  {
    id: 'preset-npr-planet-money',
    title: 'Planet Money',
    author: 'NPR',
    genre: 'Economics',
    feedUrl: 'https://feeds.npr.org/510289/podcast.xml',
  },
  {
    id: 'preset-bbc-global-news',
    title: 'Global News Podcast',
    author: 'BBC World Service',
    genre: 'World News',
    feedUrl: 'https://podcasts.files.bbci.co.uk/p029399x.rss',
  },
  {
    id: 'preset-bbc-briefing-room',
    title: 'The Briefing Room',
    author: 'BBC Radio 4',
    genre: 'Analysis',
    feedUrl: 'https://podcasts.files.bbci.co.uk/b07cblx9.rss',
  },
];

export interface PresetRadioStation {
  id: string;
  title: string;
  artist: string;
  genre: string;
  streamUrl: string;
}

export const PRESET_RADIO_STATIONS: PresetRadioStation[] = [
  {
    id: 'preset-radio-npr-news',
    title: 'NPR News',
    artist: 'NPR Live 24h Stream',
    genre: 'News & Talk',
    streamUrl: 'https://npr-ice.streamguys1.com/live.mp3',
  },
  {
    id: 'preset-radio-bbc-news',
    title: 'BBC News',
    artist: 'BBC World Service',
    genre: 'World News',
    streamUrl: 'https://stream.live.vc.bbcmedia.co.uk/bbc_world_service',
  },
];

export interface PodcastSearchResult {
  id: string;
  title: string;
  author: string;
  genre: string;
  feedUrl: string;
  coverUrl?: string;
  episodeCount?: number;
}

interface ApplePodcastApiItem {
  collectionId?: number;
  collectionName?: string;
  artistName?: string;
  primaryGenreName?: string;
  feedUrl?: string;
  artworkUrl600?: string;
  artworkUrl100?: string;
  trackCount?: number;
}

export async function searchApplePodcasts(
  query: string
): Promise<PodcastSearchResult[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const endpoint = `https://itunes.apple.com/search?media=podcast&entity=podcast&term=${encodeURIComponent(
    trimmed
  )}&limit=12`;

  let payload: { results?: ApplePodcastApiItem[] } = {};
  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.get({ url: endpoint });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Apple Podcasts directory returned HTTP ${res.status}.`);
    }
    payload =
      typeof res.data === 'string'
        ? (JSON.parse(res.data) as { results?: ApplePodcastApiItem[] })
        : ((res.data ?? {}) as { results?: ApplePodcastApiItem[] });
  } else {
    const res = await fetch(endpoint);
    if (!res.ok) {
      throw new Error(`Apple Podcasts directory returned HTTP ${res.status}.`);
    }
    payload = (await res.json()) as { results?: ApplePodcastApiItem[] };
  }

  const results: PodcastSearchResult[] = [];
  for (const item of payload.results ?? []) {
    const safeFeedUrl = validateSafeMediaUrl(item.feedUrl || '');
    if (!safeFeedUrl) continue;
    const safeCover =
      validateSafeMediaUrl(item.artworkUrl600 || item.artworkUrl100 || '') ??
      undefined;
    results.push({
      id: `apple-${item.collectionId ?? safeFeedUrl}`,
      title: (item.collectionName || 'Podcast').trim(),
      author: (item.artistName || 'Podcast Creator').trim(),
      genre: (item.primaryGenreName || 'Podcast').trim(),
      feedUrl: safeFeedUrl,
      coverUrl: safeCover,
      episodeCount: item.trackCount,
    });
  }
  return results;
}

export async function fetchPodcastRss(feedUrl: string): Promise<PodcastSubscription> {
  const safeUrl = validateSafeMediaUrl(feedUrl);
  if (!safeUrl) {
    throw new Error('Please enter a valid http:// or https:// podcast RSS feed URL.');
  }

  let xmlText = '';
  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.get({
      url: safeUrl,
      headers: { Accept: 'application/rss+xml, application/xml, text/xml' },
    });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Feed returned HTTP ${res.status}.`);
    }
    xmlText = typeof res.data === 'string' ? res.data : String(res.data ?? '');
  } else {
    const res = await fetch(safeUrl);
    if (!res.ok) {
      throw new Error(`Feed returned HTTP ${res.status}.`);
    }
    xmlText = await res.text();
  }

  const feed = parsePodcastRssXml(xmlText, safeUrl);
  if (feed.episodes.length === 0) {
    throw new Error('Feed parsed, but no playable http/https audio episodes were found.');
  }
  return feed;
}

export function episodeToTrack(
  feed: PodcastSubscription,
  ep: PodcastEpisodeItem
): Track {
  return {
    id: `podcast-${feed.id}-${ep.audioUrl}`,
    title: ep.title,
    artist: feed.author || feed.title,
    album: feed.title,
    genre: 'Podcast',
    format: ep.audioUrl.toLowerCase().includes('.m4a') || ep.audioUrl.toLowerCase().includes('.aac')
      ? 'AAC'
      : 'MP3',
    codec: 'Podcast HTTP Stream',
    sampleRate: 44100,
    bitDepth: 16,
    durationSec: ep.durationSec,
    coverUrl: ep.coverUrl ?? feed.coverUrl,
    sourceType: 'podcast-episode',
    mediaCategory: 'podcast',
    streamUrl: ep.audioUrl,
    chapters: ep.chapters,
    feedId: feed.id,
    description: ep.description,
  };
}

export function createRadioTrack(
  name: string,
  streamUrl: string,
  genre = 'Internet Radio',
  artist = 'Live Internet Radio'
): Track {
  const safeUrl = validateSafeMediaUrl(streamUrl);
  if (!safeUrl) {
    throw new Error('Please enter a valid http:// or https:// radio stream URL.');
  }
  const cleanName = name.trim() || new URL(safeUrl).hostname;
  const lower = safeUrl.toLowerCase();
  const format = lower.includes('.aac')
    ? 'AAC'
    : lower.includes('.ogg') || lower.includes('.opus')
      ? 'OGG'
      : lower.includes('.flac')
        ? 'FLAC'
        : 'MP3';

  return {
    id: `radio-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: cleanName,
    artist: artist.trim() || 'Live Internet Radio',
    album: cleanName,
    genre: genre.trim() || 'Internet Radio',
    format,
    codec: 'Live Icecast/HTTP Stream',
    sampleRate: 44100,
    bitDepth: 16,
    durationSec: 0,
    sourceType: 'radio-stream',
    mediaCategory: 'radio',
    streamUrl: safeUrl,
    isLiveStream: true,
  };
}
