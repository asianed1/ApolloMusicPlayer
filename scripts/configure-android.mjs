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

// Strip any legacy internal speech recognition permissions or queries if present
manifest = manifest.replace(
  /\s*<uses-permission android:name="android\.permission\.RECORD_AUDIO"\s*\/>/g,
  ''
);
manifest = manifest.replace(
  /\s*<queries>[\s\S]*?RecognitionService[\s\S]*?<\/queries>\s*/g,
  '\n\n'
);

const requiredPermissions = [
  'android.permission.INTERNET',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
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

// Inject Android Auto car metadata, MediaBrowserServiceCompat, and MediaButtonReceiver
const androidAutoMetaBlock = `
        <meta-data
            android:name="com.google.android.gms.car.application"
            android:resource="@xml/automotive_app_desc" />
        <meta-data
            android:name="com.google.android.gms.car.notification.SmallIcon"
            android:resource="@mipmap/ic_launcher" />

        <service
            android:name=".ApolloAutoMediaService"
            android:exported="true"
            android:foregroundServiceType="mediaPlayback">
            <intent-filter>
                <action android:name="android.media.browse.MediaBrowserService" />
            </intent-filter>
        </service>

        <receiver
            android:name="androidx.media.session.MediaButtonReceiver"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MEDIA_BUTTON" />
            </intent-filter>
        </receiver>
`;

if (!manifest.includes('android:usesCleartextTraffic')) {
  manifest = manifest.replace(
    '<application',
    '<application\n        android:usesCleartextTraffic="true"'
  );
  console.log('Enabled cleartext streaming support for native MediaPlayer radio/podcast redirects.');
}

if (!manifest.includes('com.google.android.gms.car.application')) {
  manifest = manifest.replace('</application>', `${androidAutoMetaBlock}    </application>`);
  console.log('Injected Android Auto metadata, ApolloAutoMediaService, and MediaButtonReceiver.');
}

fs.writeFileSync(manifestPath, manifest, 'utf8');

// Add androidx.media dependency in app/build.gradle
const appGradlePath = path.join(androidRoot, 'app/build.gradle');
if (fs.existsSync(appGradlePath)) {
  let gradle = fs.readFileSync(appGradlePath, 'utf8');
  if (!gradle.includes('androidx.media:media')) {
    gradle = gradle.replace(
      /dependencies\s*\{/,
      `dependencies {\n    implementation "androidx.media:media:1.7.0"`
    );
    fs.writeFileSync(appGradlePath, gradle, 'utf8');
    console.log('Added androidx.media:media:1.7.0 dependency to app/build.gradle');
  }
}

// Keep native Android Auto plugin & media service classes in ProGuard / R8 release builds
const proguardPath = path.join(androidRoot, 'app/proguard-rules.pro');
if (fs.existsSync(proguardPath)) {
  let pg = fs.readFileSync(proguardPath, 'utf8');
  if (!pg.includes('ApolloAutoMediaService')) {
    pg += `\n-keep class com.apollo.musicplayer.ApolloAutoPlugin { *; }\n-keep class com.apollo.musicplayer.ApolloAutoMediaService { *; }\n`;
    fs.writeFileSync(proguardPath, pg, 'utf8');
    console.log('Updated proguard-rules.pro for Android Auto classes.');
  }
  if (!pg.includes('ApolloDirectUsbPlugin')) {
    pg += `-keep class com.apollo.musicplayer.ApolloDirectUsbPlugin { *; }\n-keep class com.apollo.musicplayer.ApolloDirectUsbPcmPlayer { *; }\n`;
    fs.writeFileSync(proguardPath, pg, 'utf8');
    console.log('Updated proguard-rules.pro for Direct USB-C PCM classes.');
  }
}

// Create res/xml/automotive_app_desc.xml & custom Android Auto vector action icons
const resDir = path.join(androidRoot, 'app/src/main/res');
const autoXmlPath = path.join(resDir, 'xml/automotive_app_desc.xml');
fs.mkdirSync(path.dirname(autoXmlPath), { recursive: true });
fs.writeFileSync(
  autoXmlPath,
  `<?xml version="1.0" encoding="utf-8"?>\n<automotiveApp>\n    <uses name="media" />\n</automotiveApp>\n`,
  'utf8'
);

const drawableDir = path.join(resDir, 'drawable');
fs.mkdirSync(drawableDir, { recursive: true });

fs.writeFileSync(
  path.join(drawableDir, 'ic_auto_rew_15.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M12,5V1L7,6l5,5V7c3.31,0 6,2.69 6,6s-2.69,6 -6,6 -6,-2.69 -6,-6H4c0,4.42 3.58,8 8,8s8,-3.58 8,-8 -3.58,-8 -8,-8z" />
</vector>
`,
  'utf8'
);

fs.writeFileSync(
  path.join(drawableDir, 'ic_auto_fwd_30.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M12,5V1l5,5 -5,5V7c-3.31,0 -6,2.69 -6,6s2.69,6 6,6 6,-2.69 6,-6h2c0,4.42 -3.58,8 -8,8s-8,-3.58 -8,-8 3.58,-8 8,-8z" />
</vector>
`,
  'utf8'
);

fs.writeFileSync(
  path.join(drawableDir, 'ic_auto_speed.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M20.38,8.57l-1.23,1.85a8,8 0 0,1 -0.22,7.58H5.07A8,8 0 0,1 15.58,6.85l1.85,-1.23A10,10 0 0,0 3.35,19a2,2 0 0,0 1.72,1h13.85a2,2 0 0,0 1.74,-1 10,10 0 0,0 -0.28,-10.43zM10.59,15.41a2,2 0 0,0 2.83,0l5.66,-8.49 -8.49,5.66a2,2 0 0,0 0,2.83z" />
</vector>
`,
  'utf8'
);

// Locate MainActivity.java & package directory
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
const packageJavaDir = mainActivityPath
  ? path.dirname(mainActivityPath)
  : path.join(javaDir, 'com/apollo/musicplayer');
fs.mkdirSync(packageJavaDir, { recursive: true });

// Write ApolloAutoStore.java
fs.writeFileSync(
  path.join(packageJavaDir, 'ApolloAutoStore.java'),
  `package com.apollo.musicplayer;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import java.io.File;
import java.io.IOException;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

public final class ApolloAutoStore {
    private static final String PREFS_NAME = "apollo_auto_prefs";
    private static final String KEY_TRACKS = "tracks_json";
    private static final String KEY_PLAYLISTS = "playlists_json";
    private static final String KEY_QUEUE = "queue_ids_json";
    private static final String KEY_PODCASTS = "podcasts_json";
    private static final String KEY_RADIO = "radio_json";
    private static final String KEY_RESUME = "resume_positions_json";
    private static final String KEY_SPEED = "playback_speed";
    private static final String KEY_PREFERRED_OUTPUT = "preferred_output_route";
    private static final String KEY_PREAMP_DB = "preamp_db";
    private static final Set<String> ALLOWED_EXTENSIONS = new HashSet<>();

    static {
        ALLOWED_EXTENSIONS.add("mp3");
        ALLOWED_EXTENSIONS.add("flac");
        ALLOWED_EXTENSIONS.add("wav");
        ALLOWED_EXTENSIONS.add("aac");
        ALLOWED_EXTENSIONS.add("alac");
        ALLOWED_EXTENSIONS.add("m4a");
        ALLOWED_EXTENSIONS.add("m4b");
        ALLOWED_EXTENSIONS.add("aiff");
        ALLOWED_EXTENSIONS.add("aif");
        ALLOWED_EXTENSIONS.add("ogg");
        ALLOWED_EXTENSIONS.add("opus");
    }

    private ApolloAutoStore() {}

    private static SharedPreferences prefs(Context ctx) {
        return ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    public static File getAudioDir(Context ctx) {
        File dir = new File(ctx.getFilesDir(), "apollo_auto_audio");
        if (!dir.exists()) {
            dir.mkdirs();
        }
        return dir;
    }

    public static String sanitizeId(String rawId) {
        if (rawId == null || rawId.isEmpty()) return "track";
        return rawId.replaceAll("[^a-zA-Z0-9_-]", "_");
    }

    public static String sanitizeExtension(String fileName) {
        if (fileName == null) return "bin";
        int dot = fileName.lastIndexOf('.');
        if (dot >= 0 && dot < fileName.length() - 1) {
            String ext = fileName.substring(dot + 1).toLowerCase(Locale.US).replaceAll("[^a-z0-9]", "");
            if (ALLOWED_EXTENSIONS.contains(ext)) {
                return ext;
            }
        }
        return "bin";
    }

    public static File resolveSafeTargetFile(Context ctx, String trackId, String fileName) throws IOException {
        File dir = getAudioDir(ctx);
        String safeId = sanitizeId(trackId);
        String ext = sanitizeExtension(fileName);
        File target = new File(dir, safeId + "." + ext);
        String canonicalDir = dir.getCanonicalPath() + File.separator;
        String canonicalTarget = target.getCanonicalPath();
        if (!canonicalTarget.startsWith(canonicalDir)) {
            throw new SecurityException("Unsafe file path rejected.");
        }
        return target;
    }

    public static File findSyncedAudioFile(Context ctx, String trackId) {
        File dir = getAudioDir(ctx);
        String prefix = sanitizeId(trackId) + ".";
        File[] files = dir.listFiles();
        if (files == null) return null;
        for (File f : files) {
            if (f.isFile() && f.getName().startsWith(prefix)) {
                return f;
            }
        }
        return null;
    }

    public static Set<String> getSyncedTrackIds(Context ctx) {
        Set<String> result = new HashSet<>();
        File dir = getAudioDir(ctx);
        File[] files = dir.listFiles();
        if (files == null) return result;
        for (File f : files) {
            if (!f.isFile()) continue;
            String name = f.getName();
            int dot = name.lastIndexOf('.');
            result.add(dot > 0 ? name.substring(0, dot) : name);
        }
        return result;
    }

    public static void deleteTrackFile(Context ctx, String trackId) {
        File f = findSyncedAudioFile(ctx, trackId);
        if (f != null && f.exists()) {
            f.delete();
        }
    }

    public static boolean isValidHttpUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) return false;
        try {
            Uri uri = Uri.parse(rawUrl.trim());
            String scheme = uri.getScheme();
            String host = uri.getHost();
            return scheme != null
                && (scheme.equalsIgnoreCase("https") || scheme.equalsIgnoreCase("http"))
                && host != null
                && !host.isEmpty();
        } catch (Exception e) {
            return false;
        }
    }

    public static void saveCatalog(
        Context ctx,
        String tracksJson,
        String playlistsJson,
        String queueIdsJson,
        String podcastsJson,
        String radioJson,
        String resumePositionsJson,
        double playbackSpeed
    ) {
        prefs(ctx).edit()
            .putString(KEY_TRACKS, tracksJson != null ? tracksJson : "[]")
            .putString(KEY_PLAYLISTS, playlistsJson != null ? playlistsJson : "[]")
            .putString(KEY_QUEUE, queueIdsJson != null ? queueIdsJson : "[]")
            .putString(KEY_PODCASTS, podcastsJson != null ? podcastsJson : "[]")
            .putString(KEY_RADIO, radioJson != null ? radioJson : "[]")
            .putString(KEY_RESUME, resumePositionsJson != null ? resumePositionsJson : "{}")
            .putFloat(KEY_SPEED, (float) Math.max(0.75, Math.min(2.5, playbackSpeed)))
            .apply();
    }

    public static JSONArray getTracks(Context ctx) {
        try {
            return new JSONArray(prefs(ctx).getString(KEY_TRACKS, "[]"));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    public static JSONArray getPlaylists(Context ctx) {
        try {
            return new JSONArray(prefs(ctx).getString(KEY_PLAYLISTS, "[]"));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    public static JSONArray getQueueIds(Context ctx) {
        try {
            return new JSONArray(prefs(ctx).getString(KEY_QUEUE, "[]"));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    public static JSONArray getPodcasts(Context ctx) {
        try {
            return new JSONArray(prefs(ctx).getString(KEY_PODCASTS, "[]"));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    public static JSONArray getRadioStations(Context ctx) {
        try {
            return new JSONArray(prefs(ctx).getString(KEY_RADIO, "[]"));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    public static float getPlaybackSpeed(Context ctx) {
        return prefs(ctx).getFloat(KEY_SPEED, 1.0f);
    }

    public static void savePlaybackSpeed(Context ctx, float speed) {
        prefs(ctx).edit().putFloat(KEY_SPEED, Math.max(0.75f, Math.min(2.5f, speed))).apply();
    }

    public static synchronized String getResumePositionsJson(Context ctx) {
        return prefs(ctx).getString(KEY_RESUME, "{}");
    }

    public static synchronized int getResumePositionSec(Context ctx, String trackId) {
        try {
            JSONObject obj = new JSONObject(getResumePositionsJson(ctx));
            return Math.max(0, obj.optInt(trackId, 0));
        } catch (Exception e) {
            return 0;
        }
    }

    public static synchronized void updateResumePosition(Context ctx, String trackId, int posSec) {
        if (trackId == null || trackId.isEmpty()) return;
        try {
            JSONObject obj = new JSONObject(getResumePositionsJson(ctx));
            if (posSec <= 0) {
                obj.remove(trackId);
            } else {
                obj.put(trackId, posSec);
            }
            prefs(ctx).edit().putString(KEY_RESUME, obj.toString()).apply();
        } catch (Exception ignored) {
        }
    }

    public static String sanitizeOutputRouteId(String routeId) {
        if ("headphone_jack".equals(routeId) || "bluetooth".equals(routeId) || "usb_c".equals(routeId)) {
            return routeId;
        }
        return "device_speaker";
    }

    public static void savePreferredOutput(Context ctx, String routeId) {
        prefs(ctx).edit().putString(KEY_PREFERRED_OUTPUT, sanitizeOutputRouteId(routeId)).apply();
    }

    public static String getPreferredOutput(Context ctx) {
        return sanitizeOutputRouteId(prefs(ctx).getString(KEY_PREFERRED_OUTPUT, "device_speaker"));
    }

    public static int sanitizePreampDb(int db) {
        return Math.max(0, Math.min(12, db));
    }

    public static void savePreampDb(Context ctx, int db) {
        prefs(ctx).edit().putInt(KEY_PREAMP_DB, sanitizePreampDb(db)).apply();
    }

    public static int getPreampDb(Context ctx) {
        return sanitizePreampDb(prefs(ctx).getInt(KEY_PREAMP_DB, 0));
    }
}
`,
  'utf8'
);

// Write ApolloAutoPlugin.java
fs.writeFileSync(
  path.join(packageJavaDir, 'ApolloAutoPlugin.java'),
  `package com.apollo.musicplayer;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Base64;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.util.Set;

@CapacitorPlugin(name = "ApolloAuto")
public class ApolloAutoPlugin extends Plugin {
    public static final String ACTION_AUTO_STATUS = "com.apollo.musicplayer.AUTO_STATUS";
    public static final String ACTION_OUTPUT_CHANGED = "com.apollo.musicplayer.OUTPUT_CHANGED";
    private BroadcastReceiver statusReceiver;
    private AudioManager audioManager;
    private AudioDeviceCallback audioDeviceCallback;

    @Override
    public void load() {
        statusReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                JSObject payload = new JSObject();
                payload.put("connected", ApolloAutoMediaService.isAutoConnected);
                notifyListeners("androidAutoConnectionChanged", payload);
            }
        };
        IntentFilter filter = new IntentFilter(ACTION_AUTO_STATUS);
        ContextCompat.registerReceiver(getContext(), statusReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED);

        audioManager = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        if (audioManager != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            audioDeviceCallback = new AudioDeviceCallback() {
                @Override
                public void onAudioDevicesAdded(AudioDeviceInfo[] addedDevices) {
                    notifyListeners("audioOutputsChanged", buildOutputsSnapshot(getContext(), audioManager));
                }

                @Override
                public void onAudioDevicesRemoved(AudioDeviceInfo[] removedDevices) {
                    notifyListeners("audioOutputsChanged", buildOutputsSnapshot(getContext(), audioManager));
                }
            };
            audioManager.registerAudioDeviceCallback(audioDeviceCallback, new Handler(Looper.getMainLooper()));
        }
    }

    @Override
    protected void handleOnDestroy() {
        if (statusReceiver != null) {
            try {
                getContext().unregisterReceiver(statusReceiver);
            } catch (Exception ignored) {
            }
            statusReceiver = null;
        }
        if (audioManager != null && audioDeviceCallback != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                audioManager.unregisterAudioDeviceCallback(audioDeviceCallback);
            } catch (Exception ignored) {
            }
            audioDeviceCallback = null;
        }
    }

    public static AudioDeviceInfo findOutputDevice(AudioManager am, String routeId) {
        if (am == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return null;
        AudioDeviceInfo[] devices = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS);
        AudioDeviceInfo fallback = null;
        for (AudioDeviceInfo dev : devices) {
            int type = dev.getType();
            if ("device_speaker".equals(routeId)) {
                if (type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) {
                    return dev;
                }
            } else if ("headphone_jack".equals(routeId)) {
                if (type == AudioDeviceInfo.TYPE_WIRED_HEADSET
                    || type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
                    || type == AudioDeviceInfo.TYPE_LINE_ANALOG) {
                    return dev;
                }
            } else if ("usb_c".equals(routeId)) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && type == AudioDeviceInfo.TYPE_USB_HEADSET) {
                    return dev;
                }
                if (type == AudioDeviceInfo.TYPE_USB_DEVICE || type == AudioDeviceInfo.TYPE_USB_ACCESSORY) {
                    fallback = dev;
                }
            } else if ("bluetooth".equals(routeId)) {
                // Only match media stereo/A2DP/BLE/hearing-aid profiles; never fall back to HFP/SCO call audio
                if (type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP
                    || (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                        && (type == AudioDeviceInfo.TYPE_BLE_HEADSET || type == AudioDeviceInfo.TYPE_BLE_SPEAKER))) {
                    return dev;
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && type == AudioDeviceInfo.TYPE_HEARING_AID) {
                    fallback = dev;
                }
            }
        }
        return fallback;
    }

    public static JSObject buildOutputsSnapshot(Context ctx, AudioManager am) {
        String[] ids = new String[] { "device_speaker", "headphone_jack", "bluetooth", "usb_c" };
        JSArray outputs = new JSArray();
        for (String id : ids) {
            AudioDeviceInfo dev = findOutputDevice(am, id);
            boolean connected = dev != null || "device_speaker".equals(id);
            String label = "";
            if (dev != null && dev.getProductName() != null) {
                label = dev.getProductName().toString();
            }
            JSObject entry = new JSObject();
            entry.put("id", id);
            entry.put("connected", connected);
            entry.put("label", label);
            outputs.put(entry);
        }
        JSObject snapshot = new JSObject();
        snapshot.put("preferredRouteId", ApolloAutoStore.getPreferredOutput(ctx));
        snapshot.put("outputs", outputs);
        return snapshot;
    }

    @PluginMethod
    public void syncTrackFile(PluginCall call) {
        String id = call.getString("id");
        String fileName = call.getString("fileName", "audio.bin");
        String base64Data = call.getString("base64Data");
        if (id == null || base64Data == null) {
            call.reject("Missing id or base64Data");
            return;
        }
        try {
            byte[] bytes = Base64.decode(base64Data, Base64.DEFAULT);
            File target = ApolloAutoStore.resolveSafeTargetFile(getContext(), id, fileName);
            try (FileOutputStream out = new FileOutputStream(target)) {
                out.write(bytes);
            }
            JSObject ret = new JSObject();
            ret.put("synced", true);
            ret.put("path", target.getAbsolutePath());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed to sync track file", e);
        }
    }

    @PluginMethod
    public void getSyncedTrackIds(PluginCall call) {
        Set<String> ids = ApolloAutoStore.getSyncedTrackIds(getContext());
        JSArray arr = new JSArray();
        for (String id : ids) {
            arr.put(id);
        }
        JSObject ret = new JSObject();
        ret.put("ids", arr);
        call.resolve(ret);
    }

    @PluginMethod
    public void deleteTrackFile(PluginCall call) {
        String id = call.getString("id");
        if (id != null) {
            ApolloAutoStore.deleteTrackFile(getContext(), id);
        }
        call.resolve();
    }

    @PluginMethod
    public void syncCatalog(PluginCall call) {
        ApolloAutoStore.saveCatalog(
            getContext(),
            call.getString("tracksJson", "[]"),
            call.getString("playlistsJson", "[]"),
            call.getString("queueIdsJson", "[]"),
            call.getString("podcastsJson", "[]"),
            call.getString("radioJson", "[]"),
            call.getString("resumePositionsJson", "{}"),
            call.getDouble("playbackSpeed", 1.0)
        );
        call.resolve();
    }

    @PluginMethod
    public void getResumePositions(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("positionsJson", ApolloAutoStore.getResumePositionsJson(getContext()));
        call.resolve(ret);
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("connected", ApolloAutoMediaService.isAutoConnected);
        call.resolve(ret);
    }

    @PluginMethod
    public void getAudioOutputs(PluginCall call) {
        if (audioManager == null) {
            audioManager = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        }
        call.resolve(buildOutputsSnapshot(getContext(), audioManager));
    }

    @PluginMethod
    public void selectAudioOutput(PluginCall call) {
        if (audioManager == null) {
            audioManager = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        }
        String routeId = ApolloAutoStore.sanitizeOutputRouteId(call.getString("routeId", "device_speaker"));
        ApolloAutoStore.savePreferredOutput(getContext(), routeId);

        Intent outputIntent = new Intent(ACTION_OUTPUT_CHANGED);
        outputIntent.setPackage(getContext().getPackageName());
        getContext().sendBroadcast(outputIntent);

        AudioDeviceInfo target = findOutputDevice(audioManager, routeId);
        boolean connected = target != null || "device_speaker".equals(routeId);
        String label = (target != null && target.getProductName() != null)
            ? target.getProductName().toString()
            : "";

        int externalCount = 0;
        if (findOutputDevice(audioManager, "headphone_jack") != null) externalCount++;
        if (findOutputDevice(audioManager, "bluetooth") != null) externalCount++;
        if (findOutputDevice(audioManager, "usb_c") != null) externalCount++;

        String actionTaken = "applied";
        if ("bluetooth".equals(routeId) && target == null) {
            Activity act = getActivity();
            if (act != null) {
                try {
                    Intent btIntent = new Intent(Settings.ACTION_BLUETOOTH_SETTINGS);
                    act.startActivity(btIntent);
                    actionTaken = "opened_bluetooth_settings";
                } catch (Exception e) {
                    actionTaken = "not_connected";
                }
            } else {
                actionTaken = "not_connected";
            }
        } else if (!"device_speaker".equals(routeId) && target == null) {
            actionTaken = "not_connected";
        } else if (("device_speaker".equals(routeId) && externalCount > 0) || externalCount > 1) {
            boolean panelOpened = false;
            Activity act = getActivity();
            if (act != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                try {
                    Intent panelIntent = new Intent(Settings.Panel.ACTION_VOLUME);
                    act.startActivity(panelIntent);
                    panelOpened = true;
                } catch (Exception ignored) {
                }
            }
            if (!panelOpened && audioManager != null) {
                try {
                    audioManager.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_SAME, AudioManager.FLAG_SHOW_UI);
                    panelOpened = true;
                } catch (Exception ignored) {
                }
            }
            actionTaken = panelOpened ? "applied_and_panel_opened" : "applied";
        }

        if ("bluetooth".equals(routeId) && target != null && audioManager != null) {
            try {
                int cur = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
                int max = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
                if (max > 0 && cur < Math.round(max * 0.85f)) {
                    audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, max, AudioManager.FLAG_SHOW_UI);
                }
            } catch (Exception ignored) {
            }
        }

        JSObject snapshot = buildOutputsSnapshot(getContext(), audioManager);
        JSObject ret = new JSObject();
        ret.put("selectedRouteId", routeId);
        ret.put("connected", connected);
        ret.put("label", label);
        ret.put("actionTaken", actionTaken);
        ret.put("outputs", snapshot.optJSONArray("outputs"));
        call.resolve(ret);
    }

    @PluginMethod
    public void getMediaVolume(PluginCall call) {
        if (audioManager == null) {
            audioManager = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        }
        int cur = audioManager != null ? audioManager.getStreamVolume(AudioManager.STREAM_MUSIC) : 0;
        int max = audioManager != null ? audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC) : 15;
        double ratio = max > 0 ? ((double) cur / (double) max) : 1.0;
        JSObject ret = new JSObject();
        ret.put("current", cur);
        ret.put("max", max);
        ret.put("ratio", ratio);
        call.resolve(ret);
    }

    @PluginMethod
    public void setMediaVolume(PluginCall call) {
        if (audioManager == null) {
            audioManager = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        }
        double ratio = Math.max(0.0, Math.min(1.0, call.getDouble("ratio", 1.0)));
        boolean showUi = Boolean.TRUE.equals(call.getBoolean("showUi", false));
        int max = audioManager != null ? audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC) : 15;
        int target = (int) Math.round(ratio * max);
        if (audioManager != null) {
            try {
                audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, target, showUi ? AudioManager.FLAG_SHOW_UI : 0);
            } catch (Exception ignored) {
            }
        }
        int actual = audioManager != null ? audioManager.getStreamVolume(AudioManager.STREAM_MUSIC) : target;
        JSObject ret = new JSObject();
        ret.put("current", actual);
        ret.put("max", max);
        ret.put("ratio", max > 0 ? ((double) actual / (double) max) : 1.0);
        call.resolve(ret);
    }

    @PluginMethod
    public void setPreampDb(PluginCall call) {
        int db = ApolloAutoStore.sanitizePreampDb(call.getInt("preampDb", 0));
        ApolloAutoStore.savePreampDb(getContext(), db);
        Intent outputIntent = new Intent(ACTION_OUTPUT_CHANGED);
        outputIntent.setPackage(getContext().getPackageName());
        getContext().sendBroadcast(outputIntent);
        JSObject ret = new JSObject();
        ret.put("preampDb", db);
        call.resolve(ret);
    }
}
`,
  'utf8'
);

// Write ApolloAutoMediaService.java
fs.writeFileSync(
  path.join(packageJavaDir, 'ApolloAutoMediaService.java'),
  `package com.apollo.musicplayer;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.PlaybackParams;
import android.media.audiofx.LoudnessEnhancer;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.support.v4.media.MediaBrowserCompat;
import android.support.v4.media.MediaDescriptionCompat;
import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;
import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.media.MediaBrowserServiceCompat;
import androidx.media.app.NotificationCompat.MediaStyle;
import androidx.media.session.MediaButtonReceiver;
import java.io.File;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

public class ApolloAutoMediaService extends MediaBrowserServiceCompat {
    public static volatile boolean isAutoConnected = false;

    private static final String ROOT_ID = "__ROOT__";
    private static final String TAB_MUSIC = "TAB_MUSIC";
    private static final String TAB_AUDIOBOOKS = "TAB_AUDIOBOOKS";
    private static final String TAB_PODCASTS = "TAB_PODCASTS";
    private static final String TAB_RADIO = "TAB_RADIO";
    private static final String SUB_PLAYLISTS = "SUB_PLAYLISTS";

    private static final String ACTION_REW_15 = "com.apollo.musicplayer.ACTION_REW_15";
    private static final String ACTION_FWD_30 = "com.apollo.musicplayer.ACTION_FWD_30";
    private static final String ACTION_SPEED = "com.apollo.musicplayer.ACTION_SPEED";

    private static final String CHANNEL_ID = "apollo_auto_playback";
    private static final int NOTIF_ID = 4102;

    private MediaSessionCompat mediaSession;
    private MediaPlayer mediaPlayer;
    private AudioManager audioManager;
    private AudioFocusRequest audioFocusRequest;
    private BroadcastReceiver carReceiver;
    private BroadcastReceiver outputReceiver;
    private LoudnessEnhancer loudnessEnhancer;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final List<PlayableItem> activeQueue = new ArrayList<>();
    private int currentIndex = 0;
    private boolean isPlaying = false;
    private boolean isPrepared = false;
    private int currentState = PlaybackStateCompat.STATE_NONE;
    private long pendingSeekMs = 0;

    private static class PlayableItem {
        String id;
        String title;
        String artist;
        String album;
        long durationMs;
        String localPath;
        String streamUrl;
        boolean isLive;
        boolean autoResume;
    }

    private final Runnable progressSaver = new Runnable() {
        @Override
        public void run() {
            if (isPlaying && mediaPlayer != null && isPrepared) {
                PlayableItem cur = getCurrentItem();
                if (cur != null && cur.autoResume && !cur.isLive) {
                    try {
                        int posSec = mediaPlayer.getCurrentPosition() / 1000;
                        if (posSec > 2) {
                            ApolloAutoStore.updateResumePosition(ApolloAutoMediaService.this, cur.id, posSec);
                        }
                    } catch (Exception ignored) {
                    }
                }
                updatePlaybackState(PlaybackStateCompat.STATE_PLAYING);
                handler.postDelayed(this, 3000);
            }
        }
    };

    private final AudioManager.OnAudioFocusChangeListener focusListener = focusChange -> {
        if (focusChange == AudioManager.AUDIOFOCUS_LOSS || focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
            pausePlayback();
        } else if (focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) {
            if (mediaPlayer != null) {
                try {
                    mediaPlayer.setVolume(0.25f, 0.25f);
                } catch (Exception ignored) {
                }
            }
        } else if (focusChange == AudioManager.AUDIOFOCUS_GAIN) {
            if (mediaPlayer != null) {
                try {
                    mediaPlayer.setVolume(1.0f, 1.0f);
                } catch (Exception ignored) {
                }
            }
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        createNotificationChannel();

        mediaSession = new MediaSessionCompat(this, "ApolloAutoMediaSession");
        mediaSession.setFlags(
            MediaSessionCompat.FLAG_HANDLES_MEDIA_BUTTONS |
            MediaSessionCompat.FLAG_HANDLES_TRANSPORT_CONTROLS
        );
        mediaSession.setCallback(new SessionCallback());
        setSessionToken(mediaSession.getSessionToken());
        updatePlaybackState(PlaybackStateCompat.STATE_NONE);

        carReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                String action = intent != null ? intent.getAction() : null;
                if ("com.google.android.gms.car.ACTION_MEDIA_CONNECTED".equals(action)) {
                    setAutoConnected(true);
                } else if ("com.google.android.gms.car.ACTION_MEDIA_DISCONNECTED".equals(action)) {
                    setAutoConnected(false);
                }
            }
        };
        IntentFilter carFilter = new IntentFilter();
        carFilter.addAction("com.google.android.gms.car.ACTION_MEDIA_CONNECTED");
        carFilter.addAction("com.google.android.gms.car.ACTION_MEDIA_DISCONNECTED");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(carReceiver, carFilter, Context.RECEIVER_EXPORTED);
        } else {
            registerReceiver(carReceiver, carFilter);
        }

        outputReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                applyPreferredOutputDevice();
                applyLoudnessEnhancer();
            }
        };
        androidx.core.content.ContextCompat.registerReceiver(
            this,
            outputReceiver,
            new IntentFilter(ApolloAutoPlugin.ACTION_OUTPUT_CHANGED),
            androidx.core.content.ContextCompat.RECEIVER_NOT_EXPORTED
        );
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        MediaButtonReceiver.handleIntent(mediaSession, intent);
        return super.onStartCommand(intent, flags, startId);
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        saveCurrentResumeCheckpoint();
        releasePlayer();
        if (carReceiver != null) {
            try {
                unregisterReceiver(carReceiver);
            } catch (Exception ignored) {
            }
        }
        if (outputReceiver != null) {
            try {
                unregisterReceiver(outputReceiver);
            } catch (Exception ignored) {
            }
        }
        if (mediaSession != null) {
            mediaSession.release();
        }
        super.onDestroy();
    }

    private void setAutoConnected(boolean connected) {
        isAutoConnected = connected;
        Intent statusIntent = new Intent(ApolloAutoPlugin.ACTION_AUTO_STATUS);
        statusIntent.setPackage(getPackageName());
        sendBroadcast(statusIntent);
    }

    @Nullable
    @Override
    public BrowserRoot onGetRoot(@NonNull String clientPackageName, int clientUid, @Nullable Bundle rootHints) {
        String pkg = clientPackageName.toLowerCase(Locale.US);
        if (pkg.contains("gearhead") || pkg.contains("projection") || pkg.contains("car") || pkg.contains("automotive")) {
            setAutoConnected(true);
        }
        Bundle extras = new Bundle();
        extras.putBoolean("android.media.browse.CONTENT_STYLE_SUPPORTED", true);
        extras.putInt("android.media.browse.CONTENT_STYLE_BROWSABLE_HINT", 1);
        extras.putInt("android.media.browse.CONTENT_STYLE_PLAYABLE_HINT", 1);
        return new BrowserRoot(ROOT_ID, extras);
    }

    @Override
    public void onLoadChildren(@NonNull String parentId, @NonNull Result<List<MediaBrowserCompat.MediaItem>> result) {
        List<MediaBrowserCompat.MediaItem> items = new ArrayList<>();

        if (ROOT_ID.equals(parentId)) {
            items.add(buildBrowsableItem(TAB_MUSIC, "Music", "Local tracks & playlists"));
            items.add(buildBrowsableItem(TAB_AUDIOBOOKS, "Audiobooks", "Books & embedded chapters"));
            items.add(buildBrowsableItem(TAB_PODCASTS, "Podcasts", "Subscribed RSS episodes"));
            items.add(buildBrowsableItem(TAB_RADIO, "Radio", "Live Internet radio"));
            result.sendResult(items);
            return;
        }

        if (TAB_MUSIC.equals(parentId)) {
            JSONArray playlists = ApolloAutoStore.getPlaylists(this);
            if (playlists.length() > 0) {
                items.add(buildBrowsableItem(SUB_PLAYLISTS, "Saved Playlists (" + playlists.length() + ")", "Tap to browse saved playlists"));
            }
            JSONArray tracks = ApolloAutoStore.getTracks(this);
            for (int i = 0; i < tracks.length(); i++) {
                JSONObject trk = tracks.optJSONObject(i);
                if (trk == null) continue;
                String cat = trk.optString("mediaCategory", "music");
                if (!"music".equals(cat)) continue;
                String id = trk.optString("id");
                items.add(buildPlayableItem(
                    "TRACK:" + id,
                    trk.optString("title", "Track"),
                    trk.optString("artist", "Unknown Artist"),
                    trk.optString("format", "") + " · " + trk.optString("album", "")
                ));
            }
            result.sendResult(items);
            return;
        }

        if (SUB_PLAYLISTS.equals(parentId)) {
            JSONArray playlists = ApolloAutoStore.getPlaylists(this);
            for (int i = 0; i < playlists.length(); i++) {
                JSONObject pl = playlists.optJSONObject(i);
                if (pl == null) continue;
                int num = pl.optInt("number", i + 1);
                String name = pl.optString("name", "Playlist " + num);
                JSONArray trackIds = pl.optJSONArray("trackIds");
                int count = trackIds != null ? trackIds.length() : 0;
                items.add(buildBrowsableItem("PL_" + num, "Playlist #" + num + ": " + name, count + " tracks"));
            }
            result.sendResult(items);
            return;
        }

        if (parentId.startsWith("PL_")) {
            int plNum = parseIntSafe(parentId.substring(3), -1);
            JSONArray playlists = ApolloAutoStore.getPlaylists(this);
            JSONArray tracks = ApolloAutoStore.getTracks(this);
            for (int i = 0; i < playlists.length(); i++) {
                JSONObject pl = playlists.optJSONObject(i);
                if (pl == null || pl.optInt("number", -1) != plNum) continue;
                JSONArray ids = pl.optJSONArray("trackIds");
                if (ids == null) break;
                for (int j = 0; j < ids.length(); j++) {
                    JSONObject trk = findTrackJsonById(tracks, ids.optString(j));
                    if (trk == null) continue;
                    items.add(buildPlayableItem(
                        "PLTRACK:" + plNum + ":" + j,
                        (j + 1) + ". " + trk.optString("title", "Track"),
                        trk.optString("artist", "Unknown Artist"),
                        "Playlist #" + plNum
                    ));
                }
                break;
            }
            result.sendResult(items);
            return;
        }

        if (TAB_AUDIOBOOKS.equals(parentId)) {
            JSONArray tracks = ApolloAutoStore.getTracks(this);
            for (int i = 0; i < tracks.length(); i++) {
                JSONObject trk = tracks.optJSONObject(i);
                if (trk == null || !"audiobook".equals(trk.optString("mediaCategory"))) continue;
                String id = trk.optString("id");
                String title = trk.optString("title", "Audiobook");
                String artist = trk.optString("artist", "Author");
                JSONArray chapters = trk.optJSONArray("chapters");
                if (chapters != null && chapters.length() > 0) {
                    items.add(buildBrowsableItem("BOOK_" + id, title, artist + " · " + chapters.length() + " chapters"));
                } else {
                    items.add(buildPlayableItem("TRACK:" + id, title, artist, "Audiobook"));
                }
            }
            result.sendResult(items);
            return;
        }

        if (parentId.startsWith("BOOK_")) {
            String bookId = parentId.substring(5);
            JSONArray tracks = ApolloAutoStore.getTracks(this);
            JSONObject book = findTrackJsonById(tracks, bookId);
            if (book != null) {
                int resumeSec = ApolloAutoStore.getResumePositionSec(this, bookId);
                String resumeSub = resumeSec > 5 ? "Resume at " + formatSec(resumeSec) : "Start from beginning";
                items.add(buildPlayableItem("TRACK:" + bookId, "Play / Resume " + book.optString("title"), book.optString("artist"), resumeSub));

                JSONArray chapters = book.optJSONArray("chapters");
                if (chapters != null) {
                    for (int c = 0; c < chapters.length(); c++) {
                        JSONObject ch = chapters.optJSONObject(c);
                        if (ch == null) continue;
                        int startSec = Math.max(0, (int) Math.round(ch.optDouble("startSec", 0)));
                        items.add(buildPlayableItem(
                            "CH:" + bookId + ":" + startSec,
                            ch.optString("title", "Chapter " + (c + 1)),
                            book.optString("title"),
                            "Starts at " + formatSec(startSec)
                        ));
                    }
                }
            }
            result.sendResult(items);
            return;
        }

        if (TAB_PODCASTS.equals(parentId)) {
            JSONArray podcasts = ApolloAutoStore.getPodcasts(this);
            for (int i = 0; i < podcasts.length(); i++) {
                JSONObject feed = podcasts.optJSONObject(i);
                if (feed == null) continue;
                JSONArray eps = feed.optJSONArray("episodes");
                int count = eps != null ? eps.length() : 0;
                items.add(buildBrowsableItem(
                    "POD_" + feed.optString("id"),
                    feed.optString("title", "Podcast"),
                    feed.optString("author", "") + " · " + count + " episodes"
                ));
            }
            result.sendResult(items);
            return;
        }

        if (parentId.startsWith("POD_")) {
            String feedId = parentId.substring(4);
            JSONArray podcasts = ApolloAutoStore.getPodcasts(this);
            for (int i = 0; i < podcasts.length(); i++) {
                JSONObject feed = podcasts.optJSONObject(i);
                if (feed == null || !feedId.equals(feed.optString("id"))) continue;
                JSONArray eps = feed.optJSONArray("episodes");
                if (eps == null) break;
                for (int e = 0; e < eps.length(); e++) {
                    JSONObject ep = eps.optJSONObject(e);
                    if (ep == null) continue;
                    String epId = ep.optString("id");
                    int resumeSec = ApolloAutoStore.getResumePositionSec(this, epId);
                    String sub = resumeSec > 5 ? "Resume at " + formatSec(resumeSec) : feed.optString("title");
                    items.add(buildPlayableItem("EP:" + feedId + ":" + e, ep.optString("title", "Episode"), ep.optString("artist", feed.optString("author")), sub));
                }
                break;
            }
            result.sendResult(items);
            return;
        }

        if (TAB_RADIO.equals(parentId)) {
            JSONArray radio = ApolloAutoStore.getRadioStations(this);
            for (int i = 0; i < radio.length(); i++) {
                JSONObject st = radio.optJSONObject(i);
                if (st == null) continue;
                items.add(buildPlayableItem(
                    "RAD:" + st.optString("id"),
                    st.optString("title", "Radio"),
                    st.optString("genre", "Internet Radio"),
                    "Live Stream"
                ));
            }
            result.sendResult(items);
            return;
        }

        result.sendResult(items);
    }

    private MediaBrowserCompat.MediaItem buildBrowsableItem(String mediaId, String title, String subtitle) {
        MediaDescriptionCompat desc = new MediaDescriptionCompat.Builder()
            .setMediaId(mediaId)
            .setTitle(title)
            .setSubtitle(subtitle)
            .build();
        return new MediaBrowserCompat.MediaItem(desc, MediaBrowserCompat.MediaItem.FLAG_BROWSABLE);
    }

    private MediaBrowserCompat.MediaItem buildPlayableItem(String mediaId, String title, String subtitle, String description) {
        MediaDescriptionCompat desc = new MediaDescriptionCompat.Builder()
            .setMediaId(mediaId)
            .setTitle(title)
            .setSubtitle(subtitle)
            .setDescription(description)
            .build();
        return new MediaBrowserCompat.MediaItem(desc, MediaBrowserCompat.MediaItem.FLAG_PLAYABLE);
    }

    private class SessionCallback extends MediaSessionCompat.Callback {
        @Override
        public void onPlay() {
            if (mediaPlayer != null && isPrepared) {
                if (requestFocus()) {
                    try {
                        mediaPlayer.setVolume(1.0f, 1.0f);
                    } catch (Exception ignored) {
                    }
                    applyLoudnessEnhancer();
                    mediaPlayer.start();
                    applySpeedToPlayer(ApolloAutoStore.getPlaybackSpeed(ApolloAutoMediaService.this));
                    isPlaying = true;
                    updatePlaybackState(PlaybackStateCompat.STATE_PLAYING);
                    startForegroundNotification();
                    handler.removeCallbacks(progressSaver);
                    handler.postDelayed(progressSaver, 3000);
                }
            } else if (!activeQueue.isEmpty()) {
                startItemAtIndex(currentIndex, 0);
            } else {
                loadDefaultQueueAndPlay();
            }
        }

        @Override
        public void onPause() {
            pausePlayback();
        }

        @Override
        public void onStop() {
            saveCurrentResumeCheckpoint();
            isPlaying = false;
            releasePlayer();
            updatePlaybackState(PlaybackStateCompat.STATE_STOPPED);
            stopForeground(true);
            stopSelf();
        }

        @Override
        public void onSkipToNext() {
            if (activeQueue.isEmpty()) return;
            saveCurrentResumeCheckpoint();
            int nextIdx = (currentIndex + 1) % activeQueue.size();
            startItemAtIndex(nextIdx, -1);
        }

        @Override
        public void onSkipToPrevious() {
            if (activeQueue.isEmpty()) return;
            if (mediaPlayer != null && isPrepared) {
                try {
                    if (mediaPlayer.getCurrentPosition() > 4000) {
                        mediaPlayer.seekTo(0);
                        updatePlaybackState(isPlaying ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED);
                        return;
                    }
                } catch (Exception ignored) {
                }
            }
            saveCurrentResumeCheckpoint();
            int prevIdx = (currentIndex - 1 + activeQueue.size()) % activeQueue.size();
            startItemAtIndex(prevIdx, -1);
        }

        @Override
        public void onSeekTo(long posMs) {
            if (mediaPlayer != null && isPrepared) {
                try {
                    mediaPlayer.seekTo((int) Math.max(0, posMs));
                    PlayableItem cur = getCurrentItem();
                    if (cur != null && cur.autoResume) {
                        ApolloAutoStore.updateResumePosition(ApolloAutoMediaService.this, cur.id, (int) (posMs / 1000));
                    }
                    updatePlaybackState(isPlaying ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED);
                } catch (Exception ignored) {
                }
            }
        }

        @Override
        public void onPlayFromMediaId(String mediaId, Bundle extras) {
            if (mediaId == null) return;
            saveCurrentResumeCheckpoint();

            if (mediaId.startsWith("PLTRACK:")) {
                String[] parts = mediaId.split(":");
                int plNum = parts.length > 1 ? parseIntSafe(parts[1], -1) : -1;
                int startIdx = parts.length > 2 ? parseIntSafe(parts[2], 0) : 0;
                loadPlaylistQueue(plNum, startIdx);
                return;
            }

            if (mediaId.startsWith("CH:")) {
                int lastColon = mediaId.lastIndexOf(':');
                if (lastColon > 3) {
                    String trackId = mediaId.substring(3, lastColon);
                    long chapterStartMs = parseIntSafe(mediaId.substring(lastColon + 1), 0) * 1000L;
                    PlayableItem item = resolveLocalTrackItem(trackId);
                    if (item != null) {
                        activeQueue.clear();
                        activeQueue.add(item);
                        startItemAtIndex(0, chapterStartMs);
                    }
                }
                return;
            }

            if (mediaId.startsWith("TRACK:")) {
                String trackId = mediaId.substring(6);
                PlayableItem item = resolveLocalTrackItem(trackId);
                if (item != null) {
                    activeQueue.clear();
                    if ("music".equals(getTrackCategory(trackId))) {
                        JSONArray tracks = ApolloAutoStore.getTracks(ApolloAutoMediaService.this);
                        int selectedIdx = 0;
                        for (int i = 0; i < tracks.length(); i++) {
                            JSONObject trk = tracks.optJSONObject(i);
                            if (trk != null && "music".equals(trk.optString("mediaCategory", "music"))) {
                                PlayableItem m = toPlayableFromTrackJson(trk);
                                if (m != null) {
                                    if (m.id.equals(trackId)) selectedIdx = activeQueue.size();
                                    activeQueue.add(m);
                                }
                            }
                        }
                        if (!activeQueue.isEmpty()) {
                            startItemAtIndex(selectedIdx, -1);
                            return;
                        }
                    }
                    activeQueue.add(item);
                    startItemAtIndex(0, -1);
                }
                return;
            }

            if (mediaId.startsWith("EP:")) {
                int lastColon = mediaId.lastIndexOf(':');
                if (lastColon > 3) {
                    String feedId = mediaId.substring(3, lastColon);
                    int epIdx = parseIntSafe(mediaId.substring(lastColon + 1), 0);
                    loadPodcastQueue(feedId, epIdx);
                }
                return;
            }

            if (mediaId.startsWith("RAD:")) {
                String stationId = mediaId.substring(4);
                loadRadioStation(stationId);
            }
        }

        @Override
        public void onPlayFromSearch(String query, Bundle extras) {
            String q = query == null ? "" : query.trim().toLowerCase(Locale.US);
            if (q.isEmpty()) {
                if (!activeQueue.isEmpty()) {
                    onPlay();
                } else {
                    loadDefaultQueueAndPlay();
                }
                return;
            }

            // Match "playlist N"
            if (q.contains("playlist")) {
                String digits = q.replaceAll("[^0-9]", "");
                if (!digits.isEmpty()) {
                    int plNum = parseIntSafe(digits, -1);
                    if (plNum > 0 && loadPlaylistQueue(plNum, 0)) return;
                }
                JSONArray playlists = ApolloAutoStore.getPlaylists(ApolloAutoMediaService.this);
                for (int i = 0; i < playlists.length(); i++) {
                    JSONObject pl = playlists.optJSONObject(i);
                    if (pl != null && pl.optString("name", "").toLowerCase(Locale.US).contains(q.replace("playlist", "").trim())) {
                        loadPlaylistQueue(pl.optInt("number", 1), 0);
                        return;
                    }
                }
            }

            // Match local tracks & audiobooks
            JSONArray tracks = ApolloAutoStore.getTracks(ApolloAutoMediaService.this);
            for (int i = 0; i < tracks.length(); i++) {
                JSONObject trk = tracks.optJSONObject(i);
                if (trk == null) continue;
                String hay = (trk.optString("title") + " " + trk.optString("artist") + " " + trk.optString("album") + " " + trk.optString("genre")).toLowerCase(Locale.US);
                if (hay.contains(q)) {
                    PlayableItem item = toPlayableFromTrackJson(trk);
                    if (item != null) {
                        activeQueue.clear();
                        activeQueue.add(item);
                        startItemAtIndex(0, -1);
                        return;
                    }
                }
            }

            // Match podcast episodes or shows
            JSONArray podcasts = ApolloAutoStore.getPodcasts(ApolloAutoMediaService.this);
            for (int i = 0; i < podcasts.length(); i++) {
                JSONObject feed = podcasts.optJSONObject(i);
                if (feed == null) continue;
                boolean feedMatched = feed.optString("title").toLowerCase(Locale.US).contains(q)
                    || feed.optString("author").toLowerCase(Locale.US).contains(q);
                JSONArray eps = feed.optJSONArray("episodes");
                if (eps == null || eps.length() == 0) continue;
                if (feedMatched) {
                    loadPodcastQueue(feed.optString("id"), 0);
                    return;
                }
                for (int e = 0; e < eps.length(); e++) {
                    JSONObject ep = eps.optJSONObject(e);
                    if (ep != null && ep.optString("title").toLowerCase(Locale.US).contains(q)) {
                        loadPodcastQueue(feed.optString("id"), e);
                        return;
                    }
                }
            }

            // Match radio stations
            JSONArray radio = ApolloAutoStore.getRadioStations(ApolloAutoMediaService.this);
            for (int i = 0; i < radio.length(); i++) {
                JSONObject st = radio.optJSONObject(i);
                if (st == null) continue;
                String hay = (st.optString("title") + " " + st.optString("genre")).toLowerCase(Locale.US);
                if (hay.contains(q)) {
                    loadRadioStation(st.optString("id"));
                    return;
                }
            }

            loadDefaultQueueAndPlay();
        }

        @Override
        public void onCustomAction(String action, Bundle extras) {
            PlayableItem cur = getCurrentItem();
            if (ACTION_REW_15.equals(action) && mediaPlayer != null && isPrepared && cur != null && !cur.isLive) {
                try {
                    int target = Math.max(0, mediaPlayer.getCurrentPosition() - 15000);
                    mediaPlayer.seekTo(target);
                    updatePlaybackState(isPlaying ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED);
                } catch (Exception ignored) {
                }
            } else if (ACTION_FWD_30.equals(action) && mediaPlayer != null && isPrepared && cur != null && !cur.isLive) {
                try {
                    int dur = mediaPlayer.getDuration();
                    int target = dur > 0
                        ? Math.min(dur, mediaPlayer.getCurrentPosition() + 30000)
                        : mediaPlayer.getCurrentPosition() + 30000;
                    mediaPlayer.seekTo(target);
                    updatePlaybackState(isPlaying ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED);
                } catch (Exception ignored) {
                }
            } else if (ACTION_SPEED.equals(action) && cur != null && !cur.isLive) {
                float curSpeed = ApolloAutoStore.getPlaybackSpeed(ApolloAutoMediaService.this);
                float nextSpeed = curSpeed < 1.1f ? 1.25f : curSpeed < 1.4f ? 1.5f : curSpeed < 1.9f ? 2.0f : curSpeed < 2.2f ? 0.75f : 1.0f;
                ApolloAutoStore.savePlaybackSpeed(ApolloAutoMediaService.this, nextSpeed);
                applySpeedToPlayer(nextSpeed);
                updatePlaybackState(isPlaying ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED);
            }
        }
    }

    private void loadDefaultQueueAndPlay() {
        JSONArray queueIds = ApolloAutoStore.getQueueIds(this);
        JSONArray tracks = ApolloAutoStore.getTracks(this);
        activeQueue.clear();
        for (int i = 0; i < queueIds.length(); i++) {
            JSONObject trk = findTrackJsonById(tracks, queueIds.optString(i));
            PlayableItem item = trk != null ? toPlayableFromTrackJson(trk) : null;
            if (item != null) activeQueue.add(item);
        }
        if (activeQueue.isEmpty()) {
            for (int i = 0; i < tracks.length(); i++) {
                PlayableItem item = toPlayableFromTrackJson(tracks.optJSONObject(i));
                if (item != null) activeQueue.add(item);
            }
        }
        if (!activeQueue.isEmpty()) {
            startItemAtIndex(0, -1);
        }
    }

    private boolean loadPlaylistQueue(int plNum, int startIdx) {
        JSONArray playlists = ApolloAutoStore.getPlaylists(this);
        JSONArray tracks = ApolloAutoStore.getTracks(this);
        for (int i = 0; i < playlists.length(); i++) {
            JSONObject pl = playlists.optJSONObject(i);
            if (pl == null || pl.optInt("number", -1) != plNum) continue;
            JSONArray ids = pl.optJSONArray("trackIds");
            if (ids == null || ids.length() == 0) return false;
            activeQueue.clear();
            for (int j = 0; j < ids.length(); j++) {
                JSONObject trk = findTrackJsonById(tracks, ids.optString(j));
                PlayableItem item = trk != null ? toPlayableFromTrackJson(trk) : null;
                if (item != null) activeQueue.add(item);
            }
            if (!activeQueue.isEmpty()) {
                int idx = Math.max(0, Math.min(startIdx, activeQueue.size() - 1));
                startItemAtIndex(idx, -1);
                return true;
            }
        }
        return false;
    }

    private void loadPodcastQueue(String feedId, int startIdx) {
        JSONArray podcasts = ApolloAutoStore.getPodcasts(this);
        for (int i = 0; i < podcasts.length(); i++) {
            JSONObject feed = podcasts.optJSONObject(i);
            if (feed == null || !feedId.equals(feed.optString("id"))) continue;
            JSONArray eps = feed.optJSONArray("episodes");
            if (eps == null) return;
            activeQueue.clear();
            for (int e = 0; e < eps.length(); e++) {
                JSONObject ep = eps.optJSONObject(e);
                if (ep == null) continue;
                String url = ep.optString("streamUrl");
                if (!ApolloAutoStore.isValidHttpUrl(url)) continue;
                PlayableItem item = new PlayableItem();
                item.id = ep.optString("id");
                item.title = ep.optString("title", "Episode");
                item.artist = ep.optString("artist", feed.optString("author"));
                item.album = ep.optString("album", feed.optString("title"));
                item.durationMs = Math.max(0, (long) ep.optDouble("durationSec", 0) * 1000L);
                item.streamUrl = url;
                item.isLive = false;
                item.autoResume = true;
                activeQueue.add(item);
            }
            if (!activeQueue.isEmpty()) {
                startItemAtIndex(Math.max(0, Math.min(startIdx, activeQueue.size() - 1)), -1);
            }
            return;
        }
    }

    private void loadRadioStation(String stationId) {
        JSONArray radio = ApolloAutoStore.getRadioStations(this);
        for (int i = 0; i < radio.length(); i++) {
            JSONObject st = radio.optJSONObject(i);
            if (st == null || !stationId.equals(st.optString("id"))) continue;
            String url = st.optString("streamUrl");
            if (!ApolloAutoStore.isValidHttpUrl(url)) return;
            PlayableItem item = new PlayableItem();
            item.id = stationId;
            item.title = st.optString("title", "Internet Radio");
            item.artist = st.optString("artist", "Live Stream");
            item.album = st.optString("genre", "Internet Radio");
            item.durationMs = 0;
            item.streamUrl = url;
            item.isLive = true;
            item.autoResume = false;
            activeQueue.clear();
            activeQueue.add(item);
            startItemAtIndex(0, 0);
            return;
        }
    }

    private void startItemAtIndex(int index, long explicitSeekMs) {
        if (activeQueue.isEmpty()) return;
        currentIndex = Math.max(0, Math.min(index, activeQueue.size() - 1));
        PlayableItem item = activeQueue.get(currentIndex);
        if (!requestFocus()) return;

        releasePlayer();
        isPrepared = false;
        pendingSeekMs = explicitSeekMs >= 0
            ? explicitSeekMs
            : (item.autoResume ? ApolloAutoStore.getResumePositionSec(this, item.id) * 1000L : 0L);

        updateMetadata(item);
        updatePlaybackState(PlaybackStateCompat.STATE_BUFFERING);

        mediaPlayer = new MediaPlayer();
        mediaPlayer.setAudioAttributes(
            new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(item.autoResume ? AudioAttributes.CONTENT_TYPE_SPEECH : AudioAttributes.CONTENT_TYPE_MUSIC)
                .build()
        );
        applyPreferredOutputDevice();

        mediaPlayer.setOnPreparedListener(mp -> {
            isPrepared = true;
            if (pendingSeekMs > 0 && !item.isLive) {
                try {
                    mp.seekTo((int) pendingSeekMs);
                } catch (Exception ignored) {
                }
            }
            try {
                mp.setVolume(1.0f, 1.0f);
            } catch (Exception ignored) {
            }
            applyLoudnessEnhancer();
            mp.start();
            float targetSpeed = item.isLive ? 1.0f : ApolloAutoStore.getPlaybackSpeed(ApolloAutoMediaService.this);
            if (Math.abs(targetSpeed - 1.0f) >= 0.01f) {
                applySpeedToPlayer(targetSpeed);
            }
            isPlaying = true;
            updateMetadata(item);
            updatePlaybackState(PlaybackStateCompat.STATE_PLAYING);
            startForegroundNotification();
            handler.removeCallbacks(progressSaver);
            handler.postDelayed(progressSaver, 3000);
        });

        mediaPlayer.setOnCompletionListener(mp -> {
            if (item.autoResume) {
                ApolloAutoStore.updateResumePosition(ApolloAutoMediaService.this, item.id, 0);
            }
            if (currentIndex + 1 < activeQueue.size()) {
                startItemAtIndex(currentIndex + 1, -1);
            } else {
                isPlaying = false;
                updatePlaybackState(PlaybackStateCompat.STATE_PAUSED);
                stopForeground(false);
            }
        });

        mediaPlayer.setOnErrorListener((mp, what, extra) -> {
            isPlaying = false;
            isPrepared = false;
            updatePlaybackState(PlaybackStateCompat.STATE_ERROR);
            return true;
        });

        try {
            if (item.localPath != null) {
                mediaPlayer.setDataSource(item.localPath);
                mediaPlayer.prepareAsync();
            } else if (item.streamUrl != null && ApolloAutoStore.isValidHttpUrl(item.streamUrl)) {
                Map<String, String> headers = new HashMap<>();
                headers.put("User-Agent", "ApolloMusicPlayer/1.0 (Android)");
                mediaPlayer.setDataSource(this, Uri.parse(item.streamUrl), headers);
                mediaPlayer.prepareAsync();
            }
        } catch (Exception e) {
            isPlaying = false;
            updatePlaybackState(PlaybackStateCompat.STATE_ERROR);
        }
    }

    private void pausePlayback() {
        saveCurrentResumeCheckpoint();
        handler.removeCallbacks(progressSaver);
        if (mediaPlayer != null && isPrepared) {
            try {
                if (mediaPlayer.isPlaying()) {
                    mediaPlayer.pause();
                }
            } catch (Exception ignored) {
            }
        }
        isPlaying = false;
        updatePlaybackState(PlaybackStateCompat.STATE_PAUSED);
        startForegroundNotification();
        stopForeground(false);
    }

    private void saveCurrentResumeCheckpoint() {
        PlayableItem cur = getCurrentItem();
        if (cur != null && cur.autoResume && !cur.isLive && mediaPlayer != null && isPrepared) {
            try {
                int posSec = mediaPlayer.getCurrentPosition() / 1000;
                if (posSec > 2) {
                    ApolloAutoStore.updateResumePosition(this, cur.id, posSec);
                }
            } catch (Exception ignored) {
            }
        }
    }

    private void applySpeedToPlayer(float speed) {
        if (mediaPlayer != null && isPrepared && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                PlaybackParams params = mediaPlayer.getPlaybackParams();
                params.setSpeed(Math.max(0.75f, Math.min(2.5f, speed)));
                mediaPlayer.setPlaybackParams(params);
            } catch (Exception ignored) {
            }
        }
    }

    private void applyPreferredOutputDevice() {
        if (mediaPlayer == null || audioManager == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            try {
                String routeId = ApolloAutoStore.getPreferredOutput(this);
                AudioDeviceInfo target = ApolloAutoPlugin.findOutputDevice(audioManager, routeId);
                mediaPlayer.setPreferredDevice(target);
            } catch (Exception ignored) {
            }
        }
    }

    private void applyLoudnessEnhancer() {
        if (mediaPlayer == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
            try {
                int db = ApolloAutoStore.getPreampDb(this);
                if (loudnessEnhancer == null) {
                    loudnessEnhancer = new LoudnessEnhancer(mediaPlayer.getAudioSessionId());
                }
                loudnessEnhancer.setTargetGain(db * 100);
                loudnessEnhancer.setEnabled(db > 0);
            } catch (Exception ignored) {
            }
        }
    }

    private void releasePlayer() {
        if (loudnessEnhancer != null) {
            try {
                loudnessEnhancer.release();
            } catch (Exception ignored) {
            }
            loudnessEnhancer = null;
        }
        if (mediaPlayer != null) {
            try {
                mediaPlayer.reset();
                mediaPlayer.release();
            } catch (Exception ignored) {
            }
            mediaPlayer = null;
        }
        isPrepared = false;
    }

    private boolean requestFocus() {
        if (audioManager == null) return true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (audioFocusRequest == null) {
                audioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                    .setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                        .build())
                    .setOnAudioFocusChangeListener(focusListener)
                    .build();
            }
            return audioManager.requestAudioFocus(audioFocusRequest) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        }
        return audioManager.requestAudioFocus(focusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
    }

    private PlayableItem getCurrentItem() {
        if (currentIndex >= 0 && currentIndex < activeQueue.size()) {
            return activeQueue.get(currentIndex);
        }
        return null;
    }

    private void updateMetadata(PlayableItem item) {
        long duration = item.durationMs;
        if (mediaPlayer != null && isPrepared && !item.isLive) {
            try {
                int mpDur = mediaPlayer.getDuration();
                if (mpDur > 0) duration = mpDur;
            } catch (Exception ignored) {
            }
        }
        MediaMetadataCompat.Builder mb = new MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_MEDIA_ID, item.id)
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, item.title)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, item.artist)
            .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, item.album);
        if (!item.isLive && duration > 0) {
            mb.putLong(MediaMetadataCompat.METADATA_KEY_DURATION, duration);
        }
        mediaSession.setMetadata(mb.build());
    }

    private void updatePlaybackState(int state) {
        currentState = state;
        long pos = 0;
        if (mediaPlayer != null && isPrepared) {
            try {
                pos = mediaPlayer.getCurrentPosition();
            } catch (Exception ignored) {
            }
        }
        PlayableItem cur = getCurrentItem();
        float speed = state == PlaybackStateCompat.STATE_PLAYING
            ? (cur != null && cur.isLive ? 1.0f : ApolloAutoStore.getPlaybackSpeed(this))
            : 0f;
        long actions = PlaybackStateCompat.ACTION_PLAY
            | PlaybackStateCompat.ACTION_PAUSE
            | PlaybackStateCompat.ACTION_PLAY_PAUSE
            | PlaybackStateCompat.ACTION_STOP
            | PlaybackStateCompat.ACTION_SKIP_TO_NEXT
            | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS
            | PlaybackStateCompat.ACTION_PLAY_FROM_MEDIA_ID
            | PlaybackStateCompat.ACTION_PLAY_FROM_SEARCH;

        if (cur != null && !cur.isLive) {
            actions |= PlaybackStateCompat.ACTION_SEEK_TO;
        }

        PlaybackStateCompat.Builder builder = new PlaybackStateCompat.Builder()
            .setActions(actions)
            .setState(state, pos, speed);

        if (cur != null && !cur.isLive) {
            builder.addCustomAction(new PlaybackStateCompat.CustomAction.Builder(ACTION_REW_15, "-15s", R.drawable.ic_auto_rew_15).build());
            builder.addCustomAction(new PlaybackStateCompat.CustomAction.Builder(ACTION_FWD_30, "+30s", R.drawable.ic_auto_fwd_30).build());
            String spdLabel = String.format(Locale.US, "%.2fx", ApolloAutoStore.getPlaybackSpeed(this)).replaceAll("0+$", "").replaceAll("\\\\.$", "") + "x";
            builder.addCustomAction(new PlaybackStateCompat.CustomAction.Builder(ACTION_SPEED, spdLabel, R.drawable.ic_auto_speed).build());
        }

        mediaSession.setPlaybackState(builder.build());
        mediaSession.setActive(state == PlaybackStateCompat.STATE_PLAYING || state == PlaybackStateCompat.STATE_BUFFERING);
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "ApolloMediaPlayback", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Audio and Android Auto playback controls");
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    private void startForegroundNotification() {
        PlayableItem cur = getCurrentItem();
        String title = cur != null ? cur.title : "ApolloMusicPlayer";
        String artist = cur != null ? cur.artist : "Ready";

        NotificationCompat.Builder nb = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(title)
            .setContentText(artist)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true)
            .addAction(android.R.drawable.ic_media_previous, "Previous", MediaButtonReceiver.buildMediaButtonPendingIntent(this, PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS))
            .addAction(
                isPlaying ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                isPlaying ? "Pause" : "Play",
                MediaButtonReceiver.buildMediaButtonPendingIntent(this, PlaybackStateCompat.ACTION_PLAY_PAUSE)
            )
            .addAction(android.R.drawable.ic_media_next, "Next", MediaButtonReceiver.buildMediaButtonPendingIntent(this, PlaybackStateCompat.ACTION_SKIP_TO_NEXT))
            .setStyle(new MediaStyle().setMediaSession(mediaSession.getSessionToken()).setShowActionsInCompactView(0, 1, 2));

        Notification notif = nb.build();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        } else {
            startForeground(NOTIF_ID, notif);
        }
    }

    private PlayableItem resolveLocalTrackItem(String trackId) {
        JSONObject trk = findTrackJsonById(ApolloAutoStore.getTracks(this), trackId);
        return trk != null ? toPlayableFromTrackJson(trk) : null;
    }

    private String getTrackCategory(String trackId) {
        JSONObject trk = findTrackJsonById(ApolloAutoStore.getTracks(this), trackId);
        return trk != null ? trk.optString("mediaCategory", "music") : "music";
    }

    private PlayableItem toPlayableFromTrackJson(@Nullable JSONObject trk) {
        if (trk == null) return null;
        String id = trk.optString("id");
        File file = ApolloAutoStore.findSyncedAudioFile(this, id);
        if (file == null || !file.exists()) return null;
        PlayableItem item = new PlayableItem();
        item.id = id;
        item.title = trk.optString("title", "Audio");
        item.artist = trk.optString("artist", "Unknown");
        item.album = trk.optString("album", "ApolloMusicPlayer");
        item.durationMs = Math.max(0, (long) trk.optDouble("durationSec", 0) * 1000L);
        item.localPath = file.getAbsolutePath();
        item.isLive = false;
        String cat = trk.optString("mediaCategory", "music");
        JSONArray ch = trk.optJSONArray("chapters");
        item.autoResume = "audiobook".equals(cat) || "podcast".equals(cat) || "M4B".equals(trk.optString("format")) || (ch != null && ch.length() > 0);
        return item;
    }

    private static JSONObject findTrackJsonById(JSONArray tracks, String id) {
        for (int i = 0; i < tracks.length(); i++) {
            JSONObject t = tracks.optJSONObject(i);
            if (t != null && id.equals(t.optString("id"))) return t;
        }
        return null;
    }

    private static int parseIntSafe(String s, int fallback) {
        try {
            return Integer.parseInt(s.trim());
        } catch (Exception e) {
            return fallback;
        }
    }

    private static String formatSec(int totalSec) {
        int safe = Math.max(0, totalSec);
        int h = safe / 3600;
        int m = (safe % 3600) / 60;
        int s = safe % 60;
        if (h > 0) return String.format(Locale.US, "%d:%02d:%02d", h, m, s);
        return String.format(Locale.US, "%d:%02d", m, s);
    }
}
`,
  'utf8'
);

// Write isolated ApolloDirectUsbPcmPlayer.java (Android 14+ setPreferredMixerAttributes bit-perfect USB-C DAC path)
fs.writeFileSync(
  path.join(packageJavaDir, 'ApolloDirectUsbPcmPlayer.java'),
  `package com.apollo.musicplayer;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioMixerAttributes;
import android.media.AudioTrack;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import java.io.File;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.List;

public final class ApolloDirectUsbPcmPlayer {
    public interface Listener {
        void onProgress(String trackId, double currentTimeSec, double durationSec);
        void onEnded(String trackId);
        void onError(String trackId, String reason);
    }

    public static final class CapabilityResult {
        public final boolean supported;
        public final boolean isAndroid14Plus;
        public final boolean usbConnected;
        public final String deviceLabel;
        public final String reason;

        CapabilityResult(boolean supported, boolean isAndroid14Plus, boolean usbConnected, String deviceLabel, String reason) {
            this.supported = supported;
            this.isAndroid14Plus = isAndroid14Plus;
            this.usbConnected = usbConnected;
            this.deviceLabel = deviceLabel;
            this.reason = reason;
        }
    }

    public static final class StartResult {
        public final boolean active;
        public final boolean fallbackRequired;
        public final int sampleRate;
        public final int bitDepth;
        public final String deviceLabel;
        public final String reason;

        StartResult(boolean active, boolean fallbackRequired, int sampleRate, int bitDepth, String deviceLabel, String reason) {
            this.active = active;
            this.fallbackRequired = fallbackRequired;
            this.sampleRate = sampleRate;
            this.bitDepth = bitDepth;
            this.deviceLabel = deviceLabel;
            this.reason = reason;
        }
    }

    private final Context appContext;
    private final AudioManager audioManager;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Listener listener;

    private Thread workerThread;
    private volatile boolean stopRequested = false;
    private volatile boolean paused = false;
    private volatile long pendingSeekUs = -1L;
    private volatile String activeTrackId = null;
    private volatile double seekBaseSec = 0.0;
    private volatile double trackDurationSec = 0.0;
    private volatile int activeSampleRate = 48000;
    private volatile AudioTrack currentAudioTrack = null;
    private volatile AudioAttributes activeMixerAttributesAudioAttrs = null;
    private volatile AudioDeviceInfo activeMixerUsbDevice = null;

    public ApolloDirectUsbPcmPlayer(Context context, Listener listener) {
        this.appContext = context.getApplicationContext();
        this.audioManager = (AudioManager) this.appContext.getSystemService(Context.AUDIO_SERVICE);
        this.listener = listener;
    }

    public CapabilityResult checkCapability() {
        boolean is14Plus = Build.VERSION.SDK_INT >= 34;
        AudioDeviceInfo usbDev = ApolloAutoPlugin.findOutputDevice(audioManager, "usb_c");
        boolean usbConnected = usbDev != null;
        String label = (usbDev != null && usbDev.getProductName() != null)
            ? usbDev.getProductName().toString()
            : "";

        if (!is14Plus) {
            return new CapabilityResult(false, false, usbConnected, label, "Requires Android 14+ for direct mixer bypass");
        }
        if (!usbConnected) {
            return new CapabilityResult(false, true, false, "", "No USB-C DAC connected");
        }
        if (audioManager == null) {
            return new CapabilityResult(false, true, true, label, "AudioManager unavailable");
        }

        try {
            List<AudioMixerAttributes> attrs = audioManager.getSupportedMixerAttributes(usbDev);
            if (attrs != null) {
                for (AudioMixerAttributes attr : attrs) {
                    if (attr.getMixerBehavior() == AudioMixerAttributes.MIXER_BEHAVIOR_BIT_PERFECT) {
                        return new CapabilityResult(true, true, true, label, "Bit-perfect USB-C mixer supported");
                    }
                }
            }
            return new CapabilityResult(false, true, true, label, "Connected USB-C DAC/HAL uses standard mixer");
        } catch (Throwable t) {
            return new CapabilityResult(false, true, true, label, "Bit-perfect mixer attributes unavailable");
        }
    }

    public synchronized StartResult start(final String trackId, final double startAtSec) {
        stopInternal(false);

        if (Build.VERSION.SDK_INT < 34) {
            return new StartResult(false, true, 0, 0, "", "Android 14+ required for Direct USB-C PCM");
        }
        if (audioManager == null) {
            return new StartResult(false, true, 0, 0, "", "AudioManager unavailable");
        }
        final AudioDeviceInfo usbDevice = ApolloAutoPlugin.findOutputDevice(audioManager, "usb_c");
        if (usbDevice == null) {
            return new StartResult(false, true, 0, 0, "", "No USB-C DAC connected");
        }
        final String deviceLabel = usbDevice.getProductName() != null ? usbDevice.getProductName().toString() : "USB-C DAC";

        final File audioFile = ApolloAutoStore.findSyncedAudioFile(appContext, trackId);
        if (audioFile == null || !audioFile.exists()) {
            return new StartResult(false, true, 0, 0, deviceLabel, "Local track is still syncing to native storage");
        }

        MediaExtractor probeExtractor = null;
        int audioTrackIdx = -1;
        MediaFormat srcFormat = null;
        try {
            probeExtractor = new MediaExtractor();
            probeExtractor.setDataSource(audioFile.getAbsolutePath());
            for (int i = 0; i < probeExtractor.getTrackCount(); i++) {
                MediaFormat fmt = probeExtractor.getTrackFormat(i);
                String mime = fmt.getString(MediaFormat.KEY_MIME);
                if (mime != null && mime.startsWith("audio/")) {
                    audioTrackIdx = i;
                    srcFormat = fmt;
                    break;
                }
            }
        } catch (Exception e) {
            if (probeExtractor != null) {
                try { probeExtractor.release(); } catch (Exception ignored) {}
            }
            return new StartResult(false, true, 0, 0, deviceLabel, "Unable to inspect audio container");
        }

        if (audioTrackIdx < 0 || srcFormat == null) {
            try { probeExtractor.release(); } catch (Exception ignored) {}
            return new StartResult(false, true, 0, 0, deviceLabel, "No decodable audio stream found");
        }

        final int sourceSampleRate = srcFormat.containsKey(MediaFormat.KEY_SAMPLE_RATE)
            ? srcFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE)
            : 44100;
        final int sourceChannels = srcFormat.containsKey(MediaFormat.KEY_CHANNEL_COUNT)
            ? srcFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
            : 2;
        final long durationUs = srcFormat.containsKey(MediaFormat.KEY_DURATION)
            ? srcFormat.getLong(MediaFormat.KEY_DURATION)
            : 0L;
        final double durSec = durationUs > 0 ? durationUs / 1_000_000.0 : 0.0;
        final int preferredPcmEncoding = srcFormat.containsKey(MediaFormat.KEY_PCM_ENCODING)
            ? srcFormat.getInteger(MediaFormat.KEY_PCM_ENCODING)
            : AudioFormat.ENCODING_PCM_16BIT;

        final AudioMixerAttributes chosenAttr = findBitPerfectMixerAttribute(usbDevice, sourceSampleRate, sourceChannels, preferredPcmEncoding);
        if (chosenAttr == null) {
            try { probeExtractor.release(); } catch (Exception ignored) {}
            return new StartResult(false, true, sourceSampleRate, encodingToBitDepth(preferredPcmEncoding), deviceLabel,
                "USB-C DAC does not advertise bit-perfect " + sourceSampleRate + " Hz");
        }

        final AudioAttributes playbackAttrs = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_MEDIA)
            .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
            .build();

        boolean preferredApplied = false;
        try {
            preferredApplied = audioManager.setPreferredMixerAttributes(playbackAttrs, usbDevice, chosenAttr);
        } catch (Throwable ignored) {
            preferredApplied = false;
        }
        if (!preferredApplied) {
            try { probeExtractor.release(); } catch (Exception ignored) {}
            return new StartResult(false, true, sourceSampleRate, encodingToBitDepth(chosenAttr.getFormat().getEncoding()), deviceLabel,
                "Device HAL declined bit-perfect mixer request");
        }

        final AudioFormat targetFormat = chosenAttr.getFormat();
        final int targetSampleRate = targetFormat.getSampleRate();
        final int targetEncoding = targetFormat.getEncoding();
        final int targetChannels = targetFormat.getChannelCount() > 0 ? targetFormat.getChannelCount() : sourceChannels;
        final int targetChannelMask = targetFormat.getChannelMask() != AudioFormat.CHANNEL_INVALID
            ? targetFormat.getChannelMask()
            : (targetChannels == 1 ? AudioFormat.CHANNEL_OUT_MONO : AudioFormat.CHANNEL_OUT_STEREO);

        int minBuf = AudioTrack.getMinBufferSize(targetSampleRate, targetChannelMask, targetEncoding);
        if (minBuf <= 0) {
            clearPreferredMixerQuietly(playbackAttrs, usbDevice);
            try { probeExtractor.release(); } catch (Exception ignored) {}
            return new StartResult(false, true, targetSampleRate, encodingToBitDepth(targetEncoding), deviceLabel,
                "Invalid AudioTrack buffer size for DAC format");
        }

        final AudioTrack audioTrack;
        try {
            AudioFormat trackFormat = new AudioFormat.Builder()
                .setSampleRate(targetSampleRate)
                .setEncoding(targetEncoding)
                .setChannelMask(targetChannelMask)
                .build();
            audioTrack = new AudioTrack.Builder()
                .setAudioAttributes(playbackAttrs)
                .setAudioFormat(trackFormat)
                .setBufferSizeInBytes(Math.max(minBuf * 4, 32768))
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build();
            audioTrack.setPreferredDevice(usbDevice);
        } catch (Throwable t) {
            clearPreferredMixerQuietly(playbackAttrs, usbDevice);
            try { probeExtractor.release(); } catch (Exception ignored) {}
            return new StartResult(false, true, targetSampleRate, encodingToBitDepth(targetEncoding), deviceLabel,
                "Failed to open bit-perfect AudioTrack");
        }

        final MediaExtractor extractor = probeExtractor;
        final int selectedTrack = audioTrackIdx;
        final MediaFormat inputFormat = srcFormat;

        activeMixerAttributesAudioAttrs = playbackAttrs;
        activeMixerUsbDevice = usbDevice;
        currentAudioTrack = audioTrack;
        activeTrackId = trackId;
        activeSampleRate = targetSampleRate;
        trackDurationSec = durSec;
        seekBaseSec = Math.max(0.0, startAtSec);
        stopRequested = false;
        paused = false;
        pendingSeekUs = startAtSec > 0.0 ? (long) (startAtSec * 1_000_000.0) : -1L;

        workerThread = new Thread(() -> runDecodeLoop(
            trackId,
            extractor,
            selectedTrack,
            inputFormat,
            audioTrack,
            playbackAttrs,
            usbDevice,
            targetSampleRate,
            targetEncoding,
            targetChannels,
            durSec
        ), "ApolloDirectUsbPcm");
        workerThread.start();

        return new StartResult(
            true,
            false,
            targetSampleRate,
            encodingToBitDepth(targetEncoding),
            deviceLabel,
            "Direct USB-C Bit-Perfect PCM active"
        );
    }

    public synchronized void pause() {
        paused = true;
        AudioTrack at = currentAudioTrack;
        if (at != null) {
            try {
                if (at.getPlayState() == AudioTrack.PLAYSTATE_PLAYING) {
                    at.pause();
                }
            } catch (Exception ignored) {}
        }
    }

    public synchronized void resume() {
        paused = false;
        AudioTrack at = currentAudioTrack;
        if (at != null) {
            try {
                if (at.getPlayState() != AudioTrack.PLAYSTATE_PLAYING) {
                    at.play();
                }
            } catch (Exception ignored) {}
        }
    }

    public synchronized void seek(double sec) {
        if (activeTrackId == null) return;
        double clamped = Math.max(0.0, trackDurationSec > 0 ? Math.min(trackDurationSec, sec) : sec);
        pendingSeekUs = (long) (clamped * 1_000_000.0);
        seekBaseSec = clamped;
    }

    public synchronized void stop() {
        stopInternal(true);
    }

    private void stopInternal(boolean joinThread) {
        stopRequested = true;
        paused = false;
        Thread t = workerThread;
        workerThread = null;
        if (t != null) {
            t.interrupt();
            if (joinThread) {
                try { t.join(600); } catch (InterruptedException ignored) {}
            }
        }
        AudioTrack at = currentAudioTrack;
        currentAudioTrack = null;
        if (at != null) {
            try { at.pause(); } catch (Exception ignored) {}
            try { at.flush(); } catch (Exception ignored) {}
            try { at.release(); } catch (Exception ignored) {}
        }
        clearPreferredMixerQuietly(activeMixerAttributesAudioAttrs, activeMixerUsbDevice);
        activeMixerAttributesAudioAttrs = null;
        activeMixerUsbDevice = null;
        activeTrackId = null;
    }

    private AudioMixerAttributes findBitPerfectMixerAttribute(
        AudioDeviceInfo usbDevice,
        int sampleRate,
        int channelCount,
        int preferredEncoding
    ) {
        if (Build.VERSION.SDK_INT < 34 || audioManager == null) return null;
        List<AudioMixerAttributes> attrs;
        try {
            attrs = audioManager.getSupportedMixerAttributes(usbDevice);
        } catch (Throwable t) {
            return null;
        }
        if (attrs == null || attrs.isEmpty()) return null;

        AudioMixerAttributes best = null;
        int bestScore = -1;
        for (AudioMixerAttributes attr : attrs) {
            if (attr.getMixerBehavior() != AudioMixerAttributes.MIXER_BEHAVIOR_BIT_PERFECT) continue;
            AudioFormat fmt = attr.getFormat();
            if (fmt == null || fmt.getSampleRate() != sampleRate) continue;
            int enc = fmt.getEncoding();
            if (enc != AudioFormat.ENCODING_PCM_16BIT
                && enc != AudioFormat.ENCODING_PCM_24BIT_PACKED
                && enc != AudioFormat.ENCODING_PCM_32BIT
                && enc != AudioFormat.ENCODING_PCM_FLOAT) {
                continue;
            }
            int score = 10;
            if (fmt.getChannelCount() == channelCount) score += 20;
            if (enc == preferredEncoding) score += 30;
            else if (enc == AudioFormat.ENCODING_PCM_24BIT_PACKED || enc == AudioFormat.ENCODING_PCM_32BIT) score += 15;
            if (score > bestScore) {
                bestScore = score;
                best = attr;
            }
        }
        return best;
    }

    private void runDecodeLoop(
        String trackId,
        MediaExtractor extractor,
        int trackIdx,
        MediaFormat inputFormat,
        AudioTrack audioTrack,
        AudioAttributes playbackAttrs,
        AudioDeviceInfo usbDevice,
        int targetSampleRate,
        int targetEncoding,
        int targetChannels,
        double durSec
    ) {
        MediaCodec codec = null;
        boolean completedNaturally = false;
        try {
            extractor.selectTrack(trackIdx);
            String mime = inputFormat.getString(MediaFormat.KEY_MIME);
            codec = MediaCodec.createDecoderByType(mime);
            codec.configure(inputFormat, null, null, 0);
            codec.start();

            if (pendingSeekUs >= 0) {
                extractor.seekTo(pendingSeekUs, MediaExtractor.SEEK_TO_CLOSEST_SYNC);
                long actualUs = extractor.getSampleTime();
                seekBaseSec = actualUs >= 0 ? actualUs / 1_000_000.0 : (pendingSeekUs / 1_000_000.0);
                pendingSeekUs = -1L;
            }

            audioTrack.play();

            int decodedEncoding = inputFormat.containsKey(MediaFormat.KEY_PCM_ENCODING)
                ? inputFormat.getInteger(MediaFormat.KEY_PCM_ENCODING)
                : AudioFormat.ENCODING_PCM_16BIT;
            int decodedChannels = inputFormat.containsKey(MediaFormat.KEY_CHANNEL_COUNT)
                ? inputFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
                : targetChannels;

            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            boolean sawInputEOS = false;
            boolean sawOutputEOS = false;
            long lastProgressEmitMs = 0L;

            while (!stopRequested && !sawOutputEOS) {
                if (paused) {
                    try { Thread.sleep(40); } catch (InterruptedException ignored) {}
                    continue;
                }

                long reqSeek = pendingSeekUs;
                if (reqSeek >= 0) {
                    pendingSeekUs = -1L;
                    try {
                        audioTrack.pause();
                        audioTrack.flush();
                        codec.flush();
                        extractor.seekTo(reqSeek, MediaExtractor.SEEK_TO_CLOSEST_SYNC);
                        long actualUs = extractor.getSampleTime();
                        seekBaseSec = actualUs >= 0 ? actualUs / 1_000_000.0 : (reqSeek / 1_000_000.0);
                        sawInputEOS = false;
                        sawOutputEOS = false;
                        audioTrack.play();
                    } catch (Exception ignored) {}
                }

                if (!sawInputEOS) {
                    int inIdx = codec.dequeueInputBuffer(10000);
                    if (inIdx >= 0) {
                        ByteBuffer inBuf = codec.getInputBuffer(inIdx);
                        int sampleSize = inBuf != null ? extractor.readSampleData(inBuf, 0) : -1;
                        if (sampleSize < 0) {
                            codec.queueInputBuffer(inIdx, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            sawInputEOS = true;
                        } else {
                            long ptsUs = extractor.getSampleTime();
                            codec.queueInputBuffer(inIdx, 0, sampleSize, ptsUs, 0);
                            extractor.advance();
                        }
                    }
                }

                int outIdx = codec.dequeueOutputBuffer(info, 10000);
                if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    MediaFormat outFmt = codec.getOutputFormat();
                    if (outFmt.containsKey(MediaFormat.KEY_PCM_ENCODING)) {
                        decodedEncoding = outFmt.getInteger(MediaFormat.KEY_PCM_ENCODING);
                    }
                    if (outFmt.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
                        decodedChannels = outFmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                    }
                } else if (outIdx >= 0) {
                    ByteBuffer outBuf = codec.getOutputBuffer(outIdx);
                    if (outBuf != null && info.size > 0 && !stopRequested) {
                        outBuf.position(info.offset);
                        outBuf.limit(info.offset + info.size);
                        byte[] raw = new byte[info.size];
                        outBuf.get(raw);
                        byte[] pcmToWrite = convertPcmContainerIfNeeded(raw, decodedEncoding, targetEncoding, decodedChannels, targetChannels);
                        int written = audioTrack.write(pcmToWrite, 0, pcmToWrite.length, AudioTrack.WRITE_BLOCKING);
                        if (written < 0) {
                            emitError(trackId, "USB-C AudioTrack write interrupted");
                            break;
                        }
                    }
                    codec.releaseOutputBuffer(outIdx, false);
                    if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                        sawOutputEOS = true;
                        completedNaturally = true;
                    }
                }

                long now = System.currentTimeMillis();
                if (now - lastProgressEmitMs >= 250L) {
                    lastProgressEmitMs = now;
                    double headSec = (audioTrack.getPlaybackHeadPosition() & 0xFFFFFFFFL) / (double) Math.max(1, targetSampleRate);
                    double pos = seekBaseSec + headSec;
                    if (durSec > 0) pos = Math.min(durSec, pos);
                    emitProgress(trackId, pos, durSec);
                }
            }
        } catch (Throwable t) {
            if (!stopRequested) {
                emitError(trackId, t.getMessage() != null ? t.getMessage() : "Direct USB-C PCM playback error");
            }
        } finally {
            if (codec != null) {
                try { codec.stop(); } catch (Exception ignored) {}
                try { codec.release(); } catch (Exception ignored) {}
            }
            try { extractor.release(); } catch (Exception ignored) {}
            try { audioTrack.stop(); } catch (Exception ignored) {}
            try { audioTrack.release(); } catch (Exception ignored) {}
            clearPreferredMixerQuietly(playbackAttrs, usbDevice);
            if (currentAudioTrack == audioTrack) {
                currentAudioTrack = null;
                activeMixerAttributesAudioAttrs = null;
                activeMixerUsbDevice = null;
                activeTrackId = null;
            }
            if (completedNaturally && !stopRequested) {
                emitEnded(trackId);
            }
        }
    }

    private void clearPreferredMixerQuietly(AudioAttributes attrs, AudioDeviceInfo dev) {
        if (Build.VERSION.SDK_INT >= 34 && audioManager != null && attrs != null && dev != null) {
            try {
                audioManager.clearPreferredMixerAttributes(attrs, dev);
            } catch (Throwable ignored) {}
        }
    }

    private void emitProgress(String trackId, double cur, double dur) {
        if (listener == null) return;
        mainHandler.post(() -> listener.onProgress(trackId, cur, dur));
    }

    private void emitEnded(String trackId) {
        if (listener == null) return;
        mainHandler.post(() -> listener.onEnded(trackId));
    }

    private void emitError(String trackId, String reason) {
        if (listener == null) return;
        mainHandler.post(() -> listener.onError(trackId, reason));
    }

    private static int encodingToBitDepth(int encoding) {
        if (encoding == AudioFormat.ENCODING_PCM_24BIT_PACKED) return 24;
        if (encoding == AudioFormat.ENCODING_PCM_32BIT || encoding == AudioFormat.ENCODING_PCM_FLOAT) return 32;
        return 16;
    }

    /**
     * Converts PCM sample bit-container width without resampling the sample rate.
     */
    private static byte[] convertPcmContainerIfNeeded(
        byte[] src,
        int srcEncoding,
        int dstEncoding,
        int srcChannels,
        int dstChannels
    ) {
        if (srcEncoding == dstEncoding && srcChannels == dstChannels) {
            return src;
        }
        int srcBytesPerSample = bytesPerSample(srcEncoding);
        int dstBytesPerSample = bytesPerSample(dstEncoding);
        int srcFrameBytes = Math.max(1, srcChannels * srcBytesPerSample);
        int frameCount = src.length / srcFrameBytes;
        byte[] dst = new byte[frameCount * dstChannels * dstBytesPerSample];

        ByteBuffer in = ByteBuffer.wrap(src).order(ByteOrder.LITTLE_ENDIAN);
        ByteBuffer out = ByteBuffer.wrap(dst).order(ByteOrder.LITTLE_ENDIAN);

        for (int f = 0; f < frameCount; f++) {
            for (int ch = 0; ch < dstChannels; ch++) {
                int useCh = Math.min(ch, Math.max(0, srcChannels - 1));
                int srcPos = f * srcFrameBytes + useCh * srcBytesPerSample;
                int sample32 = readSampleAsInt32(in, srcPos, srcEncoding);
                writeInt32AsSample(out, sample32, dstEncoding);
            }
        }
        return dst;
    }

    private static int bytesPerSample(int encoding) {
        if (encoding == AudioFormat.ENCODING_PCM_24BIT_PACKED) return 3;
        if (encoding == AudioFormat.ENCODING_PCM_32BIT || encoding == AudioFormat.ENCODING_PCM_FLOAT) return 4;
        return 2;
    }

    private static int readSampleAsInt32(ByteBuffer in, int pos, int encoding) {
        if (pos < 0 || pos + bytesPerSample(encoding) > in.limit()) return 0;
        if (encoding == AudioFormat.ENCODING_PCM_16BIT) {
            return ((int) in.getShort(pos)) << 16;
        }
        if (encoding == AudioFormat.ENCODING_PCM_24BIT_PACKED) {
            int b0 = in.get(pos) & 0xFF;
            int b1 = in.get(pos + 1) & 0xFF;
            int b2 = in.get(pos + 2);
            return (b2 << 24) | (b1 << 16) | (b0 << 8);
        }
        if (encoding == AudioFormat.ENCODING_PCM_32BIT) {
            return in.getInt(pos);
        }
        if (encoding == AudioFormat.ENCODING_PCM_FLOAT) {
            float fv = Math.max(-1.0f, Math.min(1.0f, in.getFloat(pos)));
            return (int) (fv * 2147483647.0f);
        }
        return 0;
    }

    private static void writeInt32AsSample(ByteBuffer out, int s32, int encoding) {
        if (encoding == AudioFormat.ENCODING_PCM_16BIT) {
            out.putShort((short) (s32 >> 16));
        } else if (encoding == AudioFormat.ENCODING_PCM_24BIT_PACKED) {
            out.put((byte) ((s32 >> 8) & 0xFF));
            out.put((byte) ((s32 >> 16) & 0xFF));
            out.put((byte) ((s32 >> 24) & 0xFF));
        } else if (encoding == AudioFormat.ENCODING_PCM_32BIT) {
            out.putInt(s32);
        } else if (encoding == AudioFormat.ENCODING_PCM_FLOAT) {
            out.putFloat(s32 / 2147483648.0f);
        }
    }
}
`,
  'utf8'
);

// Write isolated ApolloDirectUsbPlugin.java
fs.writeFileSync(
  path.join(packageJavaDir, 'ApolloDirectUsbPlugin.java'),
  `package com.apollo.musicplayer;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "ApolloDirectUsb")
public class ApolloDirectUsbPlugin extends Plugin implements ApolloDirectUsbPcmPlayer.Listener {
    private ApolloDirectUsbPcmPlayer player;

    @Override
    public void load() {
        player = new ApolloDirectUsbPcmPlayer(getContext(), this);
    }

    @Override
    protected void handleOnDestroy() {
        if (player != null) {
            player.stop();
        }
    }

    @PluginMethod
    public void getCapability(PluginCall call) {
        ApolloDirectUsbPcmPlayer.CapabilityResult cap = player.checkCapability();
        JSObject ret = new JSObject();
        ret.put("supported", cap.supported);
        ret.put("isAndroid14Plus", cap.isAndroid14Plus);
        ret.put("usbConnected", cap.usbConnected);
        ret.put("deviceLabel", cap.deviceLabel);
        ret.put("reason", cap.reason);
        call.resolve(ret);
    }

    @PluginMethod
    public void play(PluginCall call) {
        String trackId = call.getString("trackId", "");
        double startAtSec = call.getDouble("startAtSec", 0.0);
        if (trackId == null || trackId.isEmpty()) {
            JSObject ret = new JSObject();
            ret.put("active", false);
            ret.put("fallbackRequired", true);
            ret.put("reason", "Missing trackId");
            call.resolve(ret);
            return;
        }
        ApolloDirectUsbPcmPlayer.StartResult res = player.start(trackId, startAtSec);
        JSObject ret = new JSObject();
        ret.put("active", res.active);
        ret.put("fallbackRequired", res.fallbackRequired);
        ret.put("sampleRate", res.sampleRate);
        ret.put("bitDepth", res.bitDepth);
        ret.put("deviceLabel", res.deviceLabel);
        ret.put("reason", res.reason);
        call.resolve(ret);
    }

    @PluginMethod
    public void pause(PluginCall call) {
        if (player != null) player.pause();
        call.resolve();
    }

    @PluginMethod
    public void resume(PluginCall call) {
        if (player != null) player.resume();
        call.resolve();
    }

    @PluginMethod
    public void seek(PluginCall call) {
        double sec = call.getDouble("sec", 0.0);
        if (player != null) player.seek(sec);
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        if (player != null) player.stop();
        call.resolve();
    }

    @Override
    public void onProgress(String trackId, double currentTimeSec, double durationSec) {
        JSObject data = new JSObject();
        data.put("trackId", trackId);
        data.put("currentTimeSec", currentTimeSec);
        data.put("durationSec", durationSec);
        notifyListeners("directUsbProgress", data);
    }

    @Override
    public void onEnded(String trackId) {
        JSObject data = new JSObject();
        data.put("trackId", trackId);
        notifyListeners("directUsbEnded", data);
    }

    @Override
    public void onError(String trackId, String reason) {
        JSObject data = new JSObject();
        data.put("trackId", trackId);
        data.put("reason", reason);
        notifyListeners("directUsbError", data);
    }
}
`,
  'utf8'
);

// Patch MainActivity.java so WebView styles dark SystemBars & registers ApolloAutoPlugin + ApolloDirectUsbPlugin
if (mainActivityPath) {
  let javaSrc = fs.readFileSync(mainActivityPath, 'utf8');
  if (!javaSrc.includes('ApolloAutoPlugin')) {
    javaSrc = javaSrc
      .replace(
        'import androidx.activity.EdgeToEdge;',
        `import android.graphics.Color;
import androidx.activity.EdgeToEdge;
import androidx.activity.SystemBarStyle;`
      )
      .replace(
        /super\.onCreate\(savedInstanceState\);\s*EdgeToEdge\.enable\(this\);/m,
        `registerPlugin(ApolloAutoPlugin.class);
        registerPlugin(ApolloDirectUsbPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(
            this,
            SystemBarStyle.dark(Color.parseColor("#0B0C0E")),
            SystemBarStyle.dark(Color.parseColor("#0B0C0E"))
        );`
      );
    fs.writeFileSync(mainActivityPath, javaSrc, 'utf8');
    console.log('Configured MainActivity dark SystemBars & registered ApolloAutoPlugin + ApolloDirectUsbPlugin.');
  } else if (!javaSrc.includes('ApolloDirectUsbPlugin')) {
    javaSrc = javaSrc.replace(
      'registerPlugin(ApolloAutoPlugin.class);',
      'registerPlugin(ApolloAutoPlugin.class);\n        registerPlugin(ApolloDirectUsbPlugin.class);'
    );
    fs.writeFileSync(mainActivityPath, javaSrc, 'utf8');
    console.log('Registered ApolloDirectUsbPlugin in MainActivity.');
  }
}

// Copy custom ApolloMusicPlayer launcher icons & replace all Capacitor splash assets
const iconsSrcDir = path.resolve(root, 'resources/android');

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

  const bgPath = path.join(resDir, 'values/ic_launcher_background.xml');
  fs.mkdirSync(path.dirname(bgPath), { recursive: true });
  fs.writeFileSync(
    bgPath,
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#FFFFFF</color>\n</resources>\n`,
    'utf8'
  );

  const templateVectorFg = path.join(resDir, 'drawable-v24/ic_launcher_foreground.xml');
  if (fs.existsSync(templateVectorFg)) {
    fs.unlinkSync(templateVectorFg);
  }

  for (const entry of fs.readdirSync(resDir, { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name.startsWith('drawable')) {
      const candidateSplashPng = path.join(resDir, entry.name, 'splash.png');
      if (fs.existsSync(candidateSplashPng)) {
        fs.unlinkSync(candidateSplashPng);
      }
    }
  }

  const playStoreLogo = path.join(iconsSrcDir, 'play-store-512.png');
  if (fs.existsSync(playStoreLogo)) {
    const splashIconDest = path.join(resDir, 'drawable-xxxhdpi/apollo_splash_icon.png');
    fs.mkdirSync(path.dirname(splashIconDest), { recursive: true });
    fs.copyFileSync(playStoreLogo, splashIconDest);

    const splashXmlDest = path.join(resDir, 'drawable/splash.xml');
    fs.mkdirSync(path.dirname(splashXmlDest), { recursive: true });
    fs.writeFileSync(
      splashXmlDest,
      `<?xml version="1.0" encoding="utf-8"?>\n<layer-list xmlns:android="http://schemas.android.com/apk/res/android">\n    <item>\n        <shape android:shape="rectangle">\n            <solid android:color="#0B0C0E" />\n        </shape>\n    </item>\n    <item android:gravity="center">\n        <bitmap\n            android:gravity="center"\n            android:src="@drawable/apollo_splash_icon" />\n    </item>\n</layer-list>\n`,
      'utf8'
    );
  }

  const stylesPath = path.join(resDir, 'values/styles.xml');
  if (fs.existsSync(stylesPath)) {
    let stylesXml = fs.readFileSync(stylesPath, 'utf8');
    if (!stylesXml.includes('android:windowBackground')) {
      stylesXml = stylesXml.replace(
        '<item name="android:background">@null</item>',
        `<item name="android:background">@null</item>\n        <item name="android:windowBackground">#0B0C0E</item>`
      );
      fs.writeFileSync(stylesPath, stylesXml, 'utf8');
    }
  }

  console.log(`Installed ${copiedCount} custom ApolloMusicPlayer Android launcher icon & splash assets.`);
}
