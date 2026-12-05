import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const androidRoot = path.resolve(root, 'android');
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
  if (!javaSrc.includes('setOnApplyWindowInsetsListener')) {
    javaSrc = javaSrc
      .replace(
        'import androidx.activity.EdgeToEdge;',
        `import android.graphics.Color;
import android.view.View;
import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;`
      )
      .replace(
        /super\.onCreate\(savedInstanceState\);\s*EdgeToEdge\.enable\(this\);/m,
        `EdgeToEdge.enable(
            this,
            SystemBarStyle.dark(Color.parseColor("#0B0C0E")),
            SystemBarStyle.dark(Color.parseColor("#0B0C0E"))
        );
        super.onCreate(savedInstanceState);
        View contentView = findViewById(android.R.id.content);
        if (contentView != null) {
            contentView.setBackgroundColor(Color.parseColor("#0B0C0E"));
            ViewCompat.setOnApplyWindowInsetsListener(contentView, (v, windowInsets) -> {
                Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                );
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsetsCompat.CONSUMED;
            });
        }
        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().getSettings().setMediaPlaybackRequiresUserGesture(false);
        }`
      );
    fs.writeFileSync(mainActivityPath, javaSrc, 'utf8');
    console.log('Configured MainActivity WebView insets & hands-free voice playback resume.');
  }
}

// Copy custom ApolloMusicPlayer launcher icons (black hi-fi headphones on white circle + blue/black wordmark)
const iconsSrcDir = path.resolve(root, 'resources/android');
const resDir = path.join(androidRoot, 'app/src/main/res');

if (fs.existsSync(iconsSrcDir)) {
  const densities = ['mipmap-mdpi', 'mipmap-hdpi', 'mipmap-xhdpi', 'mipmap-xxhdpi', 'mipmap-xxxhdpi'];
  let copiedCount = 0;

  for (const density of densities) {
    const srcFolder = path.join(iconsSrcDir, density);
    const destFolder = path.join(resDir, density);
    if (!fs.existsSync(srcFolder)) continue;
    fs.mkdirSync(destFolder, { recursive: true });
    for (const file of fs.readdirSync(srcFolder)) {
      if (file.endsWith('.png')) {
        fs.copyFileSync(path.join(srcFolder, file), path.join(destFolder, file));
        copiedCount++;
      }
    }
  }

  // Ensure adaptive icon background is pure white (#FFFFFF)
  const bgPath = path.join(resDir, 'values/ic_launcher_background.xml');
  fs.mkdirSync(path.dirname(bgPath), { recursive: true });
  fs.writeFileSync(
    bgPath,
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#FFFFFF</color>\n</resources>\n`,
    'utf8'
  );

  // Also set splash graphic to Apollo logo if drawable exists
  const playStoreLogo = path.join(iconsSrcDir, 'play-store-512.png');
  const splashTarget = path.join(resDir, 'drawable/splash.png');
  if (fs.existsSync(playStoreLogo)) {
    fs.mkdirSync(path.dirname(splashTarget), { recursive: true });
    fs.copyFileSync(playStoreLogo, splashTarget);
  }

  console.log(`Installed ${copiedCount} custom ApolloMusicPlayer Android launcher icon assets.`);
}
