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
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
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

// Add Android Auto automotive_app_desc metadata & MediaBrowserServiceCompat service
if (!manifest.includes('com.google.android.gms.car.application')) {
  const autoManifestBlock = `
        <meta-data
            android:name="com.google.android.gms.car.application"
            android:resource="@xml/automotive_app_desc" />
        <meta-data
            android:name="com.google.android.gms.car.notification.SmallIcon"
            android:resource="@mipmap/ic_launcher" />

        <service
            android:name="com.apollo.musicplayer.ApolloAutoMediaService"
            android:exported="true"
            android:foregroundServiceType="mediaPlayback">
            <intent-filter>
                <action android:name="android.media.browse.MediaBrowserService" />
            </intent-filter>
        </service>
`;
  manifest = manifest.replace('</application>', `${autoManifestBlock}    </application>`);
  console.log('Added Android Auto metadata and ApolloAutoMediaService to AndroidManifest.xml.');
}

fs.writeFileSync(manifestPath, manifest, 'utf8');

// Create res/xml/automotive_app_desc.xml required by Android Auto
const resDir = path.join(androidRoot, 'app/src/main/res');
const autoDescPath = path.join(resDir, 'xml/automotive_app_desc.xml');
fs.mkdirSync(path.dirname(autoDescPath), { recursive: true });
fs.writeFileSync(
  autoDescPath,
  `<?xml version="1.0" encoding="utf-8"?>
<automotiveApp>
    <uses name="media" />
</automotiveApp>
`,
  'utf8'
);

// Add androidx.media dependency in app/build.gradle for MediaBrowserServiceCompat & MediaSessionCompat
const appBuildGradlePath = path.join(androidRoot, 'app/build.gradle');
if (fs.existsSync(appBuildGradlePath)) {
  let gradleSrc = fs.readFileSync(appBuildGradlePath, 'utf8');
  if (!gradleSrc.includes('androidx.media:media:')) {
    gradleSrc = gradleSrc.replace(
      'dependencies {',
      `dependencies {\n    implementation "androidx.media:media:1.7.0"`
    );
    fs.writeFileSync(appBuildGradlePath, gradleSrc, 'utf8');
    console.log('Added androidx.media:media:1.7.0 to android/app/build.gradle.');
  }
}

// Ensure R8/ProGuard keeps ApolloAutoPlugin & ApolloAutoMediaService in release builds
const proguardPath = path.join(androidRoot, 'app/proguard-rules.pro');
if (fs.existsSync(proguardPath)) {
  let proguardSrc = fs.readFileSync(proguardPath, 'utf8');
  if (!proguardSrc.includes('com.apollo.musicplayer.**')) {
    proguardSrc += `
# Keep ApolloMusicPlayer Capacitor plugin & Android Auto MediaBrowserService
-keep class com.apollo.musicplayer.** { *; }
-keepclassmembers class com.apollo.musicplayer.** { *; }
`;
    fs.writeFileSync(proguardPath, proguardSrc, 'utf8');
    console.log('Added ProGuard keep rules for Apollo Auto native classes.');
  }
}

// Write native Android Auto Java sources into com.apollo.musicplayer
const javaDir = path.join(androidRoot, 'app/src/main/java');
const apolloJavaDir = path.join(javaDir, 'com/apollo/musicplayer');
fs.mkdirSync(apolloJavaDir, { recursive: true });

const apolloAutoStoreJava = `package com.apollo.musicplayer;

import android.content.Context;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;

public final class ApolloAutoStore {
    private static final Object LOCK = new Object();

    public static final class TrackItem {
        public final String id;
        public final String title;
        public final String artist;
        public final String album;
        public final String genre;
        public final String format;
        public final long durationSec;
        public final String fileName;

        public TrackItem(
            String id,
            String title,
            String artist,
            String album,
            String genre,
            String format,
            long durationSec,
            String fileName
        ) {
            this.id = id;
            this.title = title;
            this.artist = artist;
            this.album = album;
            this.genre = genre;
            this.format = format;
            this.durationSec = durationSec;
            this.fileName = fileName;
        }
    }

    public static final class PlaylistItem {
        public final int number;
        public final String name;
        public final List<String> trackIds;

        public PlaylistItem(int number, String name, List<String> trackIds) {
            this.number = number;
            this.name = name;
            this.trackIds = trackIds;
        }
    }

    public static final class CatalogData {
        public final List<TrackItem> tracks = new ArrayList<>();
        public final Map<String, TrackItem> trackMap = new HashMap<>();
        public final List<PlaylistItem> playlists = new ArrayList<>();
        public final List<String> queueIds = new ArrayList<>();
    }

    private ApolloAutoStore() {}

    private static File getBaseDir(Context context) {
        File dir = new File(context.getFilesDir(), "apollo_auto");
        if (!dir.exists()) {
            dir.mkdirs();
        }
        return dir;
    }

    private static File getAudioDir(Context context) {
        File dir = new File(getBaseDir(context), "audio");
        if (!dir.exists()) {
            dir.mkdirs();
        }
        return dir;
    }

    private static File getIndexFile(Context context) {
        return new File(getBaseDir(context), "files_index.json");
    }

    private static File getCatalogFile(Context context) {
        return new File(getBaseDir(context), "catalog.json");
    }

    private static String sanitizeExtension(String fileName) {
        if (fileName == null) return ".audio";
        int dot = fileName.lastIndexOf('.');
        if (dot < 0 || dot == fileName.length() - 1) return ".audio";
        String ext = fileName.substring(dot).replaceAll("[^a-zA-Z0-9.]", "").toLowerCase();
        return ext.length() > 1 ? ext : ".audio";
    }

    private static String buildSafeFileName(String trackId, String originalName) {
        String safeId = trackId.replaceAll("[^a-zA-Z0-9_-]", "_");
        return safeId + sanitizeExtension(originalName);
    }

    private static String readUtf8File(File file) {
        if (!file.exists()) return "";
        try (FileInputStream fis = new FileInputStream(file);
             ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int len;
            while ((len = fis.read(buf)) != -1) {
                bos.write(buf, 0, len);
            }
            return new String(bos.toByteArray(), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return "";
        }
    }

    private static void writeUtf8File(File file, String content) throws Exception {
        try (FileOutputStream fos = new FileOutputStream(file, false)) {
            fos.write(content.getBytes(StandardCharsets.UTF_8));
            fos.flush();
        }
    }

    private static JSONObject loadIndexLocked(Context context) {
        String raw = readUtf8File(getIndexFile(context));
        if (raw.isEmpty()) return new JSONObject();
        try {
            return new JSONObject(raw);
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    private static void saveIndexLocked(Context context, JSONObject index) throws Exception {
        writeUtf8File(getIndexFile(context), index.toString());
    }

    public static void beginTrackSync(Context context, String trackId, String originalFileName) throws Exception {
        synchronized (LOCK) {
            JSONObject index = loadIndexLocked(context);
            String existingName = index.optString(trackId, "");
            if (!existingName.isEmpty()) {
                File oldFile = new File(getAudioDir(context), existingName);
                if (oldFile.exists()) {
                    oldFile.delete();
                }
            }
            String storedName = buildSafeFileName(trackId, originalFileName);
            File target = new File(getAudioDir(context), storedName);
            try (FileOutputStream fos = new FileOutputStream(target, false)) {
                fos.flush();
            }
            index.put(trackId, storedName);
            saveIndexLocked(context, index);
        }
    }

    public static void appendTrackChunk(Context context, String trackId, String originalFileName, byte[] bytes) throws Exception {
        synchronized (LOCK) {
            JSONObject index = loadIndexLocked(context);
            String storedName = index.optString(trackId, "");
            if (storedName.isEmpty()) {
                storedName = buildSafeFileName(trackId, originalFileName);
                index.put(trackId, storedName);
                saveIndexLocked(context, index);
            }
            File target = new File(getAudioDir(context), storedName);
            try (FileOutputStream fos = new FileOutputStream(target, true)) {
                fos.write(bytes);
                fos.flush();
            }
        }
    }

    public static void deleteTrackFile(Context context, String trackId) throws Exception {
        synchronized (LOCK) {
            JSONObject index = loadIndexLocked(context);
            String storedName = index.optString(trackId, "");
            if (!storedName.isEmpty()) {
                File target = new File(getAudioDir(context), storedName);
                if (target.exists()) {
                    target.delete();
                }
                index.remove(trackId);
                saveIndexLocked(context, index);
            }
        }
    }

    public static List<String> getSyncedTrackIds(Context context) {
        synchronized (LOCK) {
            List<String> ids = new ArrayList<>();
            JSONObject index = loadIndexLocked(context);
            Iterator<String> keys = index.keys();
            File audioDir = getAudioDir(context);
            while (keys.hasNext()) {
                String id = keys.next();
                String storedName = index.optString(id, "");
                if (!storedName.isEmpty()) {
                    File f = new File(audioDir, storedName);
                    if (f.exists() && f.length() > 0) {
                        ids.add(id);
                    }
                }
            }
            return ids;
        }
    }

    public static File getAudioFileForTrack(Context context, String trackId) {
        synchronized (LOCK) {
            JSONObject index = loadIndexLocked(context);
            String storedName = index.optString(trackId, "");
            if (storedName.isEmpty()) return null;
            File f = new File(getAudioDir(context), storedName);
            return (f.exists() && f.length() > 0) ? f : null;
        }
    }

    public static void saveCatalogJson(Context context, String catalogJson) throws Exception {
        synchronized (LOCK) {
            writeUtf8File(getCatalogFile(context), catalogJson != null ? catalogJson : "{}");
        }
    }

    public static CatalogData loadCatalog(Context context) {
        synchronized (LOCK) {
            CatalogData data = new CatalogData();
            String raw = readUtf8File(getCatalogFile(context));
            if (raw.isEmpty()) return data;
            try {
                JSONObject root = new JSONObject(raw);
                JSONArray tracksArr = root.optJSONArray("tracks");
                if (tracksArr != null) {
                    for (int i = 0; i < tracksArr.length(); i++) {
                        JSONObject o = tracksArr.optJSONObject(i);
                        if (o == null) continue;
                        String id = o.optString("id", "");
                        if (id.isEmpty()) continue;
                        if (getAudioFileForTrack(context, id) == null) continue;
                        TrackItem item = new TrackItem(
                            id,
                            o.optString("title", "Unknown Track"),
                            o.optString("artist", "Unknown Artist"),
                            o.optString("album", "Device Library"),
                            o.optString("genre", "Audio"),
                            o.optString("format", "AUDIO"),
                            o.optLong("durationSec", 0L),
                            o.optString("fileName", "")
                        );
                        data.tracks.add(item);
                        data.trackMap.put(id, item);
                    }
                }

                JSONArray playlistsArr = root.optJSONArray("playlists");
                if (playlistsArr != null) {
                    for (int i = 0; i < playlistsArr.length(); i++) {
                        JSONObject p = playlistsArr.optJSONObject(i);
                        if (p == null) continue;
                        int number = p.optInt("number", i + 1);
                        String name = p.optString("name", "Playlist " + number);
                        JSONArray tidArr = p.optJSONArray("trackIds");
                        List<String> tids = new ArrayList<>();
                        if (tidArr != null) {
                            for (int j = 0; j < tidArr.length(); j++) {
                                String tid = tidArr.optString(j, "");
                                if (!tid.isEmpty() && data.trackMap.containsKey(tid)) {
                                    tids.add(tid);
                                }
                            }
                        }
                        if (!tids.isEmpty()) {
                            data.playlists.add(new PlaylistItem(number, name, tids));
                        }
                    }
                }

                JSONArray queueArr = root.optJSONArray("queueIds");
                if (queueArr != null) {
                    for (int i = 0; i < queueArr.length(); i++) {
                        String tid = queueArr.optString(i, "");
                        if (!tid.isEmpty() && data.trackMap.containsKey(tid)) {
                            data.queueIds.add(tid);
                        }
                    }
                }
            } catch (Exception ignored) {
                // ignore malformed catalog
            }
            return data;
        }
    }
}
`;

const apolloAutoPluginJava = `package com.apollo.musicplayer;

import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.ref.WeakReference;
import java.util.List;

@CapacitorPlugin(name = "ApolloAuto")
public class ApolloAutoPlugin extends Plugin {
    private static WeakReference<ApolloAutoPlugin> activePlugin = new WeakReference<>(null);

    @Override
    public void load() {
        super.load();
        activePlugin = new WeakReference<>(this);
    }

    @Override
    protected void handleOnDestroy() {
        ApolloAutoPlugin current = activePlugin.get();
        if (current == this) {
            activePlugin = new WeakReference<>(null);
        }
        super.handleOnDestroy();
    }

    public static void notifyConnectionChanged(boolean connected) {
        ApolloAutoPlugin plugin = activePlugin.get();
        if (plugin != null) {
            JSObject payload = new JSObject();
            payload.put("connected", connected);
            plugin.notifyListeners("androidAutoStateChange", payload, true);
        }
    }

    @PluginMethod
    public void beginTrackSync(PluginCall call) {
        String id = call.getString("id");
        String fileName = call.getString("fileName", id + ".audio");
        if (id == null || id.isEmpty()) {
            call.reject("Missing track id");
            return;
        }
        try {
            ApolloAutoStore.beginTrackSync(getContext(), id, fileName);
            call.resolve();
        } catch (Exception e) {
            call.reject("Failed to begin track sync", e);
        }
    }

    @PluginMethod
    public void appendTrackChunk(PluginCall call) {
        String id = call.getString("id");
        String fileName = call.getString("fileName", id + ".audio");
        String base64Chunk = call.getString("base64Chunk", "");
        if (id == null || id.isEmpty()) {
            call.reject("Missing track id");
            return;
        }
        try {
            byte[] decoded = Base64.decode(base64Chunk, Base64.DEFAULT);
            ApolloAutoStore.appendTrackChunk(getContext(), id, fileName, decoded);
            call.resolve();
        } catch (Exception e) {
            call.reject("Failed to append track chunk", e);
        }
    }

    @PluginMethod
    public void deleteTrackFile(PluginCall call) {
        String id = call.getString("id");
        if (id == null || id.isEmpty()) {
            call.resolve();
            return;
        }
        try {
            ApolloAutoStore.deleteTrackFile(getContext(), id);
            ApolloAutoMediaService.notifyCatalogUpdated(getContext());
            call.resolve();
        } catch (Exception e) {
            call.reject("Failed to delete track file", e);
        }
    }

    @PluginMethod
    public void syncCatalog(PluginCall call) {
        String catalogJson = call.getString("catalogJson", "{}");
        try {
            ApolloAutoStore.saveCatalogJson(getContext(), catalogJson);
            ApolloAutoMediaService.notifyCatalogUpdated(getContext());
            call.resolve();
        } catch (Exception e) {
            call.reject("Failed to sync Android Auto catalog", e);
        }
    }

    @PluginMethod
    public void getSyncedTrackIds(PluginCall call) {
        List<String> ids = ApolloAutoStore.getSyncedTrackIds(getContext());
        JSArray arr = new JSArray();
        for (String id : ids) {
            arr.put(id);
        }
        JSObject ret = new JSObject();
        ret.put("ids", arr);
        call.resolve(ret);
    }

    @PluginMethod
    public void getAndroidAutoStatus(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("connected", ApolloAutoMediaService.isAndroidAutoActive(getContext()));
        call.resolve(ret);
    }
}
`;

const apolloAutoMediaServiceJava = `package com.apollo.musicplayer;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.UiModeManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.content.res.Configuration;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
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
import java.io.File;
import java.lang.ref.WeakReference;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class ApolloAutoMediaService extends MediaBrowserServiceCompat {
    private static final String ROOT_ID = "__ROOT__";
    private static final String NODE_ALL_TRACKS = "__ALL_TRACKS__";
    private static final String NODE_PLAYLISTS = "__PLAYLISTS__";
    private static final String NODE_SPOTIFY_NOTICE = "__SPOTIFY_NOTICE__";
    private static final String NODE_EMPTY_INFO = "__EMPTY_INFO__";
    private static final String PLAYLIST_PREFIX = "__PLAYLIST_";
    private static final String CHANNEL_ID = "apollo_auto_playback";
    private static final int NOTIFICATION_ID = 4091;

    private static WeakReference<ApolloAutoMediaService> activeService = new WeakReference<>(null);
    private static volatile boolean autoClientConnected = false;

    private MediaSessionCompat mediaSession;
    private MediaPlayer mediaPlayer;
    private AudioManager audioManager;
    private AudioFocusRequest audioFocusRequest;
    private boolean noisyReceiverRegistered = false;
    private boolean isForeground = false;

    private final List<ApolloAutoStore.TrackItem> activeQueue = new ArrayList<>();
    private int currentQueueIndex = 0;

    private final BroadcastReceiver becomingNoisyReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (AudioManager.ACTION_AUDIO_BECOMING_NOISY.equals(intent.getAction())) {
                pausePlayback();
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
                } catch (Exception ignored) {}
            }
        } else if (focusChange == AudioManager.AUDIOFOCUS_GAIN) {
            if (mediaPlayer != null) {
                try {
                    mediaPlayer.setVolume(1.0f, 1.0f);
                } catch (Exception ignored) {}
            }
        }
    };

    public static void notifyCatalogUpdated(Context context) {
        ApolloAutoMediaService svc = activeService.get();
        if (svc != null) {
            new Handler(Looper.getMainLooper()).post(() -> {
                svc.notifyChildrenChanged(ROOT_ID);
                svc.notifyChildrenChanged(NODE_ALL_TRACKS);
                svc.notifyChildrenChanged(NODE_PLAYLISTS);
                ApolloAutoStore.CatalogData catalog = ApolloAutoStore.loadCatalog(svc);
                for (ApolloAutoStore.PlaylistItem pl : catalog.playlists) {
                    svc.notifyChildrenChanged(PLAYLIST_PREFIX + pl.number);
                }
            });
        }
    }

    public static boolean isAndroidAutoActive(Context context) {
        boolean carUiMode = false;
        try {
            UiModeManager uiModeManager = (UiModeManager) context.getSystemService(Context.UI_MODE_SERVICE);
            if (uiModeManager != null) {
                carUiMode = uiModeManager.getCurrentModeType() == Configuration.UI_MODE_TYPE_CAR;
            }
        } catch (Exception ignored) {}
        return autoClientConnected || carUiMode;
    }

    private static void setAutoClientConnected(boolean connected) {
        if (autoClientConnected != connected) {
            autoClientConnected = connected;
            ApolloAutoPlugin.notifyConnectionChanged(connected);
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        activeService = new WeakReference<>(this);
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        createNotificationChannel();

        mediaSession = new MediaSessionCompat(this, "ApolloAutoMediaSession");
        setSessionToken(mediaSession.getSessionToken());
        mediaSession.setCallback(new SessionCallback());
        mediaSession.setActive(true);
        updatePlaybackState(PlaybackStateCompat.STATE_NONE, 0L, null);
    }

    @Override
    public IBinder onBind(Intent intent) {
        return super.onBind(intent);
    }

    @Override
    public boolean onUnbind(Intent intent) {
        setAutoClientConnected(false);
        return super.onUnbind(intent);
    }

    @Override
    public void onDestroy() {
        ApolloAutoMediaService current = activeService.get();
        if (current == this) {
            activeService = new WeakReference<>(null);
        }
        setAutoClientConnected(false);
        stopAndReleasePlayer();
        unregisterNoisyReceiver();
        abandonAudioFocus();
        if (mediaSession != null) {
            mediaSession.setActive(false);
            mediaSession.release();
        }
        super.onDestroy();
    }

    @Nullable
    @Override
    public BrowserRoot onGetRoot(@NonNull String clientPackageName, int clientUid, @Nullable Bundle rootHints) {
        if (clientPackageName.contains("gearhead")
            || clientPackageName.contains("automotive")
            || clientPackageName.contains("car")) {
            setAutoClientConnected(true);
        }
        return new BrowserRoot(ROOT_ID, null);
    }

    @Override
    public void onLoadChildren(@NonNull String parentId, @NonNull Result<List<MediaBrowserCompat.MediaItem>> result) {
        ApolloAutoStore.CatalogData catalog = ApolloAutoStore.loadCatalog(this);
        List<MediaBrowserCompat.MediaItem> items = new ArrayList<>();

        if (ROOT_ID.equals(parentId)) {
            MediaDescriptionCompat libraryNode = new MediaDescriptionCompat.Builder()
                .setMediaId(NODE_ALL_TRACKS)
                .setTitle("Device Audio Library")
                .setSubtitle(catalog.tracks.size() + " local tracks (FLAC, WAV, ALAC, MP3, AAC, OGG)")
                .build();
            items.add(new MediaBrowserCompat.MediaItem(libraryNode, MediaBrowserCompat.MediaItem.FLAG_BROWSABLE));

            MediaDescriptionCompat playlistsNode = new MediaDescriptionCompat.Builder()
                .setMediaId(NODE_PLAYLISTS)
                .setTitle("Saved Playlists")
                .setSubtitle(catalog.playlists.size() + " saved playlists")
                .build();
            items.add(new MediaBrowserCompat.MediaItem(playlistsNode, MediaBrowserCompat.MediaItem.FLAG_BROWSABLE));

            MediaDescriptionCompat spotifyNoticeNode = new MediaDescriptionCompat.Builder()
                .setMediaId(NODE_SPOTIFY_NOTICE)
                .setTitle("Spotify Streams Disabled in Android Auto")
                .setSubtitle("Spotify web streams are disabled in Android Auto. Play local tracks & saved playlists.")
                .build();
            items.add(new MediaBrowserCompat.MediaItem(spotifyNoticeNode, MediaBrowserCompat.MediaItem.FLAG_PLAYABLE));

            result.sendResult(items);
            return;
        }

        if (NODE_ALL_TRACKS.equals(parentId)) {
            if (catalog.tracks.isEmpty()) {
                MediaDescriptionCompat emptyNode = new MediaDescriptionCompat.Builder()
                    .setMediaId(NODE_EMPTY_INFO)
                    .setTitle("No Device Audio Tracks Synced Yet")
                    .setSubtitle("Open ApolloMusicPlayer on your phone to import audio files.")
                    .build();
                items.add(new MediaBrowserCompat.MediaItem(emptyNode, MediaBrowserCompat.MediaItem.FLAG_PLAYABLE));
            } else {
                for (ApolloAutoStore.TrackItem t : catalog.tracks) {
                    MediaDescriptionCompat desc = new MediaDescriptionCompat.Builder()
                        .setMediaId("ALL::" + t.id)
                        .setTitle(t.title)
                        .setSubtitle(t.artist + " • " + t.format)
                        .setDescription(t.album)
                        .build();
                    items.add(new MediaBrowserCompat.MediaItem(desc, MediaBrowserCompat.MediaItem.FLAG_PLAYABLE));
                }
            }
            result.sendResult(items);
            return;
        }

        if (NODE_PLAYLISTS.equals(parentId)) {
            if (catalog.playlists.isEmpty()) {
                MediaDescriptionCompat emptyPl = new MediaDescriptionCompat.Builder()
                    .setMediaId(NODE_EMPTY_INFO)
                    .setTitle("No Saved Playlists")
                    .setSubtitle("Save a playlist inside ApolloMusicPlayer on your phone.")
                    .build();
                items.add(new MediaBrowserCompat.MediaItem(emptyPl, MediaBrowserCompat.MediaItem.FLAG_PLAYABLE));
            } else {
                for (ApolloAutoStore.PlaylistItem pl : catalog.playlists) {
                    MediaDescriptionCompat plDesc = new MediaDescriptionCompat.Builder()
                        .setMediaId(PLAYLIST_PREFIX + pl.number)
                        .setTitle("Playlist " + pl.number + ": " + pl.name)
                        .setSubtitle(pl.trackIds.size() + " tracks")
                        .build();
                    items.add(new MediaBrowserCompat.MediaItem(plDesc, MediaBrowserCompat.MediaItem.FLAG_BROWSABLE));
                }
            }
            result.sendResult(items);
            return;
        }

        if (parentId.startsWith(PLAYLIST_PREFIX)) {
            int plNum = -1;
            try {
                plNum = Integer.parseInt(parentId.substring(PLAYLIST_PREFIX.length()));
            } catch (Exception ignored) {}
            for (ApolloAutoStore.PlaylistItem pl : catalog.playlists) {
                if (pl.number == plNum) {
                    for (int i = 0; i < pl.trackIds.size(); i++) {
                        ApolloAutoStore.TrackItem t = catalog.trackMap.get(pl.trackIds.get(i));
                        if (t == null) continue;
                        MediaDescriptionCompat desc = new MediaDescriptionCompat.Builder()
                            .setMediaId("PL_" + pl.number + "_" + i + "::" + t.id)
                            .setTitle(t.title)
                            .setSubtitle(t.artist + " • " + t.format)
                            .setDescription("Playlist " + pl.number)
                            .build();
                        items.add(new MediaBrowserCompat.MediaItem(desc, MediaBrowserCompat.MediaItem.FLAG_PLAYABLE));
                    }
                    break;
                }
            }
            result.sendResult(items);
            return;
        }

        result.sendResult(items);
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "ApolloMusicPlayer Auto Playback",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Local audio playback for Android Auto");
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.createNotificationChannel(channel);
            }
        }
    }

    private boolean requestAudioFocus() {
        if (audioManager == null) return true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build();
            audioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                .setAudioAttributes(attrs)
                .setOnAudioFocusChangeListener(focusListener)
                .build();
            return audioManager.requestAudioFocus(audioFocusRequest) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        }
        return audioManager.requestAudioFocus(focusListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN)
            == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
    }

    private void abandonAudioFocus() {
        if (audioManager == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && audioFocusRequest != null) {
            audioManager.abandonAudioFocusRequest(audioFocusRequest);
            audioFocusRequest = null;
        } else {
            audioManager.abandonAudioFocus(focusListener);
        }
    }

    private void registerNoisyReceiver() {
        if (!noisyReceiverRegistered) {
            IntentFilter filter = new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(becomingNoisyReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                registerReceiver(becomingNoisyReceiver, filter);
            }
            noisyReceiverRegistered = true;
        }
    }

    private void unregisterNoisyReceiver() {
        if (noisyReceiverRegistered) {
            try {
                unregisterReceiver(becomingNoisyReceiver);
            } catch (Exception ignored) {}
            noisyReceiverRegistered = false;
        }
    }

    private void stopAndReleasePlayer() {
        if (mediaPlayer != null) {
            try {
                if (mediaPlayer.isPlaying()) {
                    mediaPlayer.stop();
                }
            } catch (Exception ignored) {}
            try {
                mediaPlayer.reset();
                mediaPlayer.release();
            } catch (Exception ignored) {}
            mediaPlayer = null;
        }
    }

    private void publishQueue() {
        List<MediaSessionCompat.QueueItem> qItems = new ArrayList<>();
        for (int i = 0; i < activeQueue.size(); i++) {
            ApolloAutoStore.TrackItem t = activeQueue.get(i);
            MediaDescriptionCompat desc = new MediaDescriptionCompat.Builder()
                .setMediaId("ALL::" + t.id)
                .setTitle(t.title)
                .setSubtitle(t.artist)
                .build();
            qItems.add(new MediaSessionCompat.QueueItem(desc, i));
        }
        mediaSession.setQueue(qItems);
        mediaSession.setQueueTitle("ApolloMusicPlayer Queue");
    }

    private void playQueueIndex(int index) {
        if (activeQueue.isEmpty() || index < 0 || index >= activeQueue.size()) {
            updatePlaybackState(PlaybackStateCompat.STATE_ERROR, 0L, "No playable local tracks found.");
            return;
        }
        currentQueueIndex = index;
        ApolloAutoStore.TrackItem track = activeQueue.get(index);
        File audioFile = ApolloAutoStore.getAudioFileForTrack(this, track.id);
        if (audioFile == null || !audioFile.exists()) {
            updatePlaybackState(PlaybackStateCompat.STATE_ERROR, 0L, "Audio file unavailable on device.");
            return;
        }
        if (!requestAudioFocus()) {
            updatePlaybackState(PlaybackStateCompat.STATE_PAUSED, 0L, null);
            return;
        }

        stopAndReleasePlayer();
        try {
            mediaPlayer = new MediaPlayer();
            mediaPlayer.setAudioAttributes(
                new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build()
            );
            mediaPlayer.setWakeMode(getApplicationContext(), PowerManager.PARTIAL_WAKE_LOCK);
            mediaPlayer.setDataSource(audioFile.getAbsolutePath());
            mediaPlayer.setOnCompletionListener(mp -> {
                if (currentQueueIndex + 1 < activeQueue.size()) {
                    playQueueIndex(currentQueueIndex + 1);
                } else {
                    pausePlayback();
                    if (mediaPlayer != null) {
                        try {
                            mediaPlayer.seekTo(0);
                        } catch (Exception ignored) {}
                    }
                    updatePlaybackState(PlaybackStateCompat.STATE_PAUSED, 0L, null);
                }
            });
            mediaPlayer.setOnErrorListener((mp, what, extra) -> {
                updatePlaybackState(PlaybackStateCompat.STATE_ERROR, 0L, "Playback error for " + track.title);
                return true;
            });
            mediaPlayer.prepare();
            mediaPlayer.start();
            registerNoisyReceiver();
            updateMetadata(track, mediaPlayer.getDuration());
            updatePlaybackState(PlaybackStateCompat.STATE_PLAYING, 0L, null);
            promoteForeground(track, true);
        } catch (Exception e) {
            stopAndReleasePlayer();
            updatePlaybackState(PlaybackStateCompat.STATE_ERROR, 0L, "Unable to play " + track.title);
        }
    }

    private void resumePlayback() {
        if (mediaPlayer == null) {
            if (activeQueue.isEmpty()) {
                ApolloAutoStore.CatalogData catalog = ApolloAutoStore.loadCatalog(this);
                if (!catalog.queueIds.isEmpty()) {
                    for (String tid : catalog.queueIds) {
                        ApolloAutoStore.TrackItem item = catalog.trackMap.get(tid);
                        if (item != null) activeQueue.add(item);
                    }
                } else {
                    activeQueue.addAll(catalog.tracks);
                }
                publishQueue();
                currentQueueIndex = 0;
            }
            playQueueIndex(currentQueueIndex);
            return;
        }
        if (!requestAudioFocus()) return;
        try {
            mediaPlayer.start();
            registerNoisyReceiver();
            long pos = mediaPlayer.getCurrentPosition();
            updatePlaybackState(PlaybackStateCompat.STATE_PLAYING, pos, null);
            if (currentQueueIndex >= 0 && currentQueueIndex < activeQueue.size()) {
                promoteForeground(activeQueue.get(currentQueueIndex), true);
            }
        } catch (Exception ignored) {}
    }

    private void pausePlayback() {
        unregisterNoisyReceiver();
        long pos = 0L;
        if (mediaPlayer != null) {
            try {
                pos = mediaPlayer.getCurrentPosition();
                if (mediaPlayer.isPlaying()) {
                    mediaPlayer.pause();
                }
            } catch (Exception ignored) {}
        }
        updatePlaybackState(PlaybackStateCompat.STATE_PAUSED, pos, null);
        if (currentQueueIndex >= 0 && currentQueueIndex < activeQueue.size()) {
            promoteForeground(activeQueue.get(currentQueueIndex), false);
        }
        if (isForeground) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_DETACH);
            } else {
                stopForeground(false);
            }
            isForeground = false;
        }
    }

    private void updateMetadata(ApolloAutoStore.TrackItem track, long durationMs) {
        long finalDuration = durationMs > 0 ? durationMs : Math.max(0L, track.durationSec * 1000L);
        MediaMetadataCompat meta = new MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_MEDIA_ID, track.id)
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, track.title)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, track.artist)
            .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, track.album)
            .putString(MediaMetadataCompat.METADATA_KEY_GENRE, track.genre)
            .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, finalDuration)
            .build();
        mediaSession.setMetadata(meta);
    }

    private void updatePlaybackState(int state, long positionMs, @Nullable String errorMessage) {
        long actions = PlaybackStateCompat.ACTION_PLAY
            | PlaybackStateCompat.ACTION_PAUSE
            | PlaybackStateCompat.ACTION_PLAY_PAUSE
            | PlaybackStateCompat.ACTION_STOP
            | PlaybackStateCompat.ACTION_SKIP_TO_NEXT
            | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS
            | PlaybackStateCompat.ACTION_SEEK_TO
            | PlaybackStateCompat.ACTION_PLAY_FROM_MEDIA_ID
            | PlaybackStateCompat.ACTION_PLAY_FROM_SEARCH;

        PlaybackStateCompat.Builder builder = new PlaybackStateCompat.Builder()
            .setActions(actions)
            .setState(state, positionMs, state == PlaybackStateCompat.STATE_PLAYING ? 1.0f : 0f);
        if (errorMessage != null) {
            builder.setErrorMessage(PlaybackStateCompat.ERROR_CODE_NOT_SUPPORTED, errorMessage);
        }
        mediaSession.setPlaybackState(builder.build());
    }

    private void promoteForeground(ApolloAutoStore.TrackItem track, boolean playing) {
        int smallIcon = getApplicationInfo().icon != 0 ? getApplicationInfo().icon : android.R.drawable.ic_media_play;
        Intent launchIntent = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent contentIntent = launchIntent != null
            ? PendingIntent.getActivity(this, 0, launchIntent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT)
            : null;

        Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(track.title)
            .setContentText(track.artist + " • " + track.format)
            .setSmallIcon(smallIcon)
            .setContentIntent(contentIntent)
            .setOngoing(playing)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setStyle(new MediaStyle().setMediaSession(mediaSession.getSessionToken()))
            .build();

        if (playing) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
            isForeground = true;
        } else {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.notify(NOTIFICATION_ID, notification);
            }
        }
    }

    private final class SessionCallback extends MediaSessionCompat.Callback {
        @Override
        public void onPlay() {
            resumePlayback();
        }

        @Override
        public void onPause() {
            pausePlayback();
        }

        @Override
        public void onStop() {
            pausePlayback();
            stopAndReleasePlayer();
            abandonAudioFocus();
            updatePlaybackState(PlaybackStateCompat.STATE_STOPPED, 0L, null);
        }

        @Override
        public void onSkipToNext() {
            if (activeQueue.isEmpty()) return;
            playQueueIndex((currentQueueIndex + 1) % activeQueue.size());
        }

        @Override
        public void onSkipToPrevious() {
            if (activeQueue.isEmpty()) return;
            if (mediaPlayer != null) {
                try {
                    if (mediaPlayer.getCurrentPosition() > 4000) {
                        mediaPlayer.seekTo(0);
                        updatePlaybackState(
                            mediaPlayer.isPlaying() ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED,
                            0L,
                            null
                        );
                        return;
                    }
                } catch (Exception ignored) {}
            }
            playQueueIndex((currentQueueIndex - 1 + activeQueue.size()) % activeQueue.size());
        }

        @Override
        public void onSeekTo(long pos) {
            if (mediaPlayer != null) {
                try {
                    mediaPlayer.seekTo((int) Math.max(0L, pos));
                    updatePlaybackState(
                        mediaPlayer.isPlaying() ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED,
                        pos,
                        null
                    );
                } catch (Exception ignored) {}
            }
        }

        @Override
        public void onSkipToQueueItem(long id) {
            int idx = (int) id;
            if (idx >= 0 && idx < activeQueue.size()) {
                playQueueIndex(idx);
            }
        }

        @Override
        public void onPlayFromMediaId(String mediaId, Bundle extras) {
            if (mediaId == null || mediaId.isEmpty()) return;

            if (NODE_SPOTIFY_NOTICE.equals(mediaId)) {
                pausePlayback();
                updatePlaybackState(
                    PlaybackStateCompat.STATE_ERROR,
                    0L,
                    "Spotify Streams are disabled in Android Auto. Play local library tracks or saved playlists."
                );
                return;
            }

            if (NODE_EMPTY_INFO.equals(mediaId)) {
                pausePlayback();
                updatePlaybackState(
                    PlaybackStateCompat.STATE_ERROR,
                    0L,
                    "Open ApolloMusicPlayer on your phone to import audio tracks or save playlists."
                );
                return;
            }

            ApolloAutoStore.CatalogData catalog = ApolloAutoStore.loadCatalog(ApolloAutoMediaService.this);
            if (mediaId.startsWith("PL_")) {
                int sep = mediaId.indexOf("::");
                if (sep > 3) {
                    String prefix = mediaId.substring(3, sep);
                    String[] parts = prefix.split("_");
                    int plNum = -1;
                    int idxHint = 0;
                    try {
                        plNum = Integer.parseInt(parts[0]);
                        if (parts.length > 1) idxHint = Integer.parseInt(parts[1]);
                    } catch (Exception ignored) {}

                    for (ApolloAutoStore.PlaylistItem pl : catalog.playlists) {
                        if (pl.number == plNum) {
                            activeQueue.clear();
                            for (String tid : pl.trackIds) {
                                ApolloAutoStore.TrackItem item = catalog.trackMap.get(tid);
                                if (item != null) activeQueue.add(item);
                            }
                            publishQueue();
                            playQueueIndex(Math.max(0, Math.min(idxHint, activeQueue.size() - 1)));
                            return;
                        }
                    }
                }
            }

            String trackId = mediaId.contains("::") ? mediaId.substring(mediaId.indexOf("::") + 2) : mediaId;
            activeQueue.clear();
            activeQueue.addAll(catalog.tracks);
            publishQueue();
            for (int i = 0; i < activeQueue.size(); i++) {
                if (activeQueue.get(i).id.equals(trackId)) {
                    playQueueIndex(i);
                    return;
                }
            }
            updatePlaybackState(PlaybackStateCompat.STATE_ERROR, 0L, "Track not found in local Android Auto library.");
        }

        @Override
        public void onPlayFromSearch(String query, Bundle extras) {
            String normalized = query == null ? "" : query.trim().toLowerCase(Locale.US);
            if (normalized.contains("spotify")) {
                pausePlayback();
                updatePlaybackState(
                    PlaybackStateCompat.STATE_ERROR,
                    0L,
                    "Spotify Streams are disabled in Android Auto. Play local tracks or saved playlists instead."
                );
                return;
            }

            ApolloAutoStore.CatalogData catalog = ApolloAutoStore.loadCatalog(ApolloAutoMediaService.this);
            if (normalized.isEmpty()) {
                resumePlayback();
                return;
            }

            Matcher plMatcher = Pattern.compile("playlist\\\\s+(?:number\\\\s+)?(\\\\d+)").matcher(normalized);
            if (plMatcher.find()) {
                int num = Integer.parseInt(plMatcher.group(1));
                for (ApolloAutoStore.PlaylistItem pl : catalog.playlists) {
                    if (pl.number == num) {
                        activeQueue.clear();
                        for (String tid : pl.trackIds) {
                            ApolloAutoStore.TrackItem item = catalog.trackMap.get(tid);
                            if (item != null) activeQueue.add(item);
                        }
                        publishQueue();
                        playQueueIndex(0);
                        return;
                    }
                }
            }

            for (int i = 0; i < catalog.tracks.size(); i++) {
                ApolloAutoStore.TrackItem t = catalog.tracks.get(i);
                String hay = (t.title + " " + t.artist + " " + t.album + " " + t.genre).toLowerCase(Locale.US);
                if (hay.contains(normalized)) {
                    activeQueue.clear();
                    activeQueue.addAll(catalog.tracks);
                    publishQueue();
                    playQueueIndex(i);
                    return;
                }
            }

            updatePlaybackState(PlaybackStateCompat.STATE_ERROR, 0L, "No matching local track or playlist found.");
        }
    }
}
`;

fs.writeFileSync(path.join(apolloJavaDir, 'ApolloAutoStore.java'), apolloAutoStoreJava, 'utf8');
fs.writeFileSync(path.join(apolloJavaDir, 'ApolloAutoPlugin.java'), apolloAutoPluginJava, 'utf8');
fs.writeFileSync(
  path.join(apolloJavaDir, 'ApolloAutoMediaService.java'),
  apolloAutoMediaServiceJava,
  'utf8'
);
console.log('Generated ApolloAutoStore.java, ApolloAutoPlugin.java, and ApolloAutoMediaService.java.');

// Patch MainActivity.java so BridgeActivity registers ApolloAutoPlugin, styles SystemBars dark,
// and allows hands-free audio resume after voice "MIC OFF".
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

  if (!javaSrc.includes('import android.graphics.Color;')) {
    javaSrc = javaSrc.replace(
      'import androidx.activity.EdgeToEdge;',
      `import android.graphics.Color;\nimport androidx.activity.EdgeToEdge;\nimport androidx.activity.SystemBarStyle;`
    );
  }

  if (!javaSrc.includes('registerPlugin(ApolloAutoPlugin.class)')) {
    javaSrc = javaSrc.replace(
      'super.onCreate(savedInstanceState);',
      `registerPlugin(ApolloAutoPlugin.class);\n        super.onCreate(savedInstanceState);`
    );
  }

  if (!javaSrc.includes('setMediaPlaybackRequiresUserGesture')) {
    javaSrc = javaSrc.replace(
      /super\.onCreate\(savedInstanceState\);\s*EdgeToEdge\.enable\(this\);/m,
      `super.onCreate(savedInstanceState);
        EdgeToEdge.enable(
            this,
            SystemBarStyle.dark(Color.parseColor("#0B0C0E")),
            SystemBarStyle.dark(Color.parseColor("#0B0C0E"))
        );
        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().getSettings().setMediaPlaybackRequiresUserGesture(false);
        }`
    );
  }

  fs.writeFileSync(mainActivityPath, javaSrc, 'utf8');
  console.log('Configured MainActivity ApolloAutoPlugin registration, dark SystemBars & hands-free playback.');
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

  // Ensure adaptive icon background is pure white (#FFFFFF)
  const bgPath = path.join(resDir, 'values/ic_launcher_background.xml');
  fs.mkdirSync(path.dirname(bgPath), { recursive: true });
  fs.writeFileSync(
    bgPath,
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#FFFFFF</color>\n</resources>\n`,
    'utf8'
  );

  // Remove unused template vector foreground if present so nothing shows Capacitor default icon
  const templateVectorFg = path.join(resDir, 'drawable-v24/ic_launcher_foreground.xml');
  if (fs.existsSync(templateVectorFg)) {
    fs.unlinkSync(templateVectorFg);
  }

  // Remove all density-specific Capacitor splash.png files and replace with centered dark Apollo splash.xml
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

  // Ensure AppTheme.NoActionBar uses #0B0C0E windowBackground so insets match dark UI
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
