import type { CapacitorConfig } from '@capacitor/cli';

// TEMPORARY app ID and name. Pick the final ones before the first Play upload:
// the ID can never change after that, and Play rejects "com.example".
// The name must not contain "Strava".
const devUrl = process.env.CAP_DEV_URL; // e.g. http://localhost:5173 with `adb reverse tcp:5173 tcp:5173`

const config: CapacitorConfig = {
  appId: 'com.example.gpsart',
  appName: 'GPS Art',
  webDir: 'dist',
  ...(devUrl ? { server: { url: devUrl, cleartext: true } } : {}),
  plugins: {
    // The evening streak reminder (src/badges/reminder.ts): a flame in the streak colour.
    LocalNotifications: { smallIcon: 'ic_stat_streak', iconColor: '#d9480f' },
  },
};

export default config;
