import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.allinone.downloader',
  appName: 'All-In-One Downloader',
  webDir: 'www',
  // Production website and API origin. Keep the web app and API on the same origin
  // so authentication cookies, OTP verification, and downloads use the Vercel backend.
  server: {
    url: 'https://onyxdl.vercel.app',
    cleartext: false,
    allowNavigation: [
      'onyxdl.vercel.app',
      'api.nexadev.my.id',
      'api.ikyyxd.my.id',
      'www.tikwm.com'
    ]
  },
  android: {
    backgroundColor: '#b8ff00',
    allowMixedContent: false
  }
};

export default config;
