# Aster Player architecture notes

## Evidence boundary

The supplied GitHub project is a React Native/Expo source repository. It contains app source, Android/iOS native bridges, build configuration, and tests; this review used source code rather than decompiling an APK or observing a running installation. A separate APK was not supplied.

## App structure

- `src/App.tsx` is the navigation and application lifecycle root. It wires five primary tab stacks (Home, Search, Watchlist, Downloads, Settings), shared player routes, deep links, storage, sync, and startup services.
- `src/screens/` contains screen-level flows; `src/components/` contains reusable UI and media-player components.
- `src/lib/providers/` defines provider contexts and shared types. `src/lib/sandbox/` contains the provider execution boundary, and provider scripts are assembled by `scripts/build-sandbox-runtime.mjs`.
- `src/lib/services/`, `src/lib/remote/`, and `src/lib/downloadBackends/` hold application services for source updates, notifications, playback handoff, casting, and download execution.
- `src/lib/storage/` and `src/lib/zustand/` keep local settings, watch data, downloads, and screen state.
- `native-src/android/` and `native-src/ios/` contain native modules. `plugins/` applies Expo config plugins and copies/configures those modules during prebuild.
- `assets/`, `fastlane/`, `licenses/`, and `scripts/` supply branding/build assets, store metadata, third-party notices, and build tooling.

## Build and runtime shape

The app uses Expo prebuild with React Native and TypeScript. Android-specific functionality is supplied by Expo modules and custom native code; the app is not a thin wrapper around a web page. The source project supports Android TV and has an iOS target as well.

The user-facing feature outline in the upstream README includes local/remote playback, downloads, Google Cast/DLNA, watchlist, external players, sync, and custom providers. The source confirms separate modules for those concerns; feature availability can still depend on native dependencies, user-provided sources, and configured services.

## Fork-specific changes in this copy

- App label and identifiers changed to **Aster Player** / `app.aster.player`; deep links use `asterplayer://` and `aster-cast://`.
- Package version and Android version code start at `1.0.0` / `1`.
- Vega OTA updates, Vega Cast defaults, and upstream remote defaults/startup notices are disabled. Release checks only run when `ASTER_GITHUB_REPO` is configured.
- EAS project ID and store auto-submit settings were removed; no upstream debug keystore or GitHub Actions workflows were copied.
- The upstream noncommercial license, notice, and third-party license directory are retained.

## First build tasks

1. Replace the copied Vega launcher/splash artwork with original Aster Player artwork.
2. Configure your own EAS project and signing credentials.
3. If you need remote receiver pairing, deploy a compatible receiver service and set `ASTER_CAST_SERVICE_URL`.
4. Review remaining upstream labels and internal `Vega*` native bridge names before preparing a public release. Internal names were retained where changing them would also require coordinated native-module changes.