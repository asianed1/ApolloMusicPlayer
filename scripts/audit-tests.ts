import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BUILTIN_TRACKS,
  DEFAULT_OUTPUT_ROUTES,
} from '../src/data/library';
import {
  parseId3Chapters,
  parseMp4MoovChapters,
} from '../src/services/chapterParser';
import {
  detectFormatFromExtension,
  parseAudioHeaderMetadata,
} from '../src/services/codecEngine';
import {
  reorderRoutePriority,
  resolveActiveOutputRoute,
} from '../src/services/hardwareService';
import {
  parsePodcastRssXml,
  PRESET_PODCAST_FEEDS,
  validateSafeMediaUrl,
} from '../src/services/mediaFeedService';
import {
  cleanStutteredTranscript,
  findPlaylistStartingAtSong,
  matchTrackByQuery,
  parseVoiceAlternatives,
  parseVoiceCommand,
} from '../src/services/voiceEngine';
import {
  PendingConfirmation,
  SavedPlaylist,
  Track,
} from '../src/types/audio';

const TEST_LOCAL_TRACKS: Track[] = [
  {
    id: 'test-mozart',
    title: 'Piano Sonata No. 16 in C Major, K. 545',
    artist: 'Mozart',
    album: 'Salzburg Archive',
    genre: 'Classical',
    format: 'FLAC',
    codec: 'FLAC Lossless',
    sampleRate: 96000,
    bitDepth: 24,
    bitrateKbps: 2840,
    durationSec: 184,
    sourceType: 'local-file',
    mediaCategory: 'music',
  },
  {
    id: 'test-hotel-california',
    title: 'Hotel California',
    artist: 'Eagles',
    album: 'Canyon Masters',
    genre: 'Classic Rock',
    format: 'ALAC',
    codec: 'Apple Lossless (ALAC)',
    sampleRate: 96000,
    bitDepth: 24,
    bitrateKbps: 2910,
    durationSec: 212,
    sourceType: 'local-file',
    mediaCategory: 'music',
  },
  {
    id: 'test-taylor',
    title: 'Cruel Summer',
    artist: 'Taylor Swift',
    album: 'Lover',
    genre: 'Pop',
    format: 'WAV',
    codec: 'Uncompressed PCM (WAV)',
    sampleRate: 48000,
    bitDepth: 24,
    bitrateKbps: 2304,
    durationSec: 178,
    sourceType: 'local-file',
    mediaCategory: 'music',
  },
  {
    id: 'test-jazz',
    title: 'Blue in Green',
    artist: 'Miles Davis',
    album: 'Midnight Sessions',
    genre: 'Jazz',
    format: 'FLAC',
    codec: 'FLAC Hi-Res',
    sampleRate: 192000,
    bitDepth: 24,
    bitrateKbps: 5120,
    durationSec: 205,
    sourceType: 'local-file',
    mediaCategory: 'music',
  },
  {
    id: 'test-audiobook',
    title: 'The Odyssey',
    artist: 'Homer',
    album: 'Audiobook Shelf',
    genre: 'Audiobook',
    format: 'M4B',
    codec: 'M4B Chaptered Audiobook (AAC/MP4)',
    sampleRate: 44100,
    bitDepth: 16,
    durationSec: 36000,
    sourceType: 'local-file',
    mediaCategory: 'audiobook',
  },
  {
    id: 'test-radio',
    title: 'Jazz24 Live',
    artist: 'Live Internet Radio',
    album: 'Jazz24 Live',
    genre: 'Jazz',
    format: 'MP3',
    codec: 'Live Icecast/HTTP Stream',
    sampleRate: 44100,
    bitDepth: 16,
    durationSec: 0,
    sourceType: 'radio-stream',
    mediaCategory: 'radio',
    streamUrl: 'https://live.example.org/jazz24.mp3',
    isLiveStream: true,
  },
];

const fullLibrary = [...TEST_LOCAL_TRACKS];

function writeAscii(view: DataView, offset: number, text: string) {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}

function testVoiceCommands() {
  // 1. NEW PLAYLIST ... THEN ...
  const p1 = parseVoiceCommand(
    'NEW PLAYLIST Mozart, THEN Hotel California THEN Taylor Swift',
    fullLibrary,
    null
  );
  assert.equal(p1.type, 'new_playlist');
  assert.equal(p1.tracks.length, 3);
  assert.equal(p1.tracks[0].artist, 'Mozart');
  assert.equal(p1.tracks[1].title, 'Hotel California');
  assert.equal(p1.tracks[2].artist, 'Taylor Swift');

  // 2. "and then" phrasing + genre matching
  const p2 = parseVoiceCommand(
    'New playlist Classical and then Jazz and then Classic Rock',
    fullLibrary,
    null
  );
  assert.equal(p2.type, 'new_playlist');
  assert.equal(p2.tracks.length, 3);
  assert.equal(p2.tracks[0].genre, 'Classical');
  assert.equal(p2.tracks[1].genre, 'Jazz');
  assert.equal(p2.tracks[2].genre, 'Classic Rock');

  // 3. Unlimited songs
  const twelve = Array.from({ length: 12 }, (_, i) =>
    i % 2 === 0 ? 'Mozart' : 'Taylor Swift'
  ).join(' THEN ');
  const pUnlimited = parseVoiceCommand(`NEW PLAYLIST ${twelve}`, fullLibrary, null);
  assert.equal(pUnlimited.type, 'new_playlist');
  assert.equal(pUnlimited.queries.length, 12);
  assert.equal(pUnlimited.tracks.length, 12);

  // 4. Empty NEW PLAYLIST
  const pEmpty = parseVoiceCommand('NEW PLAYLIST', fullLibrary, null);
  assert.equal(pEmpty.type, 'new_playlist_empty');

  // 5. SAVE PLAYLIST
  const pSave = parseVoiceCommand('SAVE PLAYLIST', fullLibrary, null);
  assert.equal(pSave.type, 'save_playlist');

  // 6. PLAY [number] / spoken numbers
  assert.deepEqual(parseVoiceCommand('PLAY 1', fullLibrary, null), {
    type: 'play_playlist_number',
    number: 1,
  });
  assert.deepEqual(parseVoiceCommand('PLAY ONE', fullLibrary, null), {
    type: 'play_playlist_number',
    number: 1,
  });
  assert.deepEqual(parseVoiceCommand('PLAY PLAYLIST NUMBER 3', fullLibrary, null), {
    type: 'play_playlist_number',
    number: 3,
  });

  // 7. PLAY [starting song] PLAYLIST
  const pStart = parseVoiceCommand(
    'PLAY the Hotel California PLAYLIST',
    fullLibrary,
    null
  );
  assert.deepEqual(pStart, {
    type: 'play_starting_song_playlist',
    songQuery: 'hotel california',
  });

  const saved: SavedPlaylist[] = [
    {
      number: 1,
      name: 'Road Trip',
      trackIds: [
        TEST_LOCAL_TRACKS[0].id,
        TEST_LOCAL_TRACKS[1].id,
        TEST_LOCAL_TRACKS[2].id,
      ],
      createdAt: 1,
    },
  ];
  const resolvedStart = findPlaylistStartingAtSong(
    'hotel california',
    saved,
    [],
    fullLibrary
  );
  assert.ok(resolvedStart);
  assert.equal(resolvedStart.source, 'saved');
  assert.equal(resolvedStart.playlistNumber, 1);
  assert.equal(resolvedStart.startIndex, 1);
  assert.equal(resolvedStart.matchedTrack.title, 'Hotel California');

  // 8. ERASE PLAYLIST & YES / NO confirmation gate
  assert.deepEqual(parseVoiceCommand('ERASE PLAYLIST', fullLibrary, null), {
    type: 'erase_playlist',
    number: null,
  });
  assert.deepEqual(parseVoiceCommand('ERASE PLAYLIST 2', fullLibrary, null), {
    type: 'erase_playlist',
    number: 2,
  });
  assert.deepEqual(
    parseVoiceCommand('ERASE PLAYLIST NUMBER TWO', fullLibrary, null),
    {
      type: 'erase_playlist',
      number: 2,
    }
  );

  const pending: PendingConfirmation = {
    type: 'erase_playlist',
    playlistNumber: 1,
    label: 'Playlist 1',
  };
  assert.deepEqual(parseVoiceCommand('YES please', fullLibrary, pending), {
    type: 'confirm_yes',
  });
  assert.deepEqual(parseVoiceCommand('NO cancel', fullLibrary, pending), {
    type: 'confirm_no',
  });
  assert.deepEqual(parseVoiceCommand('maybe later', fullLibrary, pending), {
    type: 'confirm_unclear',
  });

  // 9. Transport & MIC OFF
  assert.equal(parseVoiceCommand('NEXT', fullLibrary, null).type, 'transport_next');
  assert.equal(parseVoiceCommand('REVERSE', fullLibrary, null).type, 'transport_prev');
  assert.equal(parseVoiceCommand('PAUSE', fullLibrary, null).type, 'transport_pause');
  assert.equal(parseVoiceCommand('TURN MIC OFF', fullLibrary, null).type, 'mic_off');

  // 10. Spoken audiobook, podcast, and radio commands
  assert.deepEqual(parseVoiceCommand('SKIP FORWARD 30', fullLibrary, null), {
    type: 'skip_seconds',
    deltaSec: 30,
  });
  assert.deepEqual(parseVoiceCommand('REWIND 15', fullLibrary, null), {
    type: 'skip_seconds',
    deltaSec: -15,
  });
  assert.deepEqual(parseVoiceCommand('SPEED 1.5', fullLibrary, null), {
    type: 'set_speed',
    speed: 1.5,
  });
  assert.deepEqual(parseVoiceCommand('NORMAL SPEED', fullLibrary, null), {
    type: 'set_speed',
    speed: 1.0,
  });
  assert.deepEqual(parseVoiceCommand('SLEEP TIMER 30', fullLibrary, null), {
    type: 'set_sleep_timer',
    option: '30m',
  });
  assert.deepEqual(parseVoiceCommand('SLEEP OFF', fullLibrary, null), {
    type: 'set_sleep_timer',
    option: 'off',
  });
  assert.deepEqual(parseVoiceCommand('BOOKMARK', fullLibrary, null), {
    type: 'add_bookmark',
  });

  const bookPlay = parseVoiceCommand('PLAY audiobook The Odyssey', fullLibrary, null);
  assert.equal(bookPlay.type, 'transport_play');
  if (bookPlay.type === 'transport_play' && bookPlay.query) {
    assert.equal(matchTrackByQuery(bookPlay.query, fullLibrary)?.id, 'test-audiobook');
  }

  const radioMatch = matchTrackByQuery('radio Jazz24', fullLibrary);
  assert.equal(radioMatch?.id, 'test-radio');

  // 11. Stutter & speech-impediment normalization + fuzzy library matching
  assert.equal(
    cleanStutteredTranscript('uh n-n-new p-p-play list'),
    'new playlist'
  );
  assert.equal(
    cleanStutteredTranscript('um save save play list'),
    'save playlist'
  );

  const stutterPlaylist = parseVoiceCommand(
    'uh n-n-new play list Cruel Summa den Hotell Calfornia zen Blue n Grin',
    fullLibrary,
    null
  );
  assert.equal(stutterPlaylist.type, 'new_playlist');
  assert.equal(stutterPlaylist.tracks.length, 3);
  assert.equal(stutterPlaylist.tracks[0].title, 'Cruel Summer');
  assert.equal(stutterPlaylist.tracks[1].title, 'Hotel California');
  assert.equal(stutterPlaylist.tracks[2].title, 'Blue in Green');

  assert.equal(
    parseVoiceCommand('noo play list Blue in Green', fullLibrary, null).type,
    'new_playlist'
  );
  assert.equal(
    parseVoiceCommand('safe play list', fullLibrary, null).type,
    'save_playlist'
  );
  assert.deepEqual(
    parseVoiceCommand('a race play list 1', fullLibrary, null),
    { type: 'erase_playlist', number: 1 }
  );

  const fuzzyDirect = matchTrackByQuery('Crewel Suma', fullLibrary);
  assert.ok(fuzzyDirect);
  assert.equal(fuzzyDirect.title, 'Cruel Summer');

  const altPick = parseVoiceAlternatives(
    ['zzz unrecognized noise', 'NEW PLAYLIST Blue in Green THEN Hotel California'],
    fullLibrary,
    null
  );
  assert.equal(altPick.action.type, 'new_playlist');
  assert.equal(altPick.action.tracks.length, 2);

  // Stuttered spoken-media commands
  assert.deepEqual(parseVoiceCommand('uh b-b-bookmark', fullLibrary, null), {
    type: 'add_bookmark',
  });
  assert.deepEqual(parseVoiceCommand('um r-r-rewind 15', fullLibrary, null), {
    type: 'skip_seconds',
    deltaSec: -15,
  });
}

function testCodecHeadersExtensionsAndChapters() {
  assert.equal(detectFormatFromExtension('book.m4b', ''), 'M4B');
  assert.equal(detectFormatFromExtension('track.flac', ''), 'FLAC');
  assert.equal(detectFormatFromExtension('track.alac', ''), 'ALAC');
  assert.equal(detectFormatFromExtension('track.m4a', ''), 'ALAC');
  assert.equal(detectFormatFromExtension('track.aiff', ''), 'AIFF');
  assert.equal(detectFormatFromExtension('track.wav', ''), 'WAV');
  assert.equal(detectFormatFromExtension('track.aac', ''), 'AAC');
  assert.equal(detectFormatFromExtension('track.ogg', ''), 'OGG');
  assert.equal(detectFormatFromExtension('track.mp3', ''), 'MP3');

  // Construct synthetic RIFF/WAVE header (96kHz, 24-bit)
  const wavBuf = new ArrayBuffer(44);
  const wv = new DataView(wavBuf);
  writeAscii(wv, 0, 'RIFF');
  writeAscii(wv, 8, 'WAVE');
  wv.setUint32(24, 96000, true);
  wv.setUint16(34, 24, true);
  const wavMeta = parseAudioHeaderMetadata(wavBuf, 'WAV');
  assert.equal(wavMeta.sampleRate, 96000);
  assert.equal(wavMeta.bitDepth, 24);
  assert.equal(wavMeta.bitrateKbps, 4608);

  // Construct synthetic fLaC STREAMINFO header (192kHz, 24-bit)
  const flacBuf = new ArrayBuffer(42);
  const fv = new DataView(flacBuf);
  writeAscii(fv, 0, 'fLaC');
  fv.setUint8(18, 0x2e);
  fv.setUint8(19, 0xe0);
  fv.setUint8(20, 0x01);
  fv.setUint8(21, 0x70);
  const flacMeta = parseAudioHeaderMetadata(flacBuf, 'FLAC');
  assert.equal(flacMeta.sampleRate, 192000);
  assert.equal(flacMeta.bitDepth, 24);

  // Construct synthetic MP4 moov box with mvhd (1200s) + udta/chpl (2 chapters)
  const ch1Title = 'Prologue';
  const ch2Title = 'Chapter One';
  const chplPayloadSize = 4 + 1 + (8 + 1 + ch1Title.length) + (8 + 1 + ch2Title.length);
  const chplSize = 8 + chplPayloadSize;
  const udtaSize = 8 + chplSize;
  const mvhdSize = 28;
  const moovSize = 8 + mvhdSize + udtaSize;

  const moovBuf = new ArrayBuffer(moovSize);
  const mv = new DataView(moovBuf);
  mv.setUint32(0, moovSize, false);
  writeAscii(mv, 4, 'moov');

  let p = 8;
  mv.setUint32(p, mvhdSize, false);
  writeAscii(mv, p + 4, 'mvhd');
  mv.setUint32(p + 20, 1000, false); // timescale 1000
  mv.setUint32(p + 24, 1200000, false); // duration 1200s
  p += mvhdSize;

  mv.setUint32(p, udtaSize, false);
  writeAscii(mv, p + 4, 'udta');
  p += 8;

  mv.setUint32(p, chplSize, false);
  writeAscii(mv, p + 4, 'chpl');
  p += 8;
  mv.setUint8(p, 0); // version 0
  mv.setUint8(p + 4, 2); // 2 chapters
  p += 5;

  // Chapter 1 at 0s
  mv.setUint32(p, 0, false);
  mv.setUint32(p + 4, 0, false);
  mv.setUint8(p + 8, ch1Title.length);
  writeAscii(mv, p + 9, ch1Title);
  p += 9 + ch1Title.length;

  // Chapter 2 at 600s -> 600 * 10,000,000 = 6,000,000,000 (0x01_65A0BC00)
  const ch2Ticks = 6000000000;
  mv.setUint32(p, Math.floor(ch2Ticks / 4294967296), false);
  mv.setUint32(p + 4, ch2Ticks >>> 0, false);
  mv.setUint8(p + 8, ch2Title.length);
  writeAscii(mv, p + 9, ch2Title);

  const parsedMoov = parseMp4MoovChapters(moovBuf);
  assert.equal(parsedMoov.durationSec, 1200);
  assert.equal(parsedMoov.chapters.length, 2);
  assert.equal(parsedMoov.chapters[0].title, 'Prologue');
  assert.equal(parsedMoov.chapters[0].startSec, 0);
  assert.equal(parsedMoov.chapters[1].title, 'Chapter One');
  assert.equal(parsedMoov.chapters[1].startSec, 600);

  // Construct synthetic ID3v2.3 tag with CHAP frame
  const subTitle = 'Part I';
  const subFrameSize = 1 + subTitle.length;
  const chapPayloadSize = 4 + 16 + 10 + subFrameSize; // "ch1\0" + timestamps/offsets + TIT2 sub-frame
  const tagSize = 10 + chapPayloadSize;
  const id3Buf = new ArrayBuffer(10 + tagSize);
  const iv = new DataView(id3Buf);
  writeAscii(iv, 0, 'ID3');
  iv.setUint8(3, 3); // v2.3
  iv.setUint8(9, tagSize & 0x7f);
  writeAscii(iv, 10, 'CHAP');
  iv.setUint32(14, chapPayloadSize, false);
  writeAscii(iv, 20, 'ch1');
  iv.setUint8(23, 0);
  iv.setUint32(24, 15000, false); // start 15s
  iv.setUint32(28, 90000, false); // end 90s
  writeAscii(iv, 40, 'TIT2');
  iv.setUint32(44, subFrameSize, false);
  iv.setUint8(50, 3); // UTF-8
  writeAscii(iv, 51, subTitle);

  const parsedId3 = parseId3Chapters(id3Buf);
  assert.equal(parsedId3.chapters.length, 1);
  assert.equal(parsedId3.chapters[0].title, 'Part I');
  assert.equal(parsedId3.chapters[0].startSec, 15);
  assert.equal(parsedId3.chapters[0].endSec, 90);
}

function testPodcastRssAndUrlSafety() {
  assert.equal(validateSafeMediaUrl('https://cdn.example.com/ep1.mp3'), 'https://cdn.example.com/ep1.mp3');
  assert.equal(validateSafeMediaUrl('javascript:alert(1)'), null);
  assert.equal(validateSafeMediaUrl('data:text/html,<script>'), null);

  const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
    <channel>
      <title>Science Hour</title>
      <itunes:author>Dr. Ada</itunes:author>
      <item>
        <title>Episode 1: Acoustics</title>
        <enclosure url="https://media.example.org/ep1.mp3" type="audio/mpeg" />
        <itunes:duration>42:10</itunes:duration>
      </item>
      <item>
        <title>Unsafe Episode</title>
        <enclosure url="javascript:alert(1)" type="audio/mpeg" />
      </item>
    </channel>
  </rss>`;

  const parsedFeed = parsePodcastRssXml(rssXml, 'https://media.example.org/feed.xml');
  assert.equal(parsedFeed.title, 'Science Hour');
  assert.equal(parsedFeed.author, 'Dr. Ada');
  assert.equal(parsedFeed.episodes.length, 1);
  assert.equal(parsedFeed.episodes[0].title, 'Episode 1: Acoustics');
  assert.equal(parsedFeed.episodes[0].durationSec, 42 * 60 + 10);

  // Verify NPR & BBC preset feeds are present with safe HTTPS RSS URLs
  assert.ok(PRESET_PODCAST_FEEDS.some((p) => p.author.includes('NPR')));
  assert.ok(PRESET_PODCAST_FEEDS.some((p) => p.author.includes('BBC')));
  for (const preset of PRESET_PODCAST_FEEDS) {
    assert.ok(validateSafeMediaUrl(preset.feedUrl)?.startsWith('https://'));
  }
}

function testHardwarePriorityRouting() {
  assert.equal(resolveActiveOutputRoute(DEFAULT_OUTPUT_ROUTES).id, 'headphone_jack');

  const usbRoutes = DEFAULT_OUTPUT_ROUTES.map((r) =>
    r.id === 'headphone_jack'
      ? { ...r, connected: false }
      : r.id === 'usb_c' || r.id === 'bluetooth'
        ? { ...r, connected: true }
        : r
  );
  assert.equal(resolveActiveOutputRoute(usbRoutes).id, 'usb_c');

  const btRoutes = usbRoutes.map((r) =>
    r.id === 'usb_c' ? { ...r, connected: false } : r
  );
  assert.equal(resolveActiveOutputRoute(btRoutes).id, 'bluetooth');

  const spkRoutes = btRoutes.map((r) =>
    r.id === 'bluetooth' ? { ...r, connected: false } : r
  );
  assert.equal(resolveActiveOutputRoute(spkRoutes).id, 'device_speaker');

  const reordered = reorderRoutePriority(DEFAULT_OUTPUT_ROUTES, 'usb_c', 'up').map((r) =>
    r.id === 'usb_c' ? { ...r, connected: true } : r
  );
  assert.equal(resolveActiveOutputRoute(reordered).id, 'usb_c');
}

function testAssetsAndNoAndroidAutoConfig() {
  assert.equal(
    BUILTIN_TRACKS.length,
    0,
    'BUILTIN_TRACKS must remain empty so no pseudo placeholder audio files are bundled'
  );
  const root = process.cwd();

  const capConfig = JSON.parse(
    fs.readFileSync(path.join(root, 'capacitor.config.json'), 'utf8')
  );
  assert.equal(capConfig.appId, 'com.apollo.musicplayer');
  assert.equal(capConfig.appName, 'ApolloMusicPlayer');
  assert.equal(capConfig.webDir, 'dist');

  const yml = fs.readFileSync(
    path.join(root, '.github/workflows/android-build.yml'),
    'utf8'
  );
  assert.ok(!yml.includes("cache: 'npm'"), 'Workflow must not fail when package-lock.json is absent');
  assert.ok(yml.includes('assembleDebug'), 'Workflow must build APK');
  assert.ok(yml.includes('bundleRelease'), 'Workflow must build AAB');
  assert.ok(yml.includes('configure-android.mjs'), 'Workflow must configure Android manifest');

  assert.ok(fs.existsSync(path.join(root, 'public/apollo-logo.svg')), 'Missing SVG app logo');
  assert.ok(
    fs.existsSync(path.join(root, 'resources/android/play-store-512.png')),
    'Missing 512px Play Store icon'
  );
  for (const density of ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi']) {
    for (const file of ['ic_launcher.png', 'ic_launcher_round.png', 'ic_launcher_foreground.png']) {
      assert.ok(
        fs.existsSync(path.join(root, 'resources/android', `mipmap-${density}`, file)),
        `Missing Android icon ${density}/${file}`
      );
    }
  }

  const configureScript = fs.readFileSync(
    path.join(root, 'scripts/configure-android.mjs'),
    'utf8'
  );
  assert.ok(
    !configureScript.includes('com.google.android.gms.car.application') &&
      !configureScript.includes('automotive_app_desc') &&
      !configureScript.includes('ApolloAuto') &&
      !configureScript.includes('MediaBrowserService'),
    'configure-android.mjs must contain zero Android Auto services or car manifest metadata'
  );
  assert.ok(
    !fs.existsSync(path.join(root, 'src/services/androidAutoBridge.ts')),
    'androidAutoBridge.ts must be removed'
  );
  assert.ok(
    !/spotify/i.test(configureScript),
    'configure-android.mjs must not contain any Spotify references'
  );
  assert.ok(
    !fs.existsSync(path.join(root, 'src/components/SpotifyPresetPlayer.tsx')),
    'SpotifyPresetPlayer.tsx must be removed'
  );
}

testVoiceCommands();
testCodecHeadersExtensionsAndChapters();
testPodcastRssAndUrlSafety();
testHardwarePriorityRouting();
testAssetsAndNoAndroidAutoConfig();

console.log('ALL APOLLO AUDIT TESTS PASSED SUCCESSFULLY.');
