import type { ExpoConfig } from 'expo/config';

const useEmulator = process.env.EXPO_PUBLIC_USE_EMULATOR === 'true';
const projectId = '79b445af-b6a7-456b-b1be-87cf25a20bd5';

const config: ExpoConfig = {
  name: 'COSP Guardia',
  slug: 'cosp-guardia',
  owner: 'cosp-guardia',
  version: '1.2.0',
  orientation: 'portrait',
  scheme: 'cosp-guardia',
  userInterfaceStyle: 'light',
  icon: './assets/icon.png',
  runtimeVersion: {
    policy: 'appVersion',
  },
  updates: {
    url: `https://u.expo.dev/${projectId}`,
    fallbackToCacheTimeout: 0,
    // Sin auto-fetch al boot: evita 2º arranque roto. Update solo manual.
    checkAutomatically: 'NEVER',
  },
  ios: {
    supportsTablet: true,
    bundleIdentifier: 'com.cosp.guardia',
    entitlements: {
      'com.apple.developer.usernotifications.time-sensitive': true,
    },
    infoPlist: {
      NSLocationWhenInUseUsageDescription:
        'COSP Guardia usa tu ubicación para validar la fichada en el puesto de trabajo.',
      NSCameraUsageDescription:
        'COSP Guardia usa la cámara para escanear QR de ronda y adjuntar certificados médicos.',
      NSPhotoLibraryUsageDescription:
        'COSP Guardia accede a tus fotos para adjuntar certificados a novedades de ausencia.',
    },
  },
  android: {
    package: 'com.cosp.guardia',
    googleServicesFile: process.env.GOOGLE_SERVICES_JSON ?? './google-services.json',
    permissions: [
      'ACCESS_COARSE_LOCATION',
      'ACCESS_FINE_LOCATION',
      'CAMERA',
      'POST_NOTIFICATIONS',
      'VIBRATE',
    ],
    blockedPermissions: [
      'android.permission.ACCESS_BACKGROUND_LOCATION',
      'android.permission.RECEIVE_BOOT_COMPLETED',
      'android.permission.RECORD_AUDIO',
      'android.permission.SYSTEM_ALERT_WINDOW',
    ],
    softwareKeyboardLayoutMode: 'resize',
    ...(useEmulator ? { usesCleartextTraffic: true } : {}),
    adaptiveIcon: {
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      backgroundColor: '#8B1A1A',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    intentFilters: [
      {
        action: 'VIEW',
        autoVerify: true,
        data: [
          {
            scheme: 'https',
            host: 'comtroldata.web.app',
            pathPrefix: '/empleado/activar',
          },
        ],
        category: ['BROWSABLE', 'DEFAULT'],
      },
    ],
  },
  androidNavigationBar: {
    backgroundColor: '#ffffff',
    barStyle: 'dark-content',
  },
  web: {
    bundler: 'metro',
    output: 'static',
    favicon: './assets/favicon.png',
    name: 'COSP Guardia',
    shortName: 'COSP',
    description: 'Portal del vigilador — turnos, fichada GPS y novedades.',
    themeColor: '#8B1A1A',
    backgroundColor: '#8B1A1A',
    display: 'standalone',
    lang: 'es-AR',
    startUrl: '/app/',
  },
  plugins: [
    'expo-router',
    'expo-asset',
    'expo-font',
    'expo-secure-store',
    'expo-updates',
    [
      'expo-location',
      {
        locationWhenInUsePermission:
          'COSP Guardia usa tu ubicación al aceptar una convocatoria para estimar la llegada. Si la negás, usamos el domicilio del legajo. También valida que estés en el puesto al fichar.',
        isAndroidBackgroundLocationEnabled: false,
        isIosBackgroundLocationEnabled: false,
      },
    ],
    [
      'expo-image-picker',
      {
        photosPermission:
          'COSP Guardia accede a tus fotos para adjuntar certificados a novedades de ausencia.',
        cameraPermission:
          'COSP Guardia usa la cámara para escanear QR de ronda y adjuntar certificados médicos.',
      },
    ],
    [
      'expo-camera',
      {
        cameraPermission:
          'COSP Guardia usa la cámara para escanear el QR de los puntos de ronda.',
        recordAudioAndroid: false,
        barcodeScannerEnabled: true,
      },
    ],
    [
      'expo-notifications',
      {
        icon: './assets/android-icon-monochrome.png',
        color: '#D32F2F',
        defaultChannel: 'default',
        sounds: ['./assets/sounds/alertas_turno.wav'],
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
    /** SPA bajo https://comtroldata.web.app/app/ */
    baseUrl: '/app',
  },
  extra: {
    eas: {
      projectId,
    },
    useEmulator: process.env.EXPO_PUBLIC_USE_EMULATOR === 'true',
    emulatorHost: process.env.EXPO_PUBLIC_FIREBASE_EMULATOR_HOST || '127.0.0.1',
    firebase: {
      apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY || '',
      authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN || '',
      projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID || '',
      storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET || '',
      messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || '',
      appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID || '',
    },
    vapidKey: process.env.EXPO_PUBLIC_FIREBASE_VAPID_KEY || '',
  },
};

export default config;
