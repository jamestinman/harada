import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.haradato.app',
  appName: 'haradato',
  webDir: 'build',
  plugins: {
    SocialLogin: {
      providers: { google: true, apple: true, facebook: false, twitter: false }
    }
  }
};

export default config;
