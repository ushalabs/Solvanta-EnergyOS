<p align="center">
  <img src="docs/assets/solvanta-banner.png" alt="Solvanta — Building Energy Intelligence. Prototype to MVP." width="100%" />
</p>

<p align="center">
  <strong>LOCAL-FIRST · ANDROID · PROTOTYPE → MVP</strong><br />
  Model your energy. Understand your backup. Plan for the outage.
</p>

Solvanta is an Android building-energy digital twin. It brings rooftop solar design, appliance priorities and outage planning into one workflow. Energy calculations and local records stay on the phone in SQLite, and guest mode works offline. Online account authentication uses FastAPI and MongoDB; live weather also uses the internet. See [authentication setup](docs/MONGODB_AUTH.md) for the local backend services.

## Screenshots

<table>
  <tr>
    <th width="25%">Home &amp; live weather</th>
    <th width="25%">Appliances &amp; priorities</th>
    <th width="25%">Outage simulation</th>
    <th width="25%">Rooftop &amp; PV design</th>
  </tr>
  <tr>
    <td><img src="docs/screenshots/app/01-home.png" alt="Home: energy flow between solar, battery, grid and home, with the live weather box" width="220" /></td>
    <td><img src="docs/screenshots/app/02-appliances.png" alt="Appliances: loads with power, priority and runtime windows" width="220" /></td>
    <td><img src="docs/screenshots/app/03-simulation.png" alt="Simulation: battery state of charge and unmet demand through an outage" width="220" /></td>
    <td><img src="docs/screenshots/app/04-rooftop.png" alt="Rooftop: calibrated roof outline, obstacles and placed panels" width="220" /></td>
  </tr>
  <tr>
    <th>Appliance scheduling</th>
    <th>AR preview</th>
    <th>Bills &amp; solar sizing</th>
    <th>Engine tools</th>
  </tr>
  <tr>
    <td><img src="docs/screenshots/app/05-scheduling.png" alt="Scheduling: when each appliance runs within the solar and grid budget" width="220" /></td>
    <td><img src="docs/screenshots/app/06-rooftop-ar.png" alt="AR on a photo: solar panels placed in perspective on a roof picture" width="220" /></td>
    <td><img src="docs/screenshots/app/07-solar-sizing.png" alt="Bills: twelve months of electricity use saved for the building, used to size the solar array" width="220" /></td>
    <td><img src="docs/screenshots/app/08-operations.png" alt="Engine tools: comparing the current system with a bigger battery and more PV" width="220" /></td>
  </tr>
</table>

*Screenshots from the Android development build with the built-in demo building. Weather is live; energy results are simulated, and the app never switches real equipment.*

## What it does

### Building & appliance digital twin
Describe the building: solar array, inverter, battery, grid connection and an optional generator. Add appliances with their power, priority, required runtime and the hours they may run in, then choose which loads a scenario includes.

### Rooftop & solar planning
Trace the roof on a top-down photo, calibrate it with one measured distance, mark obstacles, and let Solvanta place panels with setbacks. The saved layout gives a PV capacity and an hour-by-hour generation estimate. **AR on a photo** takes any roof picture: the server asks Gemini where the roof is and whether it is sloped or flat, the user picks how many panels, and the app places them in perspective, ready to adjust, retry and save. Offline, the user drags four corners onto the roof instead. **Preview Design on a Photo** draws the saved 2D layout over a picture.

### Solar sizing from an electricity bill
Choose a PDF bill or photograph a Pakistani electricity bill. The Android app reads the monthly *Units* history on the phone, then suggests solar array sizes for 50%, 75%, and 100% of annual usage based on your city's solar yield.

### Outage simulation & shortage forecast
Simulate a day in 15-minute steps: how solar, battery, grid and generator serve demand through the outages you set. See battery charge, unmet demand and shortages of critical loads, plus a next-day projection.

### Appliance scheduling
A constraint scheduler decides when each selected appliance runs. Every load completes its runtime inside its window, interruption limits are respected, and the available solar + grid power is never exceeded. Higher-priority loads are delayed least. It is a branch-and-bound search on the phone, checked against Google OR-Tools on reference cases.

### Backup resilience & what-if plans
Compare normal battery use with a critical-reserve strategy that keeps energy back for essential loads. Compare the current system with a bigger battery or more PV. Then take a plan through review: submit, approve, simulate and verify, with every step kept in an audit trail.

### Replay & operations
Replay a saved simulation step by step. Generate clearly labelled simulated telemetry, flag mismatches against the expected trace as incidents, and check them against a verified plan.

### Live weather
Current conditions and a three-day forecast for your city, plus a solar production forecast for your saved array, from [Open-Meteo](https://open-meteo.com) (no API key). The weather box animates sun, moon, clouds, rain, snow and lightning, and its colour follows the temperature. Offline, it shows only the sun or the moon for the time of day.

## How it works

```
React Native app (Expo, TypeScript)
├── Screens ──────────► api client (same routes as the old REST API)
│                         ├── on-device engine ── SQLite (expo-sqlite)
│                         │     simulation · PV · roof geometry · scheduler
│                         │     forecast · resilience · plans · telemetry
│                         └── weather ─────────── Open-Meteo (online)
├── Sign-in ──────────► FastAPI + MongoDB Authentication (online) or guest mode
├── Bill reading ─────► ML Kit text recognition (on device)
└── AR on a photo ───► Gemini roof detection (server) + on-device placement
```

The engines began as a Python/FastAPI backend and were ported to TypeScript. A parity test still compares them with the reference outputs of the original Python code (`mobile/__tests__/local_engine_parity.test.ts`).

## Tech stack

| Area | Technologies |
|---|---|
| App | React Native 0.86 · Expo SDK 57 · TypeScript · Expo Router · Reanimated |
| Data | SQLite (expo-sqlite), on the device |
| Engines | TypeScript: energy simulation, PV model, Clipper polygon geometry, branch-and-bound scheduler |
| On-device ML & AR | Google ML Kit text recognition · Gemini roof detection · perspective placement in SVG |
| Online services | FastAPI/MongoDB authentication · Open-Meteo weather |
| Testing | Jest (900+ tests) · TypeScript strict mode |

## Run it

The app needs a development build, not Expo Go, because text recognition, picture saving and Google sign-in are native modules.

```bash
cd mobile
npm install --legacy-peer-deps
npx expo run:android        # builds and installs the development build on a device or emulator
```

AR on a photo needs no ARCore and runs on the emulator. AI roof detection needs `GEMINI_API_KEY` on the server; without it the app asks the user to mark the roof. Run the tests with `npm test` and the type check with `npx tsc --noEmit`.

## Status

The planning workflow runs on the device. The hosted account service uses FastAPI and MongoDB. The legacy Python energy API remains available for local reference and integrations. Energy figures are simulated estimates for planning, not engineering sign-off.

[Product status](docs/STATUS.md) · [Architecture](docs/ARCHITECTURE.md)
