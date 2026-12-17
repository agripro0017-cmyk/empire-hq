import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.empirehq.app',
  appName: 'EMPIRE HQ',
  webDir: 'dist',
  bundledWebRuntime: false,
  // Online-first delivery: the installed Android shell loads the live Firebase
  // web app, so future web deployments appear without reinstalling the APK.
  server: {
    url: 'https://empire-hq-1069f.web.app',
    cleartext: false
  },
  // Explicitly trust the production host used by the remote Android WebView.
  allowNavigation: ['empire-hq-1069f.web.app'],
  android: {
    allowMixedContent: false
  }
};

export default config;
