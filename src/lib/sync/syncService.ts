import * as Crypto from 'expo-crypto';
import {NativeModules} from 'react-native';
import {settingsStorage, watchProgressStorage} from '../storage';
import {
  WatchListKeys,
  watchListStorage,
  type LibraryCollection,
  type WatchListItem,
} from '../storage/WatchListStorage';
import {mainStorage} from '../storage/StorageService';
import {
  followedShowsStorage,
  type FollowedShow,
} from '../storage/FollowedShowsStorage';
import useDownloadsStore, {type DownloadItem} from '../zustand/downloadsStore';
import {
  createDownloadDirectoryName,
  createDownloadSeasonDirectoryName,
  isSubtitleDownloadItem,
} from '../downloadId';
import useContinueWatchingStore, {
  type ContinueWatchingItem,
} from '../zustand/continueWatchingStore';
import useWatchListStore from '../zustand/watchListStore';
import useAudioFormatCacheStore from '../zustand/audioFormatCacheStore';
import {
  applySyncedProviders,
  applySyncedSettings,
  createSyncedProviders,
  createSyncedSettings,
} from '../backup';
import {
  getSafEntryName,
  isSafDownloadLocation,
  type DownloadLocationConfig,
} from '../downloadLocation';
import {
  getTombstoneKey,
  getDownloadMediaKey,
  MAX_SYNC_HISTORY_ITEMS,
  mergeSyncManifests,
  VEGA_SYNC_SCHEMA_VERSION,
  type SyncTombstone,
  type SyncedAudioCacheEntry,
  type SyncedDownload,
  type SyncedFollowedShow,
  type SyncedHistory,
  type SyncedProvidersBlob,
  type SyncedSettingsBlob,
  type SyncedLibraryCollection,
  type SyncedWatchListItem,
  type VegaSyncManifest,
} from './manifest';
import {
  isSupportedSyncLocation,
  readMobileSyncManifests,
  resolveMobileSyncFileWithLegacyFallback,
  writeMobileSyncManifest,
  type MobileSyncLocation,
} from './mobileManifestStorage';
import {
  fetchCloudManifest,
  getCloudCurrentUser,
  getCloudSpaceId,
  isCloudConfigured,
  publishCloudManifest,
  subscribeCloudChanges,
} from './cloudSync';

const canSyncToLocation = (
  location: DownloadLocationConfig | null | undefined,
): location is MobileSyncLocation =>
  typeof isSupportedSyncLocation === 'function'
    ? isSupportedSyncLocation(location)
    : Boolean(location && isSafDownloadLocation(location));

const SETTINGS_SYNC_UPDATED_AT_KEY = 'vega-sync-settings-updated-at';
const PROVIDERS_SYNC_UPDATED_AT_KEY = 'vega-sync-providers-updated-at';
const AUDIO_CACHE_PRUNE_MS = 30 * 24 * 60 * 60 * 1000;
let lastBuiltSettingsSerialized: string | undefined;
let lastBuiltProvidersSerialized: string | undefined;

export interface CloudSyncStatus {
  lastSyncedAt: number;
  lastError: string;
}

let cloudSyncStatus: CloudSyncStatus = {lastSyncedAt: 0, lastError: ''};
const cloudSyncStatusSubscribers = new Set<
  (status: CloudSyncStatus) => void
>();

export const getCloudSyncStatus = (): CloudSyncStatus => ({...cloudSyncStatus});

export const subscribeCloudSyncStatus = (
  callback: (status: CloudSyncStatus) => void,
): (() => void) => {
  cloudSyncStatusSubscribers.add(callback);
  callback({...cloudSyncStatus});
  return () => {
    cloudSyncStatusSubscribers.delete(callback);
  };
};

const setCloudSyncStatus = (patch: Partial<CloudSyncStatus>): void => {
  cloudSyncStatus = {...cloudSyncStatus, ...patch};
  cloudSyncStatusSubscribers.forEach(callback =>
    callback({...cloudSyncStatus}),
  );
};

const cloudErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const markCloudSyncSuccess = (): void => {
  cloudRetryAttempt = 0;
  if (cloudRetryTimer) {
    clearTimeout(cloudRetryTimer);
    cloudRetryTimer = undefined;
  }
  setCloudSyncStatus({lastSyncedAt: Date.now(), lastError: ''});
};

const DEVICE_ID_KEY = 'vega-sync-device-id';
const REVISION_KEY = 'vega-sync-revision';
const TOMBSTONES_KEY = 'vega-sync-tombstones';
const HISTORY_KEY = 'vega-sync-history';
const PROGRESS_CLEARED_KEY = 'vega-sync-progress-cleared-at';
const PUBLISH_DELAY_MS = 1000;

const getProgressClearedAt = () =>
  mainStorage.getNumber(PROGRESS_CLEARED_KEY) || 0;

const isSyncActive = () =>
  typeof settingsStorage?.isSyncEnabled === 'function'
    ? settingsStorage.isSyncEnabled()
    : true;

let initialized = false;
let applyingRemoteState = false;
let publishTimer: ReturnType<typeof setTimeout> | undefined;
let syncRequest: Promise<void> | undefined;
let previousDownloads: Record<string, DownloadItem> = {};
let previousHistory: ContinueWatchingItem[] = [];
let previousWatchList: WatchListItem[] = [];
let previousCollections: LibraryCollection[] = [];
let previousFollowedShows: FollowedShow[] = [];
let previousAudioCacheKeys: string[] = [];
let cloudUnsubscribe: (() => void) | null = null;
let cloudSyncRequest: Promise<void> | undefined;
let cloudPublishTimer: ReturnType<typeof setTimeout> | undefined;
let cloudListenerTimer: ReturnType<typeof setTimeout> | undefined;
let cloudRetryTimer: ReturnType<typeof setTimeout> | undefined;
let cloudRetryAttempt = 0;

const DEVICE_OWNER_KEY = 'vega-sync-device-owner';
const getDeviceId = () => {
  const owner = NativeModules.VegaSyncStorage?.deviceId as string | undefined;
  const existing = mainStorage.getString(DEVICE_ID_KEY);
  const previousOwner = mainStorage.getString(DEVICE_OWNER_KEY);
  // Bind existing installations without renaming their file on this update.
  // Restoring a bound backup to another phone gets a separate identity.
  if (existing && (!owner || !previousOwner || owner === previousOwner)) {
    if (owner) mainStorage.setString(DEVICE_OWNER_KEY, owner);
    return existing;
  }
  const created = owner || Crypto.randomUUID();
  mainStorage.setString(DEVICE_ID_KEY, created);
  if (owner) mainStorage.setString(DEVICE_OWNER_KEY, owner);
  return created;
};

const getTombstones = (): Record<string, SyncTombstone> =>
  mainStorage.getObject<Record<string, SyncTombstone>>(TOMBSTONES_KEY) || {};

const saveTombstones = (tombstones: Record<string, SyncTombstone>) =>
  mainStorage.setObject(TOMBSTONES_KEY, tombstones);

const addTombstone = (
  kind: SyncTombstone['kind'],
  id: string,
  mediaKey?: string,
) => {
  const tombstones = getTombstones();
  const key = getTombstoneKey(kind, id);
  tombstones[key] = {kind, id, mediaKey, deletedAt: Date.now()};
  saveTombstones(tombstones);
};

const getRelativePath = (item: DownloadItem) => {
  const dirs =
    item.showName || item.seasonTitle
      ? [
          createDownloadDirectoryName(item.showName || item.title),
          ...(item.seasonTitle
            ? [
                createDownloadSeasonDirectoryName(item.seasonTitle)!,
              ].filter(Boolean)
            : []),
        ]
      : [];
  const fileName =
    getSafEntryName(item.finalDocumentUri || item.filePath) ||
    item.displayFileName ||
    item.id;
  return [...dirs, fileName].join('/');
};

const toSyncedDownload = (item: DownloadItem): SyncedDownload => {
  const isSubtitle = Boolean(
    item.isSubtitle ||
      item.id.includes('_subtitle_') ||
      isSubtitleDownloadItem(item),
  );
  const download: SyncedDownload = {
    id: item.id,
    title: item.title,
    showName: item.showName,
    episodeName: item.episodeName,
    seasonTitle: item.seasonTitle,
    type: item.type,
    isSubtitle,
    imdbId: item.imdbId,
    poster: item.poster,
    background: item.background,
    synopsis: item.synopsis,
    provider: item.provider,
    infoUrl: item.infoUrl,
    sourceLink: item.sourceLink,
    relativePath: getRelativePath(item),
    totalBytes: item.totalBytes,
    completedAt: item.completedAt || item.updatedAt,
    updatedAt: item.updatedAt,
    skip: item.skip,
  };
  download.mediaKey = getDownloadMediaKey(download);
  return download;
};

// Download items are immutable store entries, so a key computed once per item
// object stays valid. Sync compares every remote download against every local
// one; without the cache that rebuilt the synced form for each pair.
const downloadMediaKeyCache = new WeakMap<DownloadItem, string>();

const getLocalDownloadMediaKey = (item: DownloadItem): string => {
  let key = downloadMediaKeyCache.get(item);
  if (key === undefined) {
    key = getDownloadMediaKey(toSyncedDownload(item));
    downloadMediaKeyCache.set(item, key);
  }
  return key;
};

// The manifest lists completed downloads only. Progress updates of running
// downloads change nothing in it, so they need no publish.
const hasCompletedDownloadChanges = (
  previous: Record<string, DownloadItem>,
  next: Record<string, DownloadItem>,
): boolean => {
  for (const id in next) {
    const nextItem = next[id];
    const previousItem = previous[id];
    if (
      nextItem !== previousItem &&
      (nextItem.status === 'completed' || previousItem?.status === 'completed')
    ) {
      return true;
    }
  }
  for (const id in previous) {
    if (previous[id].status === 'completed' && !next[id]) {
      return true;
    }
  }
  return false;
};

const toSyncedWatchListItem = (item: WatchListItem): SyncedWatchListItem => ({
  ...item,
  updatedAt: item.updatedAt || 0,
});

// lastError is a per-device check result and is intentionally not synced;
// everything else (including known episodes, so other devices can detect
// new episodes too) travels with the follow.
const toSyncedFollowedShow = (show: FollowedShow): SyncedFollowedShow => ({
  id: show.id,
  link: show.link,
  provider: show.provider,
  providerName: show.providerName,
  title: show.title,
  poster: show.poster,
  seasonTitle: show.seasonTitle,
  seasonIndex: show.seasonIndex,
  episodesLink: show.episodesLink,
  knownEpisodeKeys: show.knownEpisodeKeys,
  knownEpisodeTitles: show.knownEpisodeTitles,
  knownEpisodeCount: show.knownEpisodeCount,
  createdAt: show.createdAt,
  updatedAt: show.updatedAt,
  lastCheckedAt: show.lastCheckedAt,
  lastNotifiedAt: show.lastNotifiedAt,
});

const getHistoryId = (item: ContinueWatchingItem): string =>
  item.episode.sourceLink || item.episode.id || item.episode.link || item.id;

const toSyncedHistory = (item: ContinueWatchingItem): SyncedHistory => ({
  id: getHistoryId(item),
  title: item.title,
  poster: item.poster,
  background: item.background,
  provider: item.providerValue,
  link: item.infoUrl,
  duration: item.duration,
  progress: item.position,
  currentTime: item.position,
  isSeries: item.type === 'series',
  lastPlayed: item.updatedAt,
  episodeTitle: item.episodeTitle || item.episode.title,
  seasonTitle: item.seasonTitle,
  episode: item.episode,
  type: item.type,
  updatedAt: item.updatedAt,
});

const getLocalHistory = (): Record<string, SyncedHistory> =>
  mainStorage.getObject<Record<string, SyncedHistory>>(HISTORY_KEY) || {};

const saveLocalHistory = (history: Record<string, SyncedHistory>) => {
  const limited = Object.fromEntries(
    Object.entries(history)
      .sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_SYNC_HISTORY_ITEMS),
  );
  mainStorage.setObject(HISTORY_KEY, limited);
  return limited;
};

const mergeContinueWatchingIntoHistory = (items: ContinueWatchingItem[]) => {
  const history = getLocalHistory();
  items.forEach(item => {
    const synced = toSyncedHistory(item);
    const existing = history[synced.id];
    if (!existing || synced.updatedAt >= existing.updatedAt) {
      history[synced.id] = synced;
    }
  });
  return saveLocalHistory(history);
};

const buildSettingsBlob = (): SyncedSettingsBlob => {
  const values = createSyncedSettings();
  const serialized = JSON.stringify(values);
  let updatedAt = mainStorage.getNumber(SETTINGS_SYNC_UPDATED_AT_KEY) || 0;
  if (lastBuiltSettingsSerialized === undefined) {
    lastBuiltSettingsSerialized = serialized;
    if (!updatedAt && Object.keys(values).length > 0) {
      updatedAt = Date.now();
      mainStorage.setNumber(SETTINGS_SYNC_UPDATED_AT_KEY, updatedAt);
    }
  } else if (serialized !== lastBuiltSettingsSerialized) {
    lastBuiltSettingsSerialized = serialized;
    updatedAt = Date.now();
    mainStorage.setNumber(SETTINGS_SYNC_UPDATED_AT_KEY, updatedAt);
  }
  return {values, updatedAt};
};

const buildProvidersBlob = (): SyncedProvidersBlob => {
  const data = createSyncedProviders();
  const serialized = JSON.stringify(data);
  let updatedAt = mainStorage.getNumber(PROVIDERS_SYNC_UPDATED_AT_KEY) || 0;
  if (lastBuiltProvidersSerialized === undefined) {
    lastBuiltProvidersSerialized = serialized;
    if (!updatedAt && data.installed.length > 0) {
      updatedAt = Date.now();
      mainStorage.setNumber(PROVIDERS_SYNC_UPDATED_AT_KEY, updatedAt);
    }
  } else if (serialized !== lastBuiltProvidersSerialized) {
    lastBuiltProvidersSerialized = serialized;
    updatedAt = Date.now();
    mainStorage.setNumber(PROVIDERS_SYNC_UPDATED_AT_KEY, updatedAt);
  }
  return {...data, updatedAt};
};

const buildManifest = (): VegaSyncManifest => {
  const revision = (mainStorage.getNumber(REVISION_KEY) || 0) + 1;
  mainStorage.setNumber(REVISION_KEY, revision);
  const downloads = Object.fromEntries(
    Object.values(useDownloadsStore.getState().downloads)
      .filter(item => item.status === 'completed')
      .map(item => [item.id, toSyncedDownload(item)]),
  );
  const watchlist = Object.fromEntries(
    watchListStorage
      .getWatchList()
      .map(item => [item.link, toSyncedWatchListItem(item)]),
  );
  const collections = Object.fromEntries(
    watchListStorage
      .getCollections()
      .map(collection => [collection.id, collection]),
  );
  const history = mergeContinueWatchingIntoHistory(
    useContinueWatchingStore.getState().items,
  );
  const followedShowsList = followedShowsStorage.getFollowedShows();
  const currentFollowedIds = new Set(followedShowsList.map(show => show.id));
  const existingTombstones = getTombstones();
  for (const previous of previousFollowedShows) {
    if (
      !currentFollowedIds.has(previous.id) &&
      !existingTombstones[getTombstoneKey('followedShow', previous.id)]
    ) {
      addTombstone('followedShow', previous.id);
    }
  }
  previousFollowedShows = followedShowsList;
  const followedShows = Object.fromEntries(
    followedShowsList.map(show => [show.id, toSyncedFollowedShow(show)]),
  );
  // Completed audio-format scan results only. Pending scan sessions
  // (scanSourcesByContent) are transient per-device and never synced.
  const audioState = useAudioFormatCacheStore.getState();
  const audioCache: Record<string, SyncedAudioCacheEntry> = {};
  const now = Date.now();
  for (const [key, sources] of Object.entries(audioState.sourcesByContent)) {
    if (!sources.length) continue;
    const completedAt = audioState.completedAtByScanKey[key] || 0;
    // Prune entries not scanned for over 30 days; the previous-key diff
    // below turns them (and local deletions) into sync tombstones.
    if (completedAt > 0 && now - completedAt > AUDIO_CACHE_PRUNE_MS) {
      continue;
    }
    audioCache[key] = {
      key,
      formats:
        audioState.formatsByContent[key] ||
        [...new Set(sources.map(source => source.format))],
      sources,
      updatedAt: completedAt,
    };
  }
  const audioTombstones = getTombstones();
  for (const previousKey of previousAudioCacheKeys) {
    if (
      !audioCache[previousKey] &&
      !audioTombstones[getTombstoneKey('audioCache', previousKey)]
    ) {
      addTombstone('audioCache', previousKey);
    }
  }
  previousAudioCacheKeys = Object.keys(audioCache);
  const audioScanCompletedAt: Record<string, number> = {};
  for (const [scanKey, completedAt] of Object.entries(
    audioState.completedAtByScanKey,
  )) {
    if (completedAt > 0 && now - completedAt <= AUDIO_CACHE_PRUNE_MS) {
      audioScanCompletedAt[scanKey] = completedAt;
    }
  }
  return {
    schemaVersion: VEGA_SYNC_SCHEMA_VERSION,
    deviceId: getDeviceId(),
    revision,
    generatedAt: Date.now(),
    downloads,
    history,
    watchlist,
    collections,
    followedShows,
    audioCache,
    audioScanCompletedAt,
    settings: buildSettingsBlob(),
    providers: buildProvidersBlob(),
    tombstones: getTombstones(),
    progressClearedAt: getProgressClearedAt(),
  };
};

/**
 * Clears watch progress here and, through the published clear time, on every
 * synced device. History recorded before the clear no longer restores
 * progress; Continue watching is left as it is.
 */
export const clearSyncedWatchProgress = () => {
  const clearedAt = Date.now();
  mainStorage.setNumber(PROGRESS_CLEARED_KEY, clearedAt);
  watchProgressStorage.clearAllProgress();
  if (isSyncActive()) {
    schedulePublish();
  }
};

/** Applies a newer clear made on another device. */
const applyRemoteProgressClear = (clearedAt: number) => {
  if (clearedAt > getProgressClearedAt()) {
    mainStorage.setNumber(PROGRESS_CLEARED_KEY, clearedAt);
    // Progress has no timestamps, so a newer remote clear removes it all.
    watchProgressStorage.clearAllProgress();
  }
};

const applyRemoteSettingsProviders = (
  settings: SyncedSettingsBlob,
  providers: SyncedProvidersBlob,
) => {
  if (
    settings.updatedAt >
    (mainStorage.getNumber(SETTINGS_SYNC_UPDATED_AT_KEY) || 0)
  ) {
    applySyncedSettings(settings.values);
    mainStorage.setNumber(SETTINGS_SYNC_UPDATED_AT_KEY, settings.updatedAt);
    lastBuiltSettingsSerialized = JSON.stringify(createSyncedSettings());
  }
  if (
    providers.updatedAt >
    (mainStorage.getNumber(PROVIDERS_SYNC_UPDATED_AT_KEY) || 0)
  ) {
    applySyncedProviders(providers);
    mainStorage.setNumber(PROVIDERS_SYNC_UPDATED_AT_KEY, providers.updatedAt);
    lastBuiltProvidersSerialized = JSON.stringify(createSyncedProviders());
  }
};

const applyRemoteAudioCache = (
  audioCache: Record<string, SyncedAudioCacheEntry>,
  audioScanCompletedAt: Record<string, number>,
) => {
  // `merged` already unions remote with local, so applying it wholesale
  // per content key only ever adds entries/sources this device was missing.
  useAudioFormatCacheStore.setState(state => {
    let formatsByContent = state.formatsByContent;
    let sourcesByContent = state.sourcesByContent;
    for (const entry of Object.values(audioCache)) {
      if (
        sourcesByContent[entry.key] !== entry.sources ||
        formatsByContent[entry.key] !== entry.formats
      ) {
        if (sourcesByContent === state.sourcesByContent) {
          sourcesByContent = {...state.sourcesByContent};
          formatsByContent = {...state.formatsByContent};
        }
        sourcesByContent[entry.key] = entry.sources;
        formatsByContent[entry.key] = entry.formats;
      }
    }
    // Wholesale from the merged map (already local+remote union, pruned):
    // timestamps for pruned scans disappear locally too.
    const completedAtByScanKey: Record<string, number> = {};
    const completedScans = {...state.completedScans};
    for (const [scanKey, completedAt] of Object.entries(audioScanCompletedAt)) {
      if (
        typeof completedAt !== 'number' ||
        !Number.isFinite(completedAt) ||
        completedAt <= 0
      ) {
        continue;
      }
      completedAtByScanKey[scanKey] = completedAt;
      completedScans[scanKey] = true;
    }
    return {
      ...state,
      formatsByContent,
      sourcesByContent,
      completedAtByScanKey,
      completedScans,
    };
  });
};

const applyRemoteHistory = (history: Record<string, SyncedHistory>) => {
  const limitedHistory = saveLocalHistory(history);
  const progressClearedAt = getProgressClearedAt();
  const latestByInfoUrl = new Map<string, SyncedHistory>();
  Object.values(limitedHistory).forEach(item => {
    const episode = item.episode;
    const position = item.progress ?? item.currentTime ?? 0;
    const duration = item.duration ?? 0;
    if (episode?.link && duration > 0 && item.updatedAt > progressClearedAt) {
      // Desktop plays downloads from a file path; sourceLink is the provider
      // link the episode list here uses.
      [episode.link, episode.sourceLink]
        .filter((key): key is string => Boolean(key))
        .forEach(key =>
          watchProgressStorage?.setProgress?.(key, position, duration),
        );
    }
    // Mark watched/unwatched saves a 1/1 or 0/1 entry. It sets episode
    // progress only and is not playback, so it must not add a show here.
    if (!item.link || !item.provider || duration === 1) {
      return;
    }
    const existing = latestByInfoUrl.get(item.link);
    if (!existing || item.updatedAt > existing.updatedAt) {
      latestByInfoUrl.set(item.link, item);
    }
  });

  const currentItems = useContinueWatchingStore.getState().items;
  const itemsById = new Map(currentItems.map(item => [item.id, item]));
  [...latestByInfoUrl.values()]
    .map((item): ContinueWatchingItem => {
      const episode = item.episode || {
        id: item.id,
        title: item.episodeTitle || item.title,
        link: item.id,
        sourceLink: item.id,
      };
      const position = item.progress ?? item.currentTime ?? 0;
      const duration = item.duration ?? 0;
      return {
        id: item.link,
        title: item.title,
        episodeTitle:
          item.episodeTitle ||
          (episode.title !== item.title ? episode.title : undefined),
        seasonTitle: item.seasonTitle,
        episode,
        type: item.type || (item.isSeries ? 'series' : 'movie'),
        poster: item.poster,
        background: item.background,
        providerValue: item.provider!,
        infoUrl: item.link,
        position,
        duration,
        updatedAt: item.updatedAt,
      };
    })
    .forEach(item => {
      const existing = itemsById.get(item.id);
      if (!existing || item.updatedAt > existing.updatedAt) {
        itemsById.set(item.id, item);
      }
    });
  // Synced history holds only the latest 50 episodes. Merge it into the list
  // instead of replacing it, so older shows are not dropped. Removed shows
  // were already filtered out by their tombstones.
  const items = [...itemsById.values()]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 30);

  // Periodic sync usually finds nothing new. Skip the store update then, so
  // screens do not re-render and the store is not persisted again.
  if (JSON.stringify(items) !== JSON.stringify(currentItems)) {
    useContinueWatchingStore.setState({items});
  }
};

// Keep one device file across updates and folder-sync rollbacks. Revision changes
// are normal when Syncthing restores an older snapshot, not proof of a new device.
let publishQueue: Promise<void> = Promise.resolve();
export const publishSyncManifest = (): Promise<void> => {
  if (!isSyncActive()) {
    return Promise.resolve();
  }
  const publish = publishQueue.then(async () => {
    if (!isSyncActive()) return;
    const location = settingsStorage.getDownloadLocationConfig();
    if (!canSyncToLocation(location)) return;
    await writeMobileSyncManifest(location, buildManifest());
  });
  publishQueue = publish.catch(() => undefined);
  return publish;
};

const schedulePublish = () => {
  if (!isSyncActive()) {
    return;
  }
  if (!applyingRemoteState) {
    scheduleCloudPublish();
  }
  if (applyingRemoteState || publishTimer) {
    return;
  }
  publishTimer = setTimeout(() => {
    publishTimer = undefined;
    publishSyncManifest().catch(error =>
      console.warn('[VegaSync] Failed to publish manifest:', error),
    );
  }, PUBLISH_DELAY_MS);
};

export const setSyncedEpisodeProgress = ({
  episode,
  title,
  poster,
  background,
  provider,
  infoUrl,
  type,
  position,
  duration,
  seasonTitle,
}: {
  episode: ContinueWatchingItem['episode'];
  title: string;
  poster?: string;
  background?: string;
  provider: string;
  infoUrl: string;
  type: string;
  position: number;
  duration: number;
  seasonTitle?: string;
}) => {
  const id = episode.sourceLink || episode.id || episode.link;
  if (!id) {
    return;
  }
  const updatedAt = Date.now();
  const history = getLocalHistory();
  history[id] = {
    id,
    title,
    poster,
    background,
    provider,
    link: infoUrl,
    duration,
    progress: position,
    currentTime: position,
    isSeries: type === 'series',
    lastPlayed: updatedAt,
    episodeTitle: episode.title,
    seasonTitle,
    episode,
    type,
    updatedAt,
  };
  saveLocalHistory(history);
  watchProgressStorage?.setProgress?.(episode.link, position, duration);
  if (isSyncActive()) {
    schedulePublish();
  }
};

const findLocalDownloads = (item: SyncedDownload) => {
  const store = useDownloadsStore.getState();
  const isItemSubtitle = Boolean(
    item.isSubtitle || item.id.includes('_subtitle_'),
  );
  const equivalentEntries = Object.entries(store.downloads).filter(
    ([, candidate]) =>
      candidate.status === 'completed' &&
      Boolean(
        candidate.isSubtitle ||
          candidate.id.includes('_subtitle_') ||
          isSubtitleDownloadItem(candidate),
      ) === isItemSubtitle &&
      getLocalDownloadMediaKey(candidate) === item.mediaKey,
  );
  const existing = equivalentEntries
    .map(([, candidate]) => candidate)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const isLocalNewer =
    existing?.status === 'completed' && existing.updatedAt >= item.updatedAt;
  return {store, isItemSubtitle, equivalentEntries, existing, isLocalNewer};
};

// Finds the files of remote downloads. This is the slow SAF part, so it runs
// before any store is touched and local edits made meanwhile stay intact.
const resolveRemoteDownloadPaths = async (
  downloads: Record<string, SyncedDownload>,
): Promise<Map<string, string | null>> => {
  const paths = new Map<string, string | null>();
  const location = settingsStorage.getDownloadLocationConfig();
  if (!canSyncToLocation(location)) {
    return paths;
  }
  for (const item of Object.values(downloads)) {
    if (paths.has(item.relativePath) || findLocalDownloads(item).isLocalNewer) {
      continue;
    }
    paths.set(
      item.relativePath,
      await resolveMobileSyncFileWithLegacyFallback(
        location,
        item.relativePath,
      ),
    );
  }
  return paths;
};

const applyRemoteDownloads = (
  downloads: Record<string, SyncedDownload>,
  filePaths: Map<string, string | null>,
) => {
  const location = settingsStorage.getDownloadLocationConfig();
  if (!canSyncToLocation(location)) {
    return;
  }
  for (const item of Object.values(downloads)) {
    const {store, isItemSubtitle, equivalentEntries, existing, isLocalNewer} =
      findLocalDownloads(item);
    if (isLocalNewer) {
      equivalentEntries
        .filter(([id]) => id !== existing.id)
        .forEach(([id]) => store.removeDownload(id));
      continue;
    }
    // A path missing here was not resolved yet; the next sync picks it up.
    const filePath = filePaths.get(item.relativePath);
    if (!filePath) {
      continue;
    }
    store.enqueueDownload({
      ...item,
      isSubtitle: isItemSubtitle,
      url: '',
      filePath,
      finalDocumentUri: filePath,
      displayFileName: item.relativePath.split('/').pop(),
      status: 'completed',
      sourceType: 'http',
      isTorrent: false,
      downloadedBytes: item.totalBytes,
      canPause: false,
      canResume: false,
      createdAt: item.completedAt,
      updatedAt: item.updatedAt,
      completedAt: item.completedAt,
      downloadLocation: location,
    });
    equivalentEntries
      .filter(([id]) => id !== item.id)
      .forEach(([id]) => store.removeDownload(id));
  }
};

const applyRemoteWatchList = (
  watchlist: Record<string, SyncedWatchListItem>,
) => {
  const items = Object.values(watchlist).sort(
    (a, b) => a.updatedAt - b.updatedAt,
  );
  // Write and notify only on a real change; periodic sync usually has none.
  const serialized = JSON.stringify(items);
  if (
    JSON.stringify(mainStorage.getArray(WatchListKeys.WATCH_LIST) || []) !==
    serialized
  ) {
    mainStorage.setArray(WatchListKeys.WATCH_LIST, items);
  }
  if (JSON.stringify(useWatchListStore.getState().watchList) !== serialized) {
    useWatchListStore.setState({watchList: items});
  }
};

const applyRemoteCollections = (
  collections: Record<string, SyncedLibraryCollection>,
) => {
  const items = Object.values(collections).sort(
    (a, b) => a.createdAt - b.createdAt,
  );
  const serialized = JSON.stringify(items);
  if (JSON.stringify(watchListStorage.getCollections()) !== serialized) {
    watchListStorage.saveCollections(items);
  }
  if (JSON.stringify(useWatchListStore.getState().collections) !== serialized) {
    useWatchListStore.setState({collections: items});
  }
};

const applyRemoteFollowedShows = (
  followedShows: Record<string, SyncedFollowedShow>,
) => {
  const items = Object.values(followedShows).sort(
    (a, b) => a.createdAt - b.createdAt,
  ) as FollowedShow[];
  const current = followedShowsStorage
    .getFollowedShows()
    .map(toSyncedFollowedShow)
    .sort((a, b) => a.createdAt - b.createdAt);
  if (JSON.stringify(current) !== JSON.stringify(items)) {
    followedShowsStorage.saveFollowedShows(items);
  }
  // Remote state (including remote unfollows) becomes the baseline, so the
  // next local manifest build does not re-tombstone shows removed remotely.
  previousFollowedShows = followedShowsStorage.getFollowedShows();
  previousAudioCacheKeys = Object.keys(
    useAudioFormatCacheStore.getState().sourcesByContent,
  );
};

const applyTombstones = (tombstones: Record<string, SyncTombstone>) => {
  const store = useDownloadsStore.getState();
  const currentHistory = useContinueWatchingStore.getState().items;
  let history = currentHistory;
  const localHistory = getLocalHistory();
  for (const tombstone of Object.values(tombstones)) {
    if (tombstone.kind === 'download') {
      for (const item of Object.values(store.downloads)) {
        const isItemSub = Boolean(
          item.isSubtitle ||
            item.id.includes('_subtitle_') ||
            isSubtitleDownloadItem(item),
        );
        const matches =
          item.id === tombstone.id ||
          (tombstone.mediaKey &&
            item.status === 'completed' &&
            Boolean(tombstone.mediaKey.includes(':subtitle:')) === isItemSub &&
            getLocalDownloadMediaKey(item) === tombstone.mediaKey);
        if (matches && tombstone.deletedAt >= item.updatedAt) {
          store.removeDownload(item.id);
        }
      }
    } else if (tombstone.kind === 'history') {
      const syncedItem = localHistory[tombstone.id];
      if (syncedItem && tombstone.deletedAt >= syncedItem.updatedAt) {
        delete localHistory[tombstone.id];
      }
      history = history.filter(
        item =>
          getHistoryId(item) !== tombstone.id ||
          item.updatedAt > tombstone.deletedAt,
      );
    }
  }
  saveLocalHistory(localHistory);
  // The filter only removes items, so an unchanged length means no change.
  if (history.length !== currentHistory.length) {
    useContinueWatchingStore.setState({items: history});
  }
};

const runSharedFolderSync = async (): Promise<void> => {
  if (!isSyncActive()) {
    return;
  }
  if (publishTimer) {
    clearTimeout(publishTimer);
    publishTimer = undefined;
  }
  const location = settingsStorage.getDownloadLocationConfig();
  if (!canSyncToLocation(location)) {
    return;
  }
  const manifests = await readMobileSyncManifests(location);
  const filePaths = await resolveRemoteDownloadPaths(
    mergeSyncManifests(manifests).downloads,
  );
  // Snapshot local state only after all awaits, so edits made while the
  // folder was read are merged instead of overwritten.
  const localManifest = buildManifest();
  const merged = mergeSyncManifests([...manifests, localManifest]);
  applyingRemoteState = true;
  try {
    saveTombstones(merged.tombstones);
    applyTombstones(merged.tombstones);
    applyRemoteDownloads(merged.downloads, filePaths);
    applyRemoteProgressClear(merged.progressClearedAt);
    applyRemoteHistory(merged.history);
    applyRemoteCollections(merged.collections);
    applyRemoteWatchList(merged.watchlist);
    applyRemoteFollowedShows(merged.followedShows);
    applyRemoteAudioCache(merged.audioCache, merged.audioScanCompletedAt);
    applyRemoteSettingsProviders(merged.settings, merged.providers);
  } finally {
    applyingRemoteState = false;
  }
  previousDownloads = useDownloadsStore.getState().downloads;
  previousHistory = useContinueWatchingStore.getState().items;
  previousWatchList = watchListStorage.getWatchList();
  previousCollections = watchListStorage.getCollections();
  previousFollowedShows = followedShowsStorage.getFollowedShows();
  previousAudioCacheKeys = Object.keys(
    useAudioFormatCacheStore.getState().sourcesByContent,
  );
  await publishSyncManifest();
};

export const syncFromSharedFolder = (): Promise<void> => {
  if (!isSyncActive()) {
    return Promise.resolve();
  }
  if (!syncRequest) {
    syncRequest = runSharedFolderSync().finally(() => {
      syncRequest = undefined;
    });
  }
  return syncRequest;
};

// --- Cloud transport (same merge/apply pipeline as folder sync) ---

const publishCloudManifestNow = async (): Promise<void> => {
  if (!isSyncActive() || !isCloudConfigured()) {
    return;
  }
  const spaceId = getCloudSpaceId();
  if (!spaceId || !getCloudCurrentUser()) {
    return;
  }
  await publishCloudManifest(spaceId, buildManifest());
  markCloudSyncSuccess();
};

const scheduleCloudPublish = () => {
  if (applyingRemoteState || !isSyncActive()) {
    return;
  }
  if (cloudPublishTimer) {
    clearTimeout(cloudPublishTimer);
  }
  cloudPublishTimer = setTimeout(() => {
    cloudPublishTimer = undefined;
    publishCloudManifestNow().catch(error => {
      setCloudSyncStatus({lastError: cloudErrorMessage(error)});
      console.warn('[VegaSync] Failed to publish cloud manifest:', error);
      scheduleCloudRetry();
    });
  }, PUBLISH_DELAY_MS);
};

const runCloudSyncOnce = (): Promise<void> => {
  if (!isSyncActive() || !isCloudConfigured()) {
    return Promise.resolve();
  }
  if (cloudSyncRequest) {
    return cloudSyncRequest;
  }
  cloudSyncRequest = (async () => {
    const spaceId = getCloudSpaceId();
    if (!spaceId || !getCloudCurrentUser()) {
      return;
    }
    if (cloudPublishTimer) {
      clearTimeout(cloudPublishTimer);
      cloudPublishTimer = undefined;
    }
    const cloudManifest = await fetchCloudManifest(spaceId);
    const mergedForDownloads = mergeSyncManifests([cloudManifest]);
    const folderLocation = settingsStorage.getDownloadLocationConfig();
    const filePaths = canSyncToLocation(folderLocation)
      ? await resolveRemoteDownloadPaths(mergedForDownloads.downloads)
      : new Map<string, string | null>();
    const localManifest = buildManifest();
    const merged = mergeSyncManifests([cloudManifest, localManifest]);
    applyingRemoteState = true;
    try {
      saveTombstones(merged.tombstones);
      applyTombstones(merged.tombstones);
      applyRemoteDownloads(merged.downloads, filePaths);
      applyRemoteProgressClear(merged.progressClearedAt);
      applyRemoteHistory(merged.history);
      applyRemoteCollections(merged.collections);
      applyRemoteWatchList(merged.watchlist);
      applyRemoteFollowedShows(merged.followedShows);
      applyRemoteAudioCache(merged.audioCache, merged.audioScanCompletedAt);
      applyRemoteSettingsProviders(merged.settings, merged.providers);
    } finally {
      applyingRemoteState = false;
    }
    previousDownloads = useDownloadsStore.getState().downloads;
    previousHistory = useContinueWatchingStore.getState().items;
    previousWatchList = watchListStorage.getWatchList();
    previousCollections = watchListStorage.getCollections();
    previousFollowedShows = followedShowsStorage.getFollowedShows();
    previousAudioCacheKeys = Object.keys(
      useAudioFormatCacheStore.getState().sourcesByContent,
    );
    await publishCloudManifest(spaceId, buildManifest());
    markCloudSyncSuccess();
  })().finally(() => {
    cloudSyncRequest = undefined;
  });
  return cloudSyncRequest;
};

/**
 * Retry a failed cloud sync with exponential backoff (1s, 2s, 4s, …
 * capped at 60s). Reset by any successful sync; cancelled by stopCloudSync.
 */
const scheduleCloudRetry = (): void => {
  if (
    cloudRetryTimer ||
    !isSyncActive() ||
    !isCloudConfigured() ||
    !getCloudSpaceId() ||
    !getCloudCurrentUser()
  ) {
    return;
  }
  const delay = Math.min(1000 * 2 ** cloudRetryAttempt, 60000);
  cloudRetryAttempt = Math.min(cloudRetryAttempt + 1, 10);
  cloudRetryTimer = setTimeout(() => {
    cloudRetryTimer = undefined;
    runCloudSyncOnce().catch(error => {
      setCloudSyncStatus({lastError: cloudErrorMessage(error)});
      console.warn('[VegaSync] Cloud sync retry failed:', error);
      scheduleCloudRetry();
    });
  }, delay);
};

/** Start live cloud sync (listener + initial merge). Returns false if inactive/unconfigured. */
export const startCloudSync = async (): Promise<boolean> => {
  if (!isSyncActive() || !isCloudConfigured()) {
    return false;
  }
  const spaceId = getCloudSpaceId();
  if (!spaceId || !getCloudCurrentUser()) {
    return false;
  }
  if (!cloudUnsubscribe) {
    cloudUnsubscribe = subscribeCloudChanges(spaceId, () => {
      if (cloudListenerTimer) {
        clearTimeout(cloudListenerTimer);
      }
      cloudListenerTimer = setTimeout(() => {
        cloudListenerTimer = undefined;
        runCloudSyncOnce().catch(error => {
          setCloudSyncStatus({lastError: cloudErrorMessage(error)});
          console.warn('[VegaSync] Cloud sync failed:', error);
          scheduleCloudRetry();
        });
      }, 600);
    });
  }
  await runCloudSyncOnce();
  return true;
};

export const stopCloudSync = (): void => {
  cloudUnsubscribe?.();
  cloudUnsubscribe = null;
  if (cloudListenerTimer) {
    clearTimeout(cloudListenerTimer);
    cloudListenerTimer = undefined;
  }
  if (cloudPublishTimer) {
    clearTimeout(cloudPublishTimer);
    cloudPublishTimer = undefined;
  }
  if (cloudRetryTimer) {
    clearTimeout(cloudRetryTimer);
    cloudRetryTimer = undefined;
  }
  cloudRetryAttempt = 0;
};

export const syncCloudNow = (): Promise<void> => runCloudSyncOnce();

export const initializeSyncService = async (): Promise<void> => {
  if (!initialized) {
    initialized = true;
    previousDownloads = useDownloadsStore.getState().downloads;
    previousHistory = useContinueWatchingStore.getState().items;
    mergeContinueWatchingIntoHistory(previousHistory);
    previousWatchList = watchListStorage.getWatchList();
    previousCollections = watchListStorage.getCollections();
    previousFollowedShows = followedShowsStorage.getFollowedShows();
    previousAudioCacheKeys = Object.keys(
      useAudioFormatCacheStore.getState().sourcesByContent,
    );
    useDownloadsStore.subscribe(state => {
      if (applyingRemoteState) {
        previousDownloads = state.downloads;
        return;
      }
      for (const [id, item] of Object.entries(previousDownloads)) {
        if (item.status === 'completed' && !state.downloads[id]) {
          addTombstone(
            'download',
            id,
            getLocalDownloadMediaKey(item),
          );
        }
      }
      const shouldPublish = hasCompletedDownloadChanges(
        previousDownloads,
        state.downloads,
      );
      previousDownloads = state.downloads;
      if (shouldPublish && isSyncActive()) {
        schedulePublish();
      }
    });
    useContinueWatchingStore.subscribe(state => {
      if (applyingRemoteState) {
        previousHistory = state.items;
        return;
      }
      mergeContinueWatchingIntoHistory(state.items);
      const currentContentIds = new Set(state.items.map(item => item.id));
      const previousContentIds = new Set(previousHistory.map(item => item.id));
      const trimmedAtCapacity =
        previousHistory.length >= 30 &&
        state.items.length >= 30 &&
        state.items.some(item => !previousContentIds.has(item.id));
      for (const item of previousHistory) {
        if (!currentContentIds.has(item.id) && !trimmedAtCapacity) {
          const history = getLocalHistory();
          for (const [id, historyItem] of Object.entries(history)) {
            if (historyItem.link === item.infoUrl) {
              delete history[id];
              addTombstone('history', id);
            }
          }
          saveLocalHistory(history);
        }
      }
      previousHistory = state.items;
      if (isSyncActive()) {
        schedulePublish();
      }
    });
    useWatchListStore.subscribe(state => {
      if (applyingRemoteState) {
        previousWatchList = watchListStorage.getWatchList();
        previousCollections = state.collections;
        return;
      }
      const currentLinks = new Set(state.watchList.map(item => item.link));
      for (const item of previousWatchList) {
        if (!currentLinks.has(item.link)) {
          addTombstone('watchlist', item.link);
        }
      }
      const currentCollectionIds = new Set(
        state.collections.map(collection => collection.id),
      );
      for (const collection of previousCollections) {
        if (!currentCollectionIds.has(collection.id)) {
          addTombstone('collection', collection.id);
        }
      }
      previousWatchList = watchListStorage.getWatchList();
      previousCollections = state.collections;
      if (isSyncActive()) {
        schedulePublish();
      }
    });
    useAudioFormatCacheStore.subscribe(() => {
      if (!applyingRemoteState && isSyncActive()) {
        schedulePublish();
      }
    });
  }
  if (isSyncActive()) {
    await syncFromSharedFolder();
  }
  if (isSyncActive()) {
    startCloudSync().catch(error => {
      setCloudSyncStatus({lastError: cloudErrorMessage(error)});
      console.warn('[VegaSync] Cloud sync start failed:', error);
      scheduleCloudRetry();
    });
  }
};
