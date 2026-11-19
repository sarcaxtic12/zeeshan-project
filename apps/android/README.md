# Meridian Android App

Capacitor 6 native Android wrapper for **Meridian** (`com.meridian.research`).
Target platform is **Android only** (API 22+ / target & compile SDK 34).

---

## Architecture & Native Polish

- **Capacitor Config (`capacitor.config.ts`)**: `appId: 'com.meridian.research'`, `appName: 'Meridian'`, `webDir: '../web/dist'`, `server.androidScheme: 'https'`, explicit Android plugin allowlist (`@capacitor/app`, `@capacitor/haptics`, `@capacitor/network`, `@capacitor/push-notifications`, `@capacitor/status-bar`).
- **Edge-to-Edge & Material 3 DayNight**: `MainActivity.kt` enables `enableEdgeToEdge()` and `WindowCompat.setDecorFitsSystemWindows(window, false)` with system-bar + IME inset handling. `res/values/styles.xml` and `res/values-night/styles.xml` extend `Theme.Material3.DayNight.NoActionBar` with transparent status/navigation bars and light/dark bar icon polarity, synced dynamically via `syncNativeStatusBar` in `apps/web/src/lib/native.ts`.
- **Predictive Back Gesture**: `android:enableOnBackInvokedCallback="true"` in `AndroidManifest.xml` combined with Capacitor `App.addListener('backButton', ...)` in `apps/web/src/lib/native.ts`.
- **Network Security**: `res/xml/network_security_config.xml` enforces HTTPS for all external origins while permitting cleartext HTTP exclusively to `10.0.2.2`, `localhost`, and `127.0.0.1` for local emulator development.
- **Push Notifications (FCM)**: Declares `android.permission.POST_NOTIFICATIONS` for Android 13+ and conditional `com.google.gms.google-services` plugin application in `android/app/build.gradle`.
- **Adaptive & Monochrome Icons**: Custom Meridian vector foreground, monochrome Material You icon (`mipmap-anydpi-v33`), notification status icon (`ic_stat_meridian`), and legacy mipmap PNGs (`mdpi`–`xxxhdpi`).

---

## Prerequisites

- **Node.js >= 22** (verified on Node `26.13.1`) and **npm >= 10**
- **JDK 17** (Eclipse Temurin / OpenJDK 17)
- **Android Studio** (or Android SDK Command-Line Tools with Platform 34 & Build-Tools 34.x) and `ANDROID_HOME` configured

> **Note on local builds:** Local APK/AAB compilation requires the Android SDK (`ANDROID_HOME` is not installed on the original build host). The GitHub Actions workflow in `.github/workflows/ci.yml` (`android-ci` job) installs JDK 17 + Android SDK and builds the debug APK artifact (`meridian-android-debug-apk`) automatically on CI.

---

## Syncing Web Assets

Whenever `packages/shared` or `apps/web` changes, rebuild the web bundle and sync it into `apps/android/android/app/src/main/assets/public`:

```bash
# From the repository root (rebuilds @meridian/shared, @meridian/web, and runs cap sync android)
npm run android:sync
```

Or run the web build and Capacitor sync explicitly:

```bash
npm run build -w @meridian/web && npm run android:sync
```

Or directly inside `apps/android`:

```bash
cd apps/android
npx cap sync android
```

---

## Building Debug APK & Release AAB

### Debug APK

```bash
cd apps/android/android
./gradlew assembleDebug
```

On Windows PowerShell/CMD:

```powershell
cd apps\android\android
.\gradlew.bat assembleDebug
```

The generated APK is written to:
`apps/android/android/app/build/outputs/apk/debug/app-debug.apk`

### Release AAB (Google Play Bundle)

1. Generate or configure your Android upload keystore (keep `.keystore` / `.jks` files outside git; both extensions are gitignored).
2. Configure `signingConfigs.release` in `apps/android/android/app/build.gradle` (or use Android Studio **Build → Generate Signed Bundle / APK**).
3. Run:

```bash
cd apps/android/android
./gradlew bundleRelease
```

The generated bundle is written to:
`apps/android/android/app/build/outputs/bundle/release/app-release.aab`

To open the native project in Android Studio:

```bash
npm run android:open
```

---

## Configuring Firebase Cloud Messaging (FCM)

1. In the **Firebase Console**, add an Android app with package name `com.meridian.research`.
2. Download `google-services.json` and place it at:
   `apps/android/android/app/google-services.json`
   *(See `apps/android/android/app/google-services.json.example` for the expected structure. Real `google-services.json` files are gitignored.)*
3. `apps/android/android/app/build.gradle` checks `if (file('google-services.json').exists())` before applying `com.google.gms.google-services`, so debug and CI Gradle builds succeed cleanly both with and without Firebase credentials.
4. Configure the backend server `.env` with `FCM_SERVER_KEY` (never embed server credentials inside the APK).

---

## Connecting to the Backend API

- **Android Emulator (local development):** Native Android defaults to `http://10.0.2.2:4000` (see `apps/web/src/lib/api.ts`), which maps to `localhost:4000` on your host machine and is explicitly allowed in `res/xml/network_security_config.xml`.
- **Physical Device / Production HTTPS:**
  - Either open **Settings → Backend Endpoint (Android / Custom)** inside the Meridian Android app and enter your HTTPS backend URL (e.g., `https://api.your-domain.com`), **or**
  - Build `@meridian/web` with `VITE_API_BASE_URL=https://api.your-domain.com` before running `npm run android:sync`.
