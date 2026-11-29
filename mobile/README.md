# GPS Art (working title)

Draw a shape → get a real walking, cycling or driving route that looks like it, and follow it
live. Or walk, ride or drive with GPS and draw as you go (free art). Big shapes can be split into
daily parts sized to a daily distance goal, optionally starting and ending at home every day.
Daily challenge with a score, weekly activity, collected parts and collages. Everything is saved
on the phone and can be exported as GPX (Strava website, Komoot, Garmin…).

React + TypeScript + MapLibre (OpenFreeMap tiles), wrapped as an Android app with Capacitor 8.

## Setup on this laptop

The system Node is too old for Capacitor, so use the copies in `~/.local/opt`:

```bash
export PATH=$HOME/.local/opt/node-v24.22.3-linux-x64/bin:$PATH
export JAVA_HOME=$HOME/.local/opt/jdk-21.0.13.1+2   # Android Studio's own Java (25) is too new for this Gradle
export ANDROID_HOME=$HOME/Android/Sdk
npm install
```

## Run

| What | Command |
|---|---|
| In the laptop browser | `npm run dev`, then open http://127.0.0.1:5173 |
| On your phone, in Chrome (USB) | turn on USB debugging, `npm run dev`, `adb reverse tcp:5173 tcp:5173`, open http://localhost:5173 on the phone |
| Build the Android app | `npm run android:apk` → `android/app/build/outputs/apk/debug/app-debug.apk` |
| Install it on the phone | `adb install -r android/app/build/outputs/apk/debug/app-debug.apk` |
| Tests / type check | `npm test` / `npm run typecheck` |

`localhost` counts as a secure page, so GPS works there; a LAN address (192.168…) would not.

## Where things are

| Path | Job |
|---|---|
| `src/core/match/` | Route matcher (runs in a Web Worker): roads → graph → placement search → street tracing; separate strokes are joined by pen-up links |
| `src/core/match/plan.ts` | Splits a route into days: in order, or as daily loops from home |
| `src/core/challenge.ts` | Daily challenge shapes and scoring |
| `src/record/guide.ts` | Following a plan live: auto pen and how much of it was drawn |
| `src/core/score.ts` | Likeness score (shared with the future server) |
| `src/record/recorder.ts` | GPS recording, saved point by point so a crash loses nothing |
| `src/map/style.ts` | Map style with country/state borders and names removed (India map rules) |
| `src/screens/` | Draw, Live, Goals, Scores and Gallery (with collage) screens |

## Before going public

- Street data comes from the public Overpass API. That is fine for one developer, not for testers:
  replace it with prebuilt road files.
- The app ID `com.example.gpsart` and the name are placeholders. Pick the final ones before the
  first Play upload; the ID can never change afterwards, and the name must not contain "Strava".
- Goals are capped at 20 km walking / 60 km cycling while street data comes from Overpass.
- Scores are on the phone only; the shared high-score board needs sign-in and a server.

Map data © OpenStreetMap contributors. Tiles by OpenFreeMap, © OpenMapTiles.
