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
  PRESET_RADIO_STATIONS,
  validateSafeMediaUrl,
} from '../src/services/mediaFeedService';

function writeAscii(view: DataView, offset: number, text: string) {
  for (let i = 0; i < text.length; i++) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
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

  // Chapter 2 at 600s -> 600 * 10,000,000 = 6,000,000,000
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
  const chapPayloadSize = 4 + 16 + 10 + subFrameSize;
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

  // Verify NPR News & BBC News preset live radio stations are present with safe HTTPS stream URLs
  assert.ok(PRESET_RADIO_STATIONS.some((r) => r.title.includes('NPR')));
  assert.ok(PRESET_RADIO_STATIONS.some((r) => r.title.includes('BBC')));
  for (const station of PRESET_RADIO_STATIONS) {
    assert.ok(validateSafeMediaUrl(station.streamUrl)?.startsWith('https://'));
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

function testAndroidAutoComplianceAndCleanSpeechRemoval() {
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

  const metadata = JSON.parse(
    fs.readFileSync(path.join(root, 'metadata.json'), 'utf8')
  );
  assert.deepEqual(metadata.requestFramePermissions, [], 'No microphone permission in metadata.json');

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

  // Assert internal speech engine & stutter logic completely removed
  assert.ok(!fs.existsSync(path.join(root, 'src/services/voiceEngine.ts')), 'voiceEngine.ts must be deleted');
  assert.ok(!fs.existsSync(path.join(root, 'src/components/VoiceConsole.tsx')), 'VoiceConsole.tsx must be deleted');
  assert.ok(!fs.existsSync(path.join(root, 'src/components/SpotifyPresetPlayer.tsx')), 'SpotifyPresetPlayer.tsx must be removed');

  // Assert Android Auto files & native service configuration are present
  assert.ok(fs.existsSync(path.join(root, 'src/services/androidAutoBridge.ts')), 'androidAutoBridge.ts is required');

  const configureScript = fs.readFileSync(
    path.join(root, 'scripts/configure-android.mjs'),
    'utf8'
  );
  assert.ok(configureScript.includes('com.google.android.gms.car.application'), 'Missing car.application metadata');
  assert.ok(configureScript.includes('automotive_app_desc'), 'Missing automotive_app_desc.xml');
  assert.ok(configureScript.includes('ApolloAutoMediaService'), 'Missing MediaBrowserServiceCompat service');
  assert.ok(configureScript.includes('ApolloAutoPlugin'), 'Missing Capacitor ApolloAuto plugin');
  assert.ok(configureScript.includes('ApolloAutoStore'), 'Missing ApolloAutoStore');
  assert.ok(configureScript.includes('FOREGROUND_SERVICE_MEDIA_PLAYBACK'), 'Missing Android 14+ foreground media permission');
  assert.ok(configureScript.includes('androidx.media:media:1.7.0'), 'Missing androidx.media dependency');
  assert.ok(configureScript.includes('MediaButtonReceiver'), 'Missing MediaButtonReceiver');
  assert.ok(configureScript.includes('onPlayFromSearch'), 'Missing Google Assistant onPlayFromSearch handler');
  assert.ok(configureScript.includes('ic_auto_rew_15.xml'), 'Missing vector custom action icon');
  assert.ok(
    configureScript.includes('int lastColon = mediaId.lastIndexOf(\':\');') &&
      !configureScript.includes('String[] parts = mediaId.split(":");\n                if (parts.length >= 3) {\n                    String feedId'),
    'EP:/CH: mediaId parsing must use lastIndexOf(\':\') so podcast feed URLs containing https:// do not break'
  );
  assert.ok(
    configureScript.includes('ApolloMusicPlayer/1.0 (Android)') &&
      configureScript.includes('android:usesCleartextTraffic="true"'),
    'Native MediaPlayer remote streaming requires User-Agent header and cleartext redirect support'
  );
  assert.ok(!configureScript.includes('new_playlist') && !configureScript.includes('stutter'), 'Internal speech references absent');
  assert.ok(!/spotify/i.test(configureScript), 'configure-android.mjs must not contain any Spotify references');

  // Assert isolated Android 14+ Direct USB-C bit-perfect PCM feature & bridge
  assert.ok(fs.existsSync(path.join(root, 'src/services/directUsbAudioBridge.ts')), 'directUsbAudioBridge.ts is required');
  assert.ok(configureScript.includes('ApolloDirectUsbPcmPlayer'), 'Missing isolated ApolloDirectUsbPcmPlayer class');
  assert.ok(configureScript.includes('ApolloDirectUsbPlugin'), 'Missing ApolloDirectUsbPlugin Capacitor plugin');
  assert.ok(configureScript.includes('setPreferredMixerAttributes'), 'Missing Android 14+ setPreferredMixerAttributes call');
  assert.ok(configureScript.includes('MIXER_BEHAVIOR_BIT_PERFECT'), 'Missing MIXER_BEHAVIOR_BIT_PERFECT check');
  assert.ok(configureScript.includes('clearPreferredMixerAttributes'), 'Missing mixer cleanup on stop/fallback');
}

testCodecHeadersExtensionsAndChapters();
testPodcastRssAndUrlSafety();
testHardwarePriorityRouting();
testAndroidAutoComplianceAndCleanSpeechRemoval();

console.log('ALL APOLLO AUDIT TESTS PASSED SUCCESSFULLY.');
