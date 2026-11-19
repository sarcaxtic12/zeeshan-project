import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.meridian.research',
  appName: 'Meridian',
  webDir: '../web/dist',
  backgroundColor: '#090B0E',
  server: {
    androidScheme: 'https',
  },
  android: {
    backgroundColor: '#090B0E',
    includePlugins: [
      '@capacitor/app',
      '@capacitor/haptics',
      '@capacitor/network',
      '@capacitor/push-notifications',
      '@capacitor/status-bar',
    ],
  },
  plugins: {
    StatusBar: {
      overlaysWebView: true,
    },
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
  },
};

export default config;
