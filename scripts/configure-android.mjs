import fs from 'node:fs';
import path from 'node:path';

const androidRoot = path.resolve(process.cwd(), 'android');
const manifestPath = path.join(androidRoot, 'app/src/main/AndroidManifest.xml');

if (!fs.existsSync(manifestPath)) {
  console.error('AndroidManifest.xml not found at:', manifestPath);
  process.exit(1);
}

let manifest = fs.readFileSync(manifestPath, 'utf8');

const requiredPermissions = [
  'android.permission.INTERNET',
  'android.permission.RECORD_AUDIO',
  'android.permission.MODIFY_AUDIO_SETTINGS',
  'android.permission.WAKE_LOCK',
  'android.permission.BLUETOOTH',
  'android.permission.BLUETOOTH_CONNECT',
  'android.permission.READ_MEDIA_AUDIO',
  'android.permission.READ_EXTERNAL_STORAGE',
];

const permissionLines = requiredPermissions
  .filter((perm) => !manifest.includes(perm))
  .map((perm) =>
    perm === 'android.permission.READ_EXTERNAL_STORAGE'
      ? `    <uses-permission android:name="${perm}" android:maxSdkVersion="32" />`
      : perm === 'android.permission.BLUETOOTH'
        ? `    <uses-permission android:name="${perm}" android:maxSdkVersion="30" />`
        : `    <uses-permission android:name="${perm}" />`
  );

if (permissionLines.length > 0) {
  manifest = manifest.replace(
    '<application',
    `${permissionLines.join('\n')}\n\n    <application`
  );
  console.log(`Injected ${permissionLines.length} Android permissions into AndroidManifest.xml`);
}

// Add Android 11+ <queries> visibility for on-device RecognitionService and TTS_SERVICE
if (!manifest.includes('android.speech.RecognitionService')) {
  const queriesBlock = `    <queries>
        <intent>
            <action android:name="android.speech.RecognitionService" />
        </intent>
        <intent>
            <action android:name="android.intent.action.TTS_SERVICE" />
        </intent>
    </queries>

`;
  manifest = manifest.replace('<application', `${queriesBlock}    <application`);
  console.log('Added <queries> intents for resident Speech Recognition & TTS.');
}

fs.writeFileSync(manifestPath, manifest, 'utf8');

// Patch MainActivity.java so WebView allows hands-free audio resume after voice "MIC OFF"
const javaDir = path.join(androidRoot, 'app/src/main/java');
function findMainActivity(dir) {
  if (!fs.existsSync(dir)) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findMainActivity(full);
      if (found) return found;
    } else if (entry.name === 'MainActivity.java') {
      return full;
    }
  }
  return null;
}

const mainActivityPath = findMainActivity(javaDir);
if (mainActivityPath) {
  let javaSrc = fs.readFileSync(mainActivityPath, 'utf8');
  if (!javaSrc.includes('setMediaPlaybackRequiresUserGesture')) {
    javaSrc = javaSrc.replace(
      'EdgeToEdge.enable(this);',
      `EdgeToEdge.enable(this);
        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().getSettings().setMediaPlaybackRequiresUserGesture(false);
        }`
    );
    fs.writeFileSync(mainActivityPath, javaSrc, 'utf8');
    console.log('Configured MainActivity WebView for hands-free voice playback resume.');
  }
}
