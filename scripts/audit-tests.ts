import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  createDefaultSpotifySlots,
  parseSpotifyUrl,
} from '../src/components/SpotifyPresetPlayer';
import {
  BUILTIN_TRACKS,
  DEFAULT_OUTPUT_ROUTES,
  DEFAULT_SPOTIFY_PRESETS,
} from '../src/data/library';
import {
  detectFormatFromExtension,
  parseAudioHeaderMetadata,
} from '../src/services/codecEngine';
import {
  reorderRoutePriority,
  resolveActiveOutputRoute,
} from '../src/services/hardwareService';
import {
  cleanStutteredTranscript,
  findPlaylistStartingAtSong,
  matchTrackByQuery,
  parseVoiceAlternatives,
  parseVoiceCommand,
} from '../src/services/voiceEngine';
import {
  MAX_SPOTIFY_SLOTS,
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
  },
];

const fullLibrary = [...TEST_LOCAL_TRACKS, ...DEFAULT_SPOTIFY_PRESETS];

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

  // 3. Unlimited songs (previously capped at 10)
  const twelve = Array.from({ length: 12 }, (_, i) =>
    i % 2 === 0 ? 'Mozart' : 'Jazz'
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

  // 10. Stutter, filler, and speech-impediment normalization + fuzzy library matching
  assert.equal(
    cleanStutteredTranscript('uh n-n-new p-p-play list'),
    'new playlist'
  );
  assert.equal(
    cleanStutteredTranscript('um save save play list'),
    'save playlist'
  );
  assert.equal(
    cleanStutteredTranscript('uh s-spot-spotify 3'),
    'spotify 3'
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

  // SpeechRecognition maxAlternatives fallback selection
  const altPick = parseVoiceAlternatives(
    ['zzz unrecognized noise', 'NEW PLAYLIST Blue in Green THEN Hotel California'],
    fullLibrary,
    null
  );
  assert.equal(altPick.action.type, 'new_playlist');
  assert.equal(altPick.action.tracks.length, 2);

  // 11. 12-slot Spotify Stream Selector (vocal & touch, numeric and label matching)
  const slots = createDefaultSpotifySlots();
  assert.equal(slots.length, MAX_SPOTIFY_SLOTS);
  assert.equal(slots[0].slot, 1);
  assert.equal(slots[11].slot, 12);

  const parsedSpUrl = parseSpotifyUrl(
    'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=abc'
  );
  assert.ok(parsedSpUrl);
  assert.equal(parsedSpUrl.kind, 'playlist');
  assert.equal(parsedSpUrl.id, '37i9dQZF1DXcBWIGoYBM5M');

  slots[2] = {
    slot: 3,
    label: 'Morning Jazz',
    spotifyUrl: parsedSpUrl.canonicalUrl,
    spotifyKind: parsedSpUrl.kind,
    spotifyId: parsedSpUrl.id,
  };

  assert.deepEqual(
    parseVoiceCommand('spotty fly 3', fullLibrary, null, slots),
    { type: 'select_spotify_slot', slotNumber: 3 }
  );
  const labelSp = parseVoiceCommand('spot if i morning jazz', fullLibrary, null, slots);
  assert.equal(labelSp.type, 'select_spotify_slot');
  if (labelSp.type === 'select_spotify_slot') {
    assert.equal(labelSp.slotNumber, 3);
  }
}

function testCodecHeadersAndExtensions() {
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
  'RIFF'.split('').forEach((c, i) => wv.setUint8(i, c.charCodeAt(0)));
  'WAVE'.split('').forEach((c, i) => wv.setUint8(8 + i, c.charCodeAt(0)));
  wv.setUint32(24, 96000, true);
  wv.setUint16(34, 24, true);
  const wavMeta = parseAudioHeaderMetadata(wavBuf, 'WAV');
  assert.equal(wavMeta.sampleRate, 96000);
  assert.equal(wavMeta.bitDepth, 24);
  assert.equal(wavMeta.bitrateKbps, 4608);

  // Construct synthetic fLaC STREAMINFO header (192kHz, 24-bit)
  const flacBuf = new ArrayBuffer(42);
  const fv = new DataView(flacBuf);
  'fLaC'.split('').forEach((c, i) => fv.setUint8(i, c.charCodeAt(0)));
  // 192000 = 0x2EE00 -> bits [18..20]: 0x2E, 0xE0, 0x0_ (with 24-bit => bps-1 = 23 = 0b10111 -> top bit 1 in byte 20, lower 4 bits 0111 in byte 21)
  fv.setUint8(18, 0x2e);
  fv.setUint8(19, 0xe0);
  fv.setUint8(20, 0x01);
  fv.setUint8(21, 0x70);
  const flacMeta = parseAudioHeaderMetadata(flacBuf, 'FLAC');
  assert.equal(flacMeta.sampleRate, 192000);
  assert.equal(flacMeta.bitDepth, 24);
}

function testHardwarePriorityRouting() {
  // Default: Headphone jack connected -> active
  assert.equal(resolveActiveOutputRoute(DEFAULT_OUTPUT_ROUTES).id, 'headphone_jack');

  // Unplug headphone jack, connect USB-C and Bluetooth -> USB-C wins
  const usbRoutes = DEFAULT_OUTPUT_ROUTES.map((r) =>
    r.id === 'headphone_jack'
      ? { ...r, connected: false }
      : r.id === 'usb_c' || r.id === 'bluetooth'
        ? { ...r, connected: true }
        : r
  );
  assert.equal(resolveActiveOutputRoute(usbRoutes).id, 'usb_c');

  // Unplug USB-C -> Bluetooth wins
  const btRoutes = usbRoutes.map((r) =>
    r.id === 'usb_c' ? { ...r, connected: false } : r
  );
  assert.equal(resolveActiveOutputRoute(btRoutes).id, 'bluetooth');

  // Unplug Bluetooth -> Device speaker wins
  const spkRoutes = btRoutes.map((r) =>
    r.id === 'bluetooth' ? { ...r, connected: false } : r
  );
  assert.equal(resolveActiveOutputRoute(spkRoutes).id, 'device_speaker');

  // Reorder USB-C above headphone jack
  const reordered = reorderRoutePriority(DEFAULT_OUTPUT_ROUTES, 'usb_c', 'up').map((r) =>
    r.id === 'usb_c' ? { ...r, connected: true } : r
  );
  assert.equal(resolveActiveOutputRoute(reordered).id, 'usb_c');
}

function testAssetsAndPackagingConfig() {
  assert.equal(
    BUILTIN_TRACKS.length,
    0,
    'BUILTIN_TRACKS must remain empty so no pseudo placeholder audio files are bundled'
  );
  assert.equal(
    DEFAULT_SPOTIFY_PRESETS.length,
    0,
    'DEFAULT_SPOTIFY_PRESETS must remain empty so removed demo tracks do not appear'
  );
  const root = process.cwd();
  for (const track of fullLibrary) {
    if (track.coverUrl) {
      const abs = path.join(root, track.coverUrl.replace(/^\//, ''));
      assert.ok(fs.existsSync(abs), `Missing album cover asset: ${abs}`);
    }
  }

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
    configureScript.includes('com.google.android.gms.car.application'),
    'Android Auto metadata must be injected into AndroidManifest.xml'
  );
  assert.ok(
    configureScript.includes('automotive_app_desc'),
    'automotive_app_desc.xml must be generated for Android Auto'
  );
  assert.ok(
    configureScript.includes('ApolloAutoMediaService'),
    'ApolloAutoMediaService must be generated for Android Auto playback & browsing'
  );
  assert.ok(
    configureScript.includes('ApolloAutoPlugin'),
    'ApolloAutoPlugin must be registered for Capacitor file/catalog sync'
  );
  assert.ok(
    configureScript.includes('androidx.media:media:1.7.0'),
    'androidx.media dependency must be configured for MediaBrowserServiceCompat'
  );
  assert.ok(
    configureScript.includes('Spotify Streams Disabled in Android Auto'),
    'Android Auto browse tree must explicitly state Spotify Streams are disabled'
  );
  assert.ok(
    configureScript.includes('playlist\\\\\\\\s+(?:number\\\\\\\\s+)?(\\\\\\\\d+)') ||
      configureScript.includes('Pattern.compile("playlist\\\\\\\\s+'),
    'Java regex inside JS template literal must emit double-escaped backslashes'
  );

  const spotifyComponent = fs.readFileSync(
    path.join(root, 'src/components/SpotifyPresetPlayer.tsx'),
    'utf8'
  );
  assert.ok(
    spotifyComponent.includes('Spotify Streams are disabled in Android Auto'),
    'Spotify UI must explicitly state Spotify Streams are disabled in Android Auto'
  );
}

testVoiceCommands();
testCodecHeadersAndExtensions();
testHardwarePriorityRouting();
testAssetsAndPackagingConfig();

console.log('ALL APOLLO AUDIT TESTS PASSED SUCCESSFULLY.');
