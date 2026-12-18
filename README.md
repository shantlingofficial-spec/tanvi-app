# Aster Player

A personal, noncommercial media player based on the structure of the public Vega Android app project.

## What this starter contains

- React Native and Expo app shell with Home, Search, Watchlist, Downloads, Settings, and a full-screen player.
- Provider integration and sandbox runtime for user-supplied content sources.
- Local library, download, watch progress, and sync modules.
- Android native modules and Expo config plugins for playback, storage, notifications, and intents.
- Google Cast and DLNA integration. Aster Cast pairing requires your own receiver service.

See [`docs/architecture.md`](docs/architecture.md) for the source map and the first-pass reverse-engineering notes.

## Build Android locally

1. Install the React Native Android prerequisites: Node.js, a JDK, and Android Studio with an Android SDK.
2. Install dependencies with `npm ci`.
3. Generate the Android project with `npx expo prebuild --platform android --clean`.
4. Run on a connected device or emulator with `npm run android`.

For a local APK build, use the EAS `development` or `preview` profile. Store signing, Play submission, and release automation are intentionally not configured for another account.

## Configure your own services

- `ASTER_GITHUB_REPO=owner/repository` enables release checks against your own GitHub repository.
- `ASTER_CAST_SERVICE_URL` points to your own Aster Cast pairing service. No Vega pairing endpoint is used by default.
- `EAS_PROJECT_ID` can be set after creating your own Expo/EAS project.
- Optional metadata and provider proxy configuration use `TMDB_API_KEY` and `PROXY_API_URL`.

OTA updates and upstream remote defaults/startup notices are disabled until you set up equivalents you control. Provider integrations are user-supplied; the app itself does not supply media content.

## License and attribution

This is a derivative personal project. Keep the upstream [`LICENSE`](LICENSE), [`NOTICE`](NOTICE), and third-party notices with the code. The current upstream version is PolyForm Noncommercial; it permits personal/noncommercial use and requires a separate license for commercial use. The earlier Apache 2.0 terms apply only through upstream commit `9ccc0c8`.

Upstream: <https://github.com/vega-org/vega-app>