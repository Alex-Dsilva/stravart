# GPS Art (working title)

Draw a shape → get a real walking, cycling or driving route that looks like it, and follow it
live. Or walk, ride or drive with GPS and draw as you go (free art). Big shapes can be split into
daily parts sized to a daily distance goal, optionally starting and ending at home every day.
Daily challenge with a score, weekly activity, collected parts and collages. Everything is saved
on the phone and can be exported as GPX (Strava website, Komoot, Garmin…).

The route search keeps looking until at least one option is 91% alike. If the streets can't get
there, the app says so and offers a bigger size. When no option reaches 91% (the quick first
pass falls short, a search ends short, or it is still running after 35 seconds), the app also
searches a cleaned-up copy of the drawing on the same streets (`src/core/cleanup.ts`):
- finger shake is smoothed out;
- nearly straight lines become straight;
- rough copies of the app's shapes become clean ones;
- lopsided shapes become symmetric.

It keeps the better set of routes, with the other one a tap away.

**Share picture** (on every piece of art in the Gallery, and on the result card after a walk)
makes a picture for WhatsApp, Instagram and the like:
- Square or Story size.
- Three backgrounds:
  - **Art** (the default): the shape glowing on a dark background, which doesn't show where it
    was drawn.
  - **Photo**: your photo with the shape in the top-right corner.
  - **Map**: the shape on the real streets, with the map credits.
- Name, date, an editable line of words, the main stats and the app's name.

The app name and store link printed on the cards are `APP_NAME` and `APP_LINK` in
`src/share/content.ts`.

**Streaks and badges** (Scores tab):
- **Streak:** a day counts when you walk or cycle 200 m or more in one go; driving doesn't count.
  The Scores tab shows the days in a row, your best run and the last seven days. The streak stays
  alive until the end of today.
- **Badges:** 20 badges in four groups:
  - days in a row: 3, 7, 30 and 100;
  - distance in one calendar month: 10, 25, 50 and 100 km;
  - the daily challenge: first challenge, first heart, 800 points, and all 12 shapes;
  - milestones: first drawing, first route, whole route, 5 km walk, first goal day, goal
    finished, early bird and collage.
- **How they're earned:** worked out from what is already saved on the phone (`src/badges/`), so
  earlier walks count too. Once earned, a badge is kept even if the art is deleted.
- **When they show:** new ones appear on the result card after a walk, with a buzz. The streak
  also goes into the share picture's suggested words.
- **Evening reminder** (Scores, on the streak card; 7 pm by default, or off): a notification on
  days that don't count yet, planned on the phone for the next 3 evenings (`src/badges/reminder.ts`).

**Walk it here** (Draw tab): no street search. Your drawing goes on the map, north up, starting
where you stand (moved to your first good GPS reading), and the Live tab shows how much of it
you've passed within 25–60 m. Your whole walk is the art (`src/record/trace.ts`).

From the results, "Start walking / cycling /
driving" opens the Live tab and starts tracking at once. While you go, it shows how much of the
shape is drawn and a corner map with your position, and cheers (with a buzz) at 25, 50, 75 and
100%.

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
| `src/core/match/` | Route matcher (runs in a Web Worker): roads → graph → placement search → street tracing, then a deeper search while no option is 91% alike; separate strokes are joined by pen-up links |
| `src/core/match/plan.ts` | Splits a route into days: in order, or as daily loops from home |
| `src/core/challenge.ts` | Daily challenge shapes and scoring |
| `src/record/guide.ts` | Following a plan live: auto pen and how much of it was drawn |
| `src/core/score.ts` | Likeness score (shared with the future server) |
| `src/badges/` | Streak and badge rules, worked out from saved walks, goals and gallery; earned badges kept in storage |
| `src/record/recorder.ts` | GPS recording, saved point by point so a crash loses nothing |
| `src/map/style.ts` | Map style with country/state borders and names removed (India map rules) |
| `src/screens/` | Draw, Live, Goals, Scores and Gallery (with collage) screens |

## Route quality

Benchmark on real streets in Bengaluru, Mumbai, Delhi and Chennai: the 12 challenge shapes plus
the flower, as 3 km and 4 km walks.

- An option is 91% alike or better in 85% of searches; it was 56% before the deeper search.
- A search takes about 1.5 s on the development laptop, not counting the street download.
- Shapes with fine detail (a flower, a star's points) need a bigger size. For example, the flower
  reaches 91% at about 6 km in central Bengaluru.

## Before going public

- Street data comes from the public Overpass API. That is fine for one developer, not for testers:
  replace it with prebuilt road files.
- The app ID `com.example.gpsart` and the name are placeholders. Pick the final ones before the
  first Play upload; the ID can never change afterwards, and the name must not contain "Strava".
- Goals are capped at 20 km walking / 60 km cycling while street data comes from Overpass.
- Scores are on the phone only; the shared high-score board needs sign-in and a server.

Map data © OpenStreetMap contributors. Tiles by OpenFreeMap, © OpenMapTiles.
