import type { ExpoConfig } from 'expo/config';

/**
 * Display name, Android package and site URL live here and nowhere else.
 * The package name and signing key become permanent with the first public APK
 * (they are what is registered under Android developer verification).
 */
const APP_NAME = 'Homesty';
const ANDROID_PACKAGE = 'app.homesty';
const SITE_URL = process.env.EXPO_PUBLIC_SITE_URL ?? 'https://www.homesty.app';
const VERSION = '0.1.3';
const VERSION_CODE = 4;
/**
 * Where this build is handed out. "play" = Google Play, which updates the app itself and does not
 * allow an app to ask for the right to install packages; anything else = the APK from our website.
 */
const STORE = process.env.EXPO_PUBLIC_STORE === 'play' ? 'play' : 'site';
/**
 * Over-the-air updates of the app's JavaScript (docs/06-distribution.md, "Updates over the air").
 * Only the website build gets them, and only when it is built with the certificate that checks
 * their signature: HOMESTY_UPDATES_CERT is that file, relative to this folder. The release workflow
 * makes it from the release key; CI makes one from a throw-away key. Without it (a local build, the
 * Google Play build) the app never accepts an update over the air and keeps the APK flow only.
 */
const UPDATES_CERT = STORE === 'site' ? process.env.HOMESTY_UPDATES_CERT : undefined;

const config: ExpoConfig = {
  name: APP_NAME,
  slug: 'homesty',
  scheme: 'homesty',
  version: VERSION,
  orientation: 'portrait',
  userInterfaceStyle: 'light',
  icon: './assets/icon.png',
  android: {
    package: ANDROID_PACKAGE,
    versionCode: VERSION_CODE,
    adaptiveIcon: {
      backgroundColor: '#0F766E',
      foregroundImage: './assets/android-icon-foreground.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    // REQUEST_INSTALL_PACKAGES: the in-app updater hands the verified APK to the system installer (website build only).
    permissions: [...(STORE === 'play' ? [] : ['REQUEST_INSTALL_PACKAGES']), 'USE_BIOMETRIC', 'USE_FINGERPRINT', 'CAMERA'],
    blockedPermissions: [
      ...(STORE === 'play' ? ['android.permission.REQUEST_INSTALL_PACKAGES'] : []),
      'android.permission.SYSTEM_ALERT_WINDOW', 'android.permission.RECORD_AUDIO', 'android.permission.READ_EXTERNAL_STORAGE', 'android.permission.WRITE_EXTERNAL_STORAGE'],
    allowBackup: false,
  },
  // A phone only ever gets JavaScript built for exactly its native code: the runtime version is a
  // hash of everything native (Expo SDK, native modules, permissions, config plugins), computed by
  // the build itself. A change there gives a new runtime version, and such a release needs a new APK.
  // fingerprint.config.js keeps the app version and `extra` out of it (they are JavaScript only).
  runtimeVersion: { policy: 'fingerprint' },
  updates: UPDATES_CERT
    ? {
        enabled: true,
        url: `${SITE_URL}/api/updates/manifest`,
        // Ask at every start, in the background: the app opens at once on the version it has, a newer
        // one is downloaded meanwhile and used from the next start (or at once from the card on Today).
        checkAutomatically: 'ON_LOAD',
        fallbackToCacheTimeout: 0,
        // Every update must carry a valid signature made with the release key; unsigned ones are refused.
        codeSigningCertificate: UPDATES_CERT,
        codeSigningMetadata: { keyid: 'main', alg: 'rsa-v1_5-sha256' },
        // The files come from GitHub releases, which serve whole files only.
        enableBsdiffPatchSupport: false,
      }
    : { enabled: false },
  web: { bundler: 'metro', output: 'single', favicon: './assets/favicon.png' },
  plugins: [
    'expo-router',
    ['expo-sqlite', { useSQLCipher: true }],
    'expo-secure-store',
    ['expo-local-authentication', { faceIDPermission: 'Unlock Homesty' }],
    ['expo-image-picker', { photosPermission: false, cameraPermission: 'Take a photo of a bill', microphonePermission: false }],
    [
      'expo-build-properties',
      {
        android: {
          minSdkVersion: 26,
          enableMinifyInReleaseBuilds: true,
          enableShrinkResourcesInReleaseBuilds: true,
          buildArchs: ['arm64-v8a', 'armeabi-v7a'],
          // Store native libraries compressed inside the APK. Without this the 64-bit APK is 36 MB;
          // the download stays under the 30 MB limit, at the cost of the libraries being unpacked on
          // the phone at install time. The JS bundle is left uncompressed so start-up stays fast on
          // 2 GB phones.
          useLegacyPackaging: true,
        },
      },
    ],
    // One APK per CPU type for the website download. A Play bundle must not be split here: Google Play does that itself.
    ...(STORE === 'play' ? [] : ['./plugins/withAbiSplits']),
  ],
  // The browser demo on the website lives under a sub-path (EXPO_PUBLIC_BASE_URL=/app); everything else at the root.
  experiments: { typedRoutes: false, ...(process.env.EXPO_PUBLIC_BASE_URL ? { baseUrl: process.env.EXPO_PUBLIC_BASE_URL } : {}) },
  extra: {
    siteUrl: SITE_URL,
    versionCode: VERSION_CODE,
    store: STORE,
    // Cloud plan. All public values; leave unset for a free-plan-only build.
    supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL ?? '',
    supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '',
    licencePublicKey: process.env.EXPO_PUBLIC_LICENCE_PUBLIC_KEY ?? '',
    inboundDomain: process.env.EXPO_PUBLIC_INBOUND_DOMAIN ?? '',
  },
};

export default config;
