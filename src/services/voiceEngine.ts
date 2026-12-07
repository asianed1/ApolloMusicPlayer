import {
  PendingConfirmation,
  SavedPlaylist,
  SleepTimerOption,
  Track,
} from '../types/audio';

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
  tree: 3,
  third: 3,
  four: 4,
  for: 4,
  fore: 4,
  fourth: 4,
  five: 5,
  fife: 5,
  fifth: 5,
  six: 6,
  sicks: 6,
  sixth: 6,
  seven: 7,
  seventh: 7,
  eight: 8,
  ate: 8,
  eighth: 8,
  nine: 9,
  nein: 9,
  ninth: 9,
  ten: 10,
  tin: 10,
  tenth: 10,
  eleven: 11,
  leaven: 11,
  eleventh: 11,
  twelve: 12,
  twelfth: 12,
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
  // Fuzzy match spoken number words 1..12 for speech impediments (e.g. "fibe" -> 5, "telve" -> 12)
  let bestNum: number | null = null;
  let bestSim = 0;
  for (const [word, num] of Object.entries(WORD_TO_NUM)) {
    if (num > 12) continue;
    const sim = fuzzyWordScore(cleaned, word);
    if (sim > bestSim && sim >= 0.72) {
      bestSim = sim;
      bestNum = num;
    }
  }
  return bestNum;
}

function normalizeQuery(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalizes stuttered prefixes ("n-n-new", "p p play"), filler sounds ("um", "uh"),
 * immediate word repetitions ("save save playlist"), and common STT splits ("play list").
 */
export function cleanStutteredTranscript(raw: string): string {
  let text = raw
    .toLowerCase()
    // Collapse hyphenated partial-word stutters: "n-n-new" -> "new", "p-p-play" -> "play"
    .replace(/\b[a-z]+(?:-[a-z]+)+\b/gi, (token) => {
      const parts = token.split('-').filter(Boolean);
      const tail = parts[parts.length - 1];
      if (tail.length >= 2 && parts.slice(0, -1).every((p) => tail.startsWith(p))) {
        return tail;
      }
      return parts.join(' ');
    })
    // Strip remaining punctuation, then normalize spaces
    .replace(/[^\w\s]/g, ' ')
    // Remove common speech hesitation fillers
    .replace(/\b(?:um+|uh+|er+|ah+|hmm+|eh+|uhh+|umm+)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Merge spaced single-letter stutters before matching word: "p play" -> "play"
  text = text.replace(/\b([a-z])\s+\1([a-z]{2,})\b/gi, '$1$2');

  // Merge common split words & stuttered Erase misrecognitions
  text = text
    .replace(/\bplay\s+list\b/gi, 'playlist')
    .replace(/\ba\s+race(?=\s+playlist)\b/gi, 'erase')
    .replace(/\bmike\b/gi, 'mic');

  // Collapse immediate repeated words: "save save playlist" -> "save playlist"
  const words = text.split(' ').filter(Boolean);
  const deduped: string[] = [];
  for (const w of words) {
    if (deduped.length === 0 || deduped[deduped.length - 1] !== w) {
      deduped.push(w);
    }
  }

  return deduped.join(' ');
}

/**
 * Computes Levenshtein edit distance between two strings.
 */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

/**
 * Generates an English phonetic key suitable for mispronounced words and speech impediments.
 */
export function phoneticKey(raw: string): string {
  let w = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!w) return '';
  if (/^\d+$/.test(w)) return w;

  w = w
    .replace(/^kn/, 'n')
    .replace(/^wr/, 'r')
    .replace(/^ps/, 's')
    .replace(/^wh/, 'w')
    .replace(/ph/g, 'f')
    .replace(/gh/g, 'g')
    .replace(/ck/g, 'k')
    .replace(/qu/g, 'kw')
    .replace(/x/g, 'ks')
    .replace(/c([eiy])/g, 's$1')
    .replace(/c/g, 'k')
    .replace(/q/g, 'k')
    .replace(/th/g, 't')
    .replace(/sh/g, 's')
    .replace(/ch/g, 's')
    .replace(/zh/g, 's')
    .replace(/z/g, 's')
    .replace(/v/g, 'f')
    .replace(/j/g, 'g')
    .replace(/d/g, 't')
    .replace(/b/g, 'p');

  // Collapse repeated letters
  w = w.replace(/(.)\1+/g, '$1');

  // Keep leading vowel if word starts with vowel, strip interior unstressed vowels
  const first = w[0];
  const rest = w.slice(1).replace(/[aeiouyw]/g, '');
  return (first + rest).replace(/(.)\1+/g, '$1');
}

export function fuzzyWordScore(spoken: string, target: string): number {
  const a = spoken.toLowerCase().replace(/[^a-z0-9]/g, '');
  const b = target.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!a || !b) return 0;
  if (a === b) return 1.0;

  const maxLen = Math.max(a.length, b.length);
  const editSim = 1 - levenshtein(a, b) / maxLen;

  const pa = phoneticKey(a);
  const pb = phoneticKey(b);
  let phonSim = 0;
  if (pa && pb) {
    if (pa === pb) {
      phonSim = 0.92;
    } else {
      const pMax = Math.max(pa.length, pb.length);
      phonSim = (1 - levenshtein(pa, pb) / pMax) * 0.88;
    }
  }

  let prefixBonus = 0;
  if (a.length >= 3 && (b.startsWith(a) || a.startsWith(b))) {
    prefixBonus = 0.82;
  }

  return Math.max(editSim, phonSim, prefixBonus);
}

function fuzzyPhraseSimilarity(spokenPhrase: string, targetPhrase: string): number {
  const a = normalizeQuery(spokenPhrase);
  const b = normalizeQuery(targetPhrase);
  if (!a || !b) return 0;
  if (a === b) return 1.0;

  const charSim = 1 - levenshtein(a, b) / Math.max(a.length, b.length);
  const pa = a.split(' ').map(phoneticKey).join('');
  const pb = b.split(' ').map(phoneticKey).join('');
  const phonSim = pa && pb ? 1 - levenshtein(pa, pb) / Math.max(pa.length, pb.length) : 0;

  const aTokens = a.split(' ').filter(Boolean);
  const bTokens = b.split(' ').filter(Boolean);
  let tokenTotal = 0;
  for (const bt of bTokens) {
    let bestTok = 0;
    for (const at of aTokens) {
      bestTok = Math.max(bestTok, fuzzyWordScore(at, bt));
    }
    tokenTotal += bestTok;
  }
  const tokenAvg = bTokens.length > 0 ? tokenTotal / bTokens.length : 0;

  return Math.max(charSim, phonSim * 0.94, tokenAvg * 0.95);
}

/**
 * Matches a spoken query against tracks in the user's local library,
 * using exact, prefix, substring, edit-distance, and phonetic similarity so
 * mispronounced song/artist names resolve to the nearest-sounding actual title.
 */
export function matchTrackByQuery(
  query: string,
  library: Track[],
  alreadyPickedIds: Set<string> = new Set()
): Track | null {
  if (library.length === 0) return null;

  const cleaned = cleanStutteredTranscript(query);
  const q = normalizeQuery(cleaned)
    .replace(/^(?:the|a|an|song|track|music|audiobook|book|podcast|episode|radio|station|by|play)\s+/i, '')
    .trim();
  if (!q) return null;

  const qTokens = q.split(' ').filter((t) => t.length > 0);
  let bestTrack: Track | null = null;
  let bestScore = 0;

  for (const track of library) {
    const title = normalizeQuery(track.title);
    const artist = normalizeQuery(track.artist);
    const genre = normalizeQuery(track.genre);
    const fileStem = normalizeQuery((track.fileName || '').replace(/\.[^/.]+$/, ''));
    const searchable = [title, artist, fileStem].filter(Boolean);
    const allTargetTokens = Array.from(
      new Set(
        `${title} ${artist} ${fileStem} ${genre}`
          .split(' ')
          .filter((t) => t.length > 0)
      )
    );

    let score = 0;

    // 1. Exact & substring bonuses
    if (title === q || fileStem === q) score += 140;
    else if (title.startsWith(q) || fileStem.startsWith(q)) score += 105;
    else if (title.includes(q) || fileStem.includes(q)) score += 85;

    if (artist === q) score += 95;
    else if (artist.includes(q)) score += 65;

    if (genre === q) score += 70;
    else if (genre.includes(q)) score += 45;

    // 2. Full-phrase fuzzy & phonetic similarity (crucial for mispronounced titles)
    let bestPhraseSim = 0;
    for (const candidate of searchable) {
      bestPhraseSim = Math.max(bestPhraseSim, fuzzyPhraseSimilarity(q, candidate));
    }
    if (bestPhraseSim >= 0.42) {
      score += bestPhraseSim * 95;
    }

    // 3. Token-level fuzzy + phonetic similarity
    let matchedTokens = 0;
    for (const tok of qTokens) {
      let bestTokScore = 0;
      for (const targetTok of allTargetTokens) {
        bestTokScore = Math.max(bestTokScore, fuzzyWordScore(tok, targetTok));
      }
      if (bestTokScore >= 0.58) {
        score += bestTokScore * 26;
        matchedTokens++;
      }
    }

    if (matchedTokens === qTokens.length && qTokens.length > 0) {
      score += 24;
    }

    if (alreadyPickedIds.has(track.id)) {
      score -= 30;
    }

    // Accept nearest-sounding match cleanly when meaningful similarity exists
    if (score > bestScore && score >= 26) {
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
  | {
      type: 'new_playlist';
      tracks: Track[];
      queries: string[];
      unmatched: string[];
    }
  | { type: 'new_playlist_empty' }
  | { type: 'save_playlist' }
  | { type: 'play_playlist_number'; number: number }
  | { type: 'play_starting_song_playlist'; songQuery: string }
  | { type: 'erase_playlist'; number: number | null }
  | { type: 'transport_play'; query?: string }
  | { type: 'transport_pause' }
  | { type: 'transport_next' }
  | { type: 'transport_prev' }
  | { type: 'skip_seconds'; deltaSec: number }
  | { type: 'set_speed'; speed: number }
  | { type: 'set_sleep_timer'; option: SleepTimerOption }
  | { type: 'add_bookmark' }
  | { type: 'mic_off' }
  | { type: 'unknown'; raw: string };

function parseSpokenSpeed(raw: string): number | null {
  const s = raw
    .toLowerCase()
    .replace(/\bx\b/g, '')
    .replace(/times/g, '')
    .trim();
  if (!s) return null;
  if (s === 'normal' || s === 'default' || s === 'reset') return 1.0;

  // Handle "1 point 5" / "one point five" / "1 5" (from decimal dot stripped by normalizeQuery)
  const pointParts = s.split(/\s+point\s+/);
  if (pointParts.length === 2) {
    const whole = pointParts[0] ? parseSpokenNumber(pointParts[0]) ?? 0 : 0;
    const fracRaw = pointParts[1].trim().split(' ').map((w) => parseSpokenNumber(w) ?? w).join('');
    const num = Number(`${whole}.${fracRaw}`);
    if (Number.isFinite(num) && num >= 0.5 && num <= 3) {
      return Math.max(0.75, Math.min(2.5, Math.round(num * 100) / 100));
    }
  }

  const tokens = s.split(/\s+/).filter(Boolean);
  if (tokens.length === 2 && /^\d+$/.test(tokens[0]) && /^\d{1,2}$/.test(tokens[1])) {
    const num = Number(`${tokens[0]}.${tokens[1]}`);
    if (Number.isFinite(num) && num >= 0.5 && num <= 3) {
      return Math.max(0.75, Math.min(2.5, Math.round(num * 100) / 100));
    }
  }

  const single = parseSpokenNumber(s);
  if (single !== null && single >= 1 && single <= 2.5) {
    return single;
  }
  return null;
}

function isThenConnectorWord(word: string): boolean {
  const w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return false;
  if (
    w === 'the' ||
    w === 'they' ||
    w === 'them' ||
    w === 'this' ||
    w === 'that' ||
    w === 'ten' ||
    w === 'tin'
  ) {
    return false;
  }
  if (
    w === 'then' ||
    w === 'than' ||
    w === 'den' ||
    w === 'zen' ||
    w === 'theen' ||
    w === 'thin'
  ) {
    return true;
  }
  // High phonetic match for mispronounced "then" (e.g., "ven", "dhen")
  return fuzzyWordScore(w, 'then') >= 0.8 && w.length >= 3 && w.length <= 5;
}

function splitSequenceSegments(body: string): string[] {
  const words = body
    .replace(/[,.;]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  const segments: string[] = [];
  let current: string[] = [];

  for (let i = 0; i < words.length; i++) {
    const w = words[i].toLowerCase();
    const next = words[i + 1]?.toLowerCase() ?? '';

    if (w === 'and' && isThenConnectorWord(next)) {
      if (current.length > 0) {
        segments.push(current.join(' ').trim());
        current = [];
      }
      i++; // skip "then"
      continue;
    }

    if (isThenConnectorWord(w) && current.length > 0 && i < words.length - 1) {
      segments.push(current.join(' ').trim());
      current = [];
      continue;
    }

    current.push(words[i]);
  }

  if (current.length > 0) {
    segments.push(current.join(' ').trim());
  }

  return segments.filter(Boolean);
}

function fuzzyCommandSimilarity(spokenPhrase: string, targetPhrase: string): number {
  const a = normalizeQuery(spokenPhrase);
  const b = normalizeQuery(targetPhrase);
  if (!a || !b) return 0;
  if (a === b) return 1.0;

  const aTokens = a.split(' ').filter(Boolean);
  const bTokens = b.split(' ').filter(Boolean);
  if (Math.abs(aTokens.length - bTokens.length) > 1) {
    const compactA = a.replace(/\s+/g, '');
    const compactB = b.replace(/\s+/g, '');
    return 1 - levenshtein(compactA, compactB) / Math.max(compactA.length, compactB.length);
  }

  const charSim = 1 - levenshtein(a, b) / Math.max(a.length, b.length);
  const pa = aTokens.map(phoneticKey).join('');
  const pb = bTokens.map(phoneticKey).join('');
  const phonSim = pa && pb ? 1 - levenshtein(pa, pb) / Math.max(pa.length, pb.length) : 0;

  let forward = 0;
  for (const bt of bTokens) {
    let best = 0;
    for (const at of aTokens) best = Math.max(best, fuzzyWordScore(at, bt));
    forward += best;
  }
  let backward = 0;
  for (const at of aTokens) {
    let best = 0;
    for (const bt of bTokens) best = Math.max(best, fuzzyWordScore(at, bt));
    backward += best;
  }
  const symAvg =
    (forward / Math.max(1, bTokens.length) + backward / Math.max(1, aTokens.length)) / 2;

  return Math.max(charSim, phonSim * 0.94, symAvg * 0.96);
}

function isFuzzyCommand(
  phrase: string,
  targets: string[],
  threshold = 0.72
): boolean {
  return targets.some((t) => fuzzyCommandSimilarity(phrase, t) >= threshold);
}

function isPlaylistVerb(word: string, verbs: string[], minScore = 0.72): boolean {
  return verbs.some((v) => fuzzyWordScore(word, v) >= minScore);
}

function isPlaylistNoun(word: string): boolean {
  return word === 'playlist' || fuzzyWordScore(word, 'playlist') >= 0.7;
}

function extractNewPlaylistBody(stripped: string): string | null {
  const exact = stripped.match(/^(?:new|create|make)\s+playlist(?:\s+(.*))?$/i);
  if (exact) return (exact[1] ?? '').trim();

  const words = stripped.split(' ').filter(Boolean);
  if (
    words.length >= 2 &&
    isPlaylistVerb(words[0], ['new', 'create', 'make', 'knew'], 0.72) &&
    isPlaylistNoun(words[1])
  ) {
    return words.slice(2).join(' ').trim();
  }
  return null;
}

export function parseVoiceCommand(
  rawTranscript: string,
  library: Track[],
  pendingConfirmation: PendingConfirmation | null
): ParsedVoiceAction {
  const preCleaned = cleanStutteredTranscript(rawTranscript);
  const norm = normalizeQuery(preCleaned);

  if (!norm) {
    return { type: 'unknown', raw: rawTranscript };
  }

  const stripped = norm.replace(/^(hey apollo|apollo|please)\s+/i, '').trim();

  // 1. Handle active confirmation gate ("Are you sure?" -> YES / NO)
  if (pendingConfirmation) {
    if (
      /^(yes|yeah|yep|yup|sure|confirm|ok|okay|do it|erase it|delete it|affirmative)\b/.test(
        stripped
      ) ||
      isFuzzyCommand(stripped, ['yes', 'yeah', 'confirm', 'okay'], 0.78)
    ) {
      return { type: 'confirm_yes' };
    }
    if (
      /^(no|nope|nah|cancel|rescind|abort|stop|dont|do not|nevermind|never mind)\b/.test(
        stripped
      ) ||
      isFuzzyCommand(stripped, ['no', 'nope', 'cancel', 'rescind'], 0.78)
    ) {
      return { type: 'confirm_no' };
    }
    return { type: 'confirm_unclear' };
  }

  // 2. MIC OFF (exact + phonetic tolerance like "turn mike off", "mic of")
  if (
    /^(mic off|turn off mic|turn mic off|microphone off|done|resume playback|resume)$/.test(
      stripped
    ) ||
    isFuzzyCommand(stripped, ['mic off', 'turn mic off', 'turn off mic', 'microphone off'], 0.78)
  ) {
    return { type: 'mic_off' };
  }

  const words = stripped.split(' ').filter(Boolean);

  // 3. SAVE PLAYLIST (tolerant to "safe playlist", "shave playlist", "save play list")
  if (
    /^(save playlist|save this playlist|save the playlist|save current playlist)$/.test(
      stripped
    ) ||
    (words.length >= 2 &&
      words.length <= 3 &&
      isPlaylistVerb(words[0], ['save', 'safe'], 0.72) &&
      (words.length === 2
        ? isPlaylistNoun(words[1])
        : /^(?:this|the|current)$/.test(words[1]) && isPlaylistNoun(words[2])))
  ) {
    return { type: 'save_playlist' };
  }

  // 4. ERASE PLAYLIST [number] or ERASE PLAYLIST (tolerant to "a race playlist", "erase play list")
  if (
    words.length >= 2 &&
    isPlaylistVerb(words[0], ['erase', 'delete', 'remove'], 0.7) &&
    isPlaylistNoun(words[1])
  ) {
    const tail = words.slice(2).join(' ').replace(/^(?:number|no)\s+/i, '').trim();
    if (!tail || /^(?:this|the|current)$/.test(tail)) {
      return { type: 'erase_playlist', number: null };
    }
    const num = parseSpokenNumber(tail);
    if (num !== null) {
      return { type: 'erase_playlist', number: num };
    }
  }
  if (/^(?:erase|delete|remove)\s+(?:this\s+|the\s+|current\s+)?playlist$/i.test(stripped)) {
    return { type: 'erase_playlist', number: null };
  }

  // 5. NEW PLAYLIST ... THEN ... (unlimited songs)
  const newPlaylistBody = extractNewPlaylistBody(stripped);
  if (newPlaylistBody !== null) {
    if (!newPlaylistBody) {
      return { type: 'new_playlist_empty' };
    }
    const rawSegments = splitSequenceSegments(newPlaylistBody);

    const pickedIds = new Set<string>();
    const tracks: Track[] = [];
    const unmatched: string[] = [];

    for (const seg of rawSegments) {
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
      queries: rawSegments,
      unmatched,
    };
  }

  // Also support direct sequence with THEN (or mispronounced "den") even if user omitted "NEW PLAYLIST"
  const rawBodyForSeq = stripped.replace(/^(?:play)\s+/i, '').trim();
  const seqSegments = splitSequenceSegments(rawBodyForSeq);
  if (seqSegments.length >= 2) {
    const pickedIds = new Set<string>();
    const tracks: Track[] = [];
    const unmatched: string[] = [];

    for (const seg of seqSegments) {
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
      queries: seqSegments,
      unmatched,
    };
  }

  // 7. PLAY [number] or PLAY PLAYLIST [number]
  const playNumMatch = stripped.match(
    /^play\s+(?:(?:playlist|number|no)\s+)*([a-z0-9]+)$/i
  );
  if (playNumMatch) {
    const num = parseSpokenNumber(playNumMatch[1]);
    if (num !== null && num > 0 && num <= 99) {
      return { type: 'play_playlist_number', number: num };
    }
  }

  // 8. PLAY [starting song] PLAYLIST
  const playStartingMatch = stripped.match(/^play\s+(?:the\s+)?(.+?)\s+playlist$/i);
  if (playStartingMatch) {
    return {
      type: 'play_starting_song_playlist',
      songQuery: playStartingMatch[1].trim(),
    };
  }

  // 8b. Spoken Audiobook / Podcast Controls: BOOKMARK, SLEEP TIMER, SPEED, SKIP / REWIND
  if (
    /^(?:add\s+|save\s+)?(?:a\s+)?bookmark$|^(?:mark\s+(?:spot|position))$/.test(stripped) ||
    isFuzzyCommand(stripped, ['bookmark', 'add bookmark', 'save bookmark'], 0.76)
  ) {
    return { type: 'add_bookmark' };
  }

  if (
    /^(?:sleep(?:\s+timer)?\s+(?:off|cancel|stop)|cancel\s+sleep(?:\s+timer)?)$/.test(stripped)
  ) {
    return { type: 'set_sleep_timer', option: 'off' };
  }
  if (/^sleep(?:\s+timer)?\s+(?:at\s+)?end\s+of\s+(?:track|chapter|book|episode)$/.test(stripped)) {
    return { type: 'set_sleep_timer', option: 'end_of_track' };
  }
  const sleepMatch = stripped.match(
    /^(?:set\s+)?sleep(?:\s+timer)?\s+(?:to\s+|for\s+)?([a-z0-9\s]+?)(?:\s+minutes?)?$/
  );
  if (sleepMatch) {
    const mins = parseSpokenNumber(sleepMatch[1]);
    if (mins !== null && mins > 0) {
      const option: SleepTimerOption = mins <= 20 ? '15m' : mins <= 45 ? '30m' : '60m';
      return { type: 'set_sleep_timer', option };
    }
  }

  if (/^(?:normal\s+speed|reset\s+speed|regular\s+speed)$/.test(stripped)) {
    return { type: 'set_speed', speed: 1.0 };
  }
  const speedMatch = stripped.match(
    /^(?:set\s+)?(?:playback\s+)?speed\s+(?:to\s+)?(.+)$/
  );
  if (speedMatch) {
    const spd = parseSpokenSpeed(speedMatch[1]);
    if (spd !== null) {
      return { type: 'set_speed', speed: spd };
    }
  }

  const forwardMatch = stripped.match(
    /^(?:skip\s+forward|skip\s+ahead|jump\s+forward|jump\s+ahead|fast\s+forward|forward|skip)\s+([a-z0-9]+)(?:\s+seconds?)?$/
  );
  if (forwardMatch) {
    const sec = parseSpokenNumber(forwardMatch[1]);
    if (sec !== null && sec > 0 && sec <= 600) {
      return { type: 'skip_seconds', deltaSec: sec };
    }
  }
  if (
    /^fast\s+forward$|^skip\s+ahead$|^skip\s+forward$/.test(stripped) ||
    isFuzzyCommand(stripped, ['fast forward', 'skip ahead', 'skip forward'], 0.78)
  ) {
    return { type: 'skip_seconds', deltaSec: 30 };
  }

  const rewindMatch = stripped.match(
    /^(?:rewind|skip\s+back|jump\s+back|go\s+back|back)\s+([a-z0-9]+)(?:\s+seconds?)?$/
  );
  if (rewindMatch) {
    const sec = parseSpokenNumber(rewindMatch[1]);
    if (sec !== null && sec > 0 && sec <= 600) {
      return { type: 'skip_seconds', deltaSec: -sec };
    }
  }
  if (
    /^rewind$|^skip\s+back$|^jump\s+back$/.test(stripped) ||
    isFuzzyCommand(stripped, ['rewind', 'skip back', 'jump back'], 0.78)
  ) {
    return { type: 'skip_seconds', deltaSec: -15 };
  }

  // 9. Standard transport commands (with fuzzy tolerance)
  if (
    /^(next|skip|forward|next track|next song)$/.test(stripped) ||
    isFuzzyCommand(stripped, ['next', 'skip', 'forward', 'next track'], 0.78)
  ) {
    return { type: 'transport_next' };
  }
  if (
    /^(previous|prev|reverse|back|previous track|previous song)$/.test(stripped) ||
    isFuzzyCommand(stripped, ['previous', 'reverse', 'back', 'previous track'], 0.78)
  ) {
    return { type: 'transport_prev' };
  }
  if (
    /^(pause|stop|hold)$/.test(stripped) ||
    isFuzzyCommand(stripped, ['pause', 'stop', 'hold'], 0.8)
  ) {
    return { type: 'transport_pause' };
  }
  if (
    /^(play|start)$/.test(stripped) ||
    isFuzzyCommand(stripped, ['play', 'start'], 0.82)
  ) {
    return { type: 'transport_play' };
  }

  const playSongMatch = stripped.match(/^play\s+(.+)$/i);
  if (playSongMatch) {
    return { type: 'transport_play', query: playSongMatch[1].trim() };
  }

  // If speaker said just a mispronounced song/artist title directly while Mic is active, try nearest local match
  if (library.length > 0) {
    const directTrack = matchTrackByQuery(stripped, library);
    if (directTrack) {
      return { type: 'transport_play', query: stripped };
    }
  }

  return { type: 'unknown', raw: rawTranscript };
}

/**
 * Evaluates multiple SpeechRecognition hypotheses (e.g. maxAlternatives = 5) and selects
 * the highest-confidence actionable command or closest library match.
 */
export function parseVoiceAlternatives(
  alternatives: string[],
  library: Track[],
  pendingConfirmation: PendingConfirmation | null
): { action: ParsedVoiceAction; matchedTranscript: string } {
  const validAlts = alternatives.map((a) => a.trim()).filter(Boolean);
  if (validAlts.length === 0) {
    return { action: { type: 'unknown', raw: '' }, matchedTranscript: '' };
  }

  let bestAction: ParsedVoiceAction | null = null;
  let bestTranscript = validAlts[0];
  let bestPriority = -1;

  for (const alt of validAlts) {
    const parsed = parseVoiceCommand(alt, library, pendingConfirmation);
    let priority = 0;

    if (parsed.type === 'unknown' || parsed.type === 'confirm_unclear') {
      priority = 0;
    } else if (parsed.type === 'new_playlist') {
      priority = parsed.tracks.length > 0 ? 10 + parsed.tracks.length : 3;
    } else if (parsed.type === 'transport_play' && parsed.query) {
      const matched = matchTrackByQuery(parsed.query, library);
      priority = matched ? 9 : 2;
    } else {
      priority = 8;
    }

    if (priority > bestPriority) {
      bestPriority = priority;
      bestAction = parsed;
      bestTranscript = alt;
    }
  }

  return {
    action: bestAction ?? { type: 'unknown', raw: validAlts[0] },
    matchedTranscript: bestTranscript,
  };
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
