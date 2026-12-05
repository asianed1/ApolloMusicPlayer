import { PendingConfirmation, SavedPlaylist, Track } from '../types/audio';

export const MAX_PLAYLIST_SONGS = 10;

const WORD_TO_NUM: Record<string, number> = {
  zero: 0,
  one: 1,
  won: 1,
  first: 1,
  two: 2,
  to: 2,
  too: 2,
  second: 2,
  three: 3,
  third: 3,
  four: 4,
  for: 4,
  fourth: 4,
  five: 5,
  fifth: 5,
  six: 6,
  sixth: 6,
  seven: 7,
  seventh: 7,
  eight: 8,
  ate: 8,
  eighth: 8,
  nine: 9,
  ninth: 9,
  ten: 10,
  tenth: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
};

function parseSpokenNumber(raw: string): number | null {
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!cleaned) return null;
  if (/^\d+$/.test(cleaned)) {
    return parseInt(cleaned, 10);
  }
  if (cleaned in WORD_TO_NUM) {
    return WORD_TO_NUM[cleaned];
  }
  return null;
}

function normalizeQuery(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchTrackByQuery(
  query: string,
  library: Track[],
  alreadyPickedIds: Set<string> = new Set()
): Track | null {
  const q = normalizeQuery(query).replace(/^(?:the|a|an|song|track|music|by)\s+/i, '').trim();
  if (!q) return null;

  const qTokens = q.split(' ').filter((t) => t.length > 0);
  let bestTrack: Track | null = null;
  let bestScore = 0;

  for (const track of library) {
    const title = normalizeQuery(track.title);
    const artist = normalizeQuery(track.artist);
    const genre = normalizeQuery(track.genre);
    const format = normalizeQuery(track.format);
    const combined = `${title} ${artist} ${genre} ${format}`;

    let score = 0;

    if (title === q) score += 120;
    else if (title.startsWith(q)) score += 90;
    else if (title.includes(q)) score += 75;

    if (artist === q) score += 95;
    else if (artist.includes(q)) score += 65;

    if (genre === q) score += 80;
    else if (genre.includes(q)) score += 55;

    let matchedTokens = 0;
    for (const tok of qTokens) {
      if (title.includes(tok)) {
        score += 22;
        matchedTokens++;
      } else if (artist.includes(tok)) {
        score += 18;
        matchedTokens++;
      } else if (genre.includes(tok)) {
        score += 14;
        matchedTokens++;
      } else if (combined.includes(tok)) {
        score += 8;
        matchedTokens++;
      }
    }

    if (matchedTokens === qTokens.length && qTokens.length > 0) {
      score += 25;
    }

    if (alreadyPickedIds.has(track.id)) {
      score -= 30;
    }

    if (track.sourceType === 'spotify-preset' && !q.includes('spotify')) {
      score -= 10;
    }

    if (score > bestScore && score >= 15) {
      bestScore = score;
      bestTrack = track;
    }
  }

  return bestTrack;
}

export type ParsedVoiceAction =
  | { type: 'confirm_yes' }
  | { type: 'confirm_no' }
  | { type: 'confirm_unclear' }
  | { type: 'new_playlist'; tracks: Track[]; queries: string[]; truncated: boolean; unmatched: string[] }
  | { type: 'new_playlist_empty' }
  | { type: 'save_playlist' }
  | { type: 'play_playlist_number'; number: number }
  | { type: 'play_starting_song_playlist'; songQuery: string }
  | { type: 'erase_playlist'; number: number | null }
  | { type: 'transport_play'; query?: string }
  | { type: 'transport_pause' }
  | { type: 'transport_next' }
  | { type: 'transport_prev' }
  | { type: 'mic_off' }
  | { type: 'unknown'; raw: string };

function splitSequenceSegments(body: string): string[] {
  return body
    .split(/\b(?:and\s+)?then\b/i)
    .map((s) => s.replace(/^[,.\s]+|[,.\s]+$/g, '').trim())
    .filter(Boolean);
}

export function parseVoiceCommand(
  rawTranscript: string,
  library: Track[],
  pendingConfirmation: PendingConfirmation | null
): ParsedVoiceAction {
  const cleaned = rawTranscript.trim();
  const norm = normalizeQuery(cleaned);

  if (!norm) {
    return { type: 'unknown', raw: rawTranscript };
  }

  const stripped = norm.replace(/^(hey apollo|apollo|please)\s+/i, '').trim();

  // 1. Handle active confirmation gate ("Are you sure?" -> YES / NO)
  if (pendingConfirmation) {
    if (
      /^(yes|yeah|yep|yup|sure|confirm|ok|okay|do it|erase it|delete it|affirmative)\b/.test(
        stripped
      )
    ) {
      return { type: 'confirm_yes' };
    }
    if (
      /^(no|nope|nah|cancel|rescind|abort|stop|dont|do not|nevermind|never mind)\b/.test(
        stripped
      )
    ) {
      return { type: 'confirm_no' };
    }
    return { type: 'confirm_unclear' };
  }

  // 2. MIC OFF
  if (/^(mic off|turn off mic|turn mic off|microphone off|done|resume playback|resume)$/.test(stripped)) {
    return { type: 'mic_off' };
  }

  // 3. SAVE PLAYLIST
  if (/^(save playlist|save this playlist|save the playlist|save current playlist)$/.test(stripped)) {
    return { type: 'save_playlist' };
  }

  // 4. ERASE PLAYLIST [number] or ERASE PLAYLIST
  const eraseNumMatch = stripped.match(
    /^(?:erase|delete|remove)\s+playlist\s+(?:number\s+|no\s+)?([a-z0-9]+)$/i
  );
  if (eraseNumMatch) {
    const num = parseSpokenNumber(eraseNumMatch[1]);
    if (num !== null) {
      return { type: 'erase_playlist', number: num };
    }
  }
  if (/^(?:erase|delete|remove)\s+(?:this\s+|the\s+|current\s+)?playlist$/i.test(stripped)) {
    return { type: 'erase_playlist', number: null };
  }

  // 5. NEW PLAYLIST ... THEN ... (up to 10 songs)
  if (/^new\s+playlist$/i.test(stripped)) {
    return { type: 'new_playlist_empty' };
  }

  const newPlaylistMatch = cleaned.match(/^(?:hey apollo|apollo|please)?\s*new\s+playlist\s+(.+)$/i);
  if (newPlaylistMatch) {
    const rawSegments = splitSequenceSegments(newPlaylistMatch[1].trim());
    const truncated = rawSegments.length > MAX_PLAYLIST_SONGS;
    const cappedSegments = rawSegments.slice(0, MAX_PLAYLIST_SONGS);

    const pickedIds = new Set<string>();
    const tracks: Track[] = [];
    const unmatched: string[] = [];

    for (const seg of cappedSegments) {
      const match = matchTrackByQuery(seg, library, pickedIds);
      if (match) {
        tracks.push(match);
        pickedIds.add(match.id);
      } else {
        unmatched.push(seg);
      }
    }

    return {
      type: 'new_playlist',
      tracks,
      queries: cappedSegments,
      truncated,
      unmatched,
    };
  }

  // Also support direct sequence with THEN even if user omitted "NEW PLAYLIST"
  if (/\bthen\b/i.test(cleaned)) {
    const body = cleaned.replace(/^(?:hey apollo|apollo|please|play)\s+/i, '');
    const rawSegments = splitSequenceSegments(body);

    if (rawSegments.length >= 2) {
      const truncated = rawSegments.length > MAX_PLAYLIST_SONGS;
      const cappedSegments = rawSegments.slice(0, MAX_PLAYLIST_SONGS);
      const pickedIds = new Set<string>();
      const tracks: Track[] = [];
      const unmatched: string[] = [];

      for (const seg of cappedSegments) {
        const match = matchTrackByQuery(seg, library, pickedIds);
        if (match) {
          tracks.push(match);
          pickedIds.add(match.id);
        } else {
          unmatched.push(seg);
        }
      }
      return {
        type: 'new_playlist',
        tracks,
        queries: cappedSegments,
        truncated,
        unmatched,
      };
    }
  }

  // 6. PLAY [number] or PLAY PLAYLIST [number]
  const playNumMatch = stripped.match(
    /^play\s+(?:(?:playlist|number|no)\s+)*([a-z0-9]+)$/i
  );
  if (playNumMatch) {
    const num = parseSpokenNumber(playNumMatch[1]);
    if (num !== null && num > 0 && num <= 99) {
      return { type: 'play_playlist_number', number: num };
    }
  }

  // 7. PLAY [starting song] PLAYLIST
  const playStartingMatch = stripped.match(/^play\s+(?:the\s+)?(.+?)\s+playlist$/i);
  if (playStartingMatch) {
    return {
      type: 'play_starting_song_playlist',
      songQuery: playStartingMatch[1].trim(),
    };
  }

  // 8. Standard transport commands
  if (/^(next|skip|forward|next track|next song)$/.test(stripped)) {
    return { type: 'transport_next' };
  }
  if (/^(previous|prev|reverse|back|previous track|previous song)$/.test(stripped)) {
    return { type: 'transport_prev' };
  }
  if (/^(pause|stop|hold)$/.test(stripped)) {
    return { type: 'transport_pause' };
  }
  if (/^(play|start)$/.test(stripped)) {
    return { type: 'transport_play' };
  }

  const playSongMatch = stripped.match(/^play\s+(.+)$/i);
  if (playSongMatch) {
    return { type: 'transport_play', query: playSongMatch[1].trim() };
  }

  return { type: 'unknown', raw: rawTranscript };
}

export function findPlaylistStartingAtSong(
  songQuery: string,
  savedPlaylists: SavedPlaylist[],
  currentQueue: Track[],
  library: Track[]
): {
  source: 'saved' | 'current' | 'library';
  playlistNumber?: number;
  tracks: Track[];
  startIndex: number;
  matchedTrack: Track;
} | null {
  const matchedTrack = matchTrackByQuery(songQuery, library);
  if (!matchedTrack) return null;

  for (const pl of savedPlaylists) {
    const plTracks = pl.trackIds
      .map((id) => library.find((t) => t.id === id))
      .filter((t): t is Track => Boolean(t));
    const idx = plTracks.findIndex((t) => t.id === matchedTrack.id);
    if (idx !== -1) {
      return {
        source: 'saved',
        playlistNumber: pl.number,
        tracks: plTracks,
        startIndex: idx,
        matchedTrack,
      };
    }
  }

  const currentIdx = currentQueue.findIndex((t) => t.id === matchedTrack.id);
  if (currentIdx !== -1) {
    return {
      source: 'current',
      tracks: currentQueue,
      startIndex: currentIdx,
      matchedTrack,
    };
  }

  return {
    source: 'library',
    tracks: [matchedTrack],
    startIndex: 0,
    matchedTrack,
  };
}

class ResidentTtsEngine {
  private enabled = true;
  private rate = 1.05;
  private selectedVoiceUri: string | null = null;

  public setEnabled(enabled: boolean) {
    this.enabled = enabled;
    if (!enabled && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  public setRate(rate: number) {
    this.rate = rate;
  }

  public setVoiceUri(uri: string | null) {
    this.selectedVoiceUri = uri;
  }

  public getLocalVoices(): SpeechSynthesisVoice[] {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
    const voices = window.speechSynthesis.getVoices();
    return [...voices].sort((a, b) => {
      if (a.localService === b.localService) return a.name.localeCompare(b.name);
      return a.localService ? -1 : 1;
    });
  }

  public speak(text: string, onStart?: () => void, onEnd?: () => void): void {
    if (!this.enabled || typeof window === 'undefined' || !('speechSynthesis' in window)) {
      onEnd?.();
      return;
    }

    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = this.rate;
      utterance.pitch = 1.0;

      const voices = this.getLocalVoices();
      if (this.selectedVoiceUri) {
        const chosen = voices.find((v) => v.voiceURI === this.selectedVoiceUri);
        if (chosen) utterance.voice = chosen;
      } else {
        const residentEn = voices.find((v) => v.localService && v.lang.startsWith('en'));
        const fallbackEn = voices.find((v) => v.lang.startsWith('en'));
        if (residentEn || fallbackEn) {
          utterance.voice = (residentEn || fallbackEn)!;
        }
      }

      let ended = false;
      const finish = () => {
        if (!ended) {
          ended = true;
          onEnd?.();
        }
      };

      utterance.onstart = () => onStart?.();
      utterance.onend = finish;
      utterance.onerror = finish;

      window.speechSynthesis.speak(utterance);
      window.setTimeout(finish, Math.max(2000, text.length * 85));
    } catch {
      onEnd?.();
    }
  }
}

export const residentTts = new ResidentTtsEngine();
