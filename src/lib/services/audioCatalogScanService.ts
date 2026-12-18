import {AppState, type AppStateStatus} from 'react-native';
import {settingsStorage} from '../../lib/storage';
import type {Post} from '../providers/types';
import type {ProviderExtension} from '../storage/extensionStorage';
import {providerManager} from './ProviderManager';
import {isProviderVisible} from '../hooks/useVisibleProviders';
import useContentStore from '../zustand/contentStore';
import useNavigationPreferencesStore from '../zustand/navigationPreferencesStore';
import useAudioFormatCacheStore, {
  AUDIO_FORMAT_SCAN_TTL_MS,
  audioFormatCacheKey,
} from '../zustand/audioFormatCacheStore';
import useAudioCatalogScanStore, {
  type AudioCatalogRetry,
  type AudioProviderCatalogCursor,
} from '../zustand/audioCatalogScanStore';
import {scanContentAudio} from './audioFormatScanner';
import {isAudioScanOnWifi} from './audioScanConnectivity';

const PROVIDER_REQUEST_TIMEOUT_MS = 30_000;
const WIFI_RECHECK_MS = 15_000;
const CATALOG_REFRESH_INTERVAL_MS = 8 * 60 * 60 * 1000;
const MAX_PAGE_FINGERPRINTS = 1000;
const LOOP_DELAY_MS = 250;
const IDLE_DELAY_MS = 15_000;

const newCursor = (provider: ProviderExtension): AudioProviderCatalogCursor => ({
  providerValue: provider.value,
  providerAuthor: provider.source.author,
  providerUrl: provider.source.url,
  providerVersion: provider.version,
  catalogs: null,
  catalogIndex: 0,
  page: 1,
  posts: [],
  postIndex: 0,
  seenPageFingerprints: [],
  nextRefreshAt: 0,
  catalogRetryAt: 0,
  catalogFailureCount: 0,
  retries: [],
});

const providerKey = (provider: ProviderExtension): string =>
  `${provider.source.author}:${provider.value}`;

const pageFingerprint = (posts: Post[]): string => {
  const value = posts.map(post => post.link || post.title).join('\u0000');
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 33 + value.charCodeAt(index)) % 4_294_967_291;
  }
  return hash.toString(36);
};

const createCursor = (provider: ProviderExtension): AudioProviderCatalogCursor =>
  newCursor(provider);

const advanceCatalog = (
  cursor: AudioProviderCatalogCursor,
): AudioProviderCatalogCursor => ({
  ...cursor,
  catalogIndex: cursor.catalogIndex + 1,
  page: 1,
  posts: [],
  postIndex: 0,
  seenPageFingerprints: [],
  catalogRetryAt: 0,
  catalogFailureCount: 0,
});

const nextTitleRetryDelay = (attempts: number): number =>
  Math.min(60_000 * 5 ** Math.max(0, attempts - 1), 6 * 60 * 60 * 1000);

const nextCatalogRetryDelay = (failures: number): number =>
  Math.min(30_000 * 2 ** Math.max(0, failures - 1), 60 * 60 * 1000);

class AudioCatalogScanService {
  private started = false;
  private hydrated = false;
  private loopRunning = false;
  private appState: AppStateStatus = AppState.currentState;
  private activeController: AbortController | undefined;
  private foregroundScanKeys = new Set<string>();
  private playbackActive = false;
  private wifiAvailable = false;
  private lastWifiCheckAt = 0;
  private appStateSubscription: {remove: () => void} | undefined;
  private providerUnsubscribe: (() => void) | undefined;
  private settingsUnsubscribe: (() => void) | undefined;

  start(): void {
    if (this.started) return;
    this.started = true;
    this.appState = AppState.currentState;
    this.appStateSubscription = AppState.addEventListener('change', state => {
      this.appState = state;
      if (state !== 'active') this.interruptActiveWork();
    });
    this.providerUnsubscribe = useContentStore.subscribe(() => {
      if (this.hydrated) this.syncProviderCursors();
    });
    this.settingsUnsubscribe = useAudioCatalogScanStore.subscribe(
      (state, previous) => {
        if (
          state.paused !== previous.paused ||
          state.wifiOnly !== previous.wifiOnly
        ) {
          this.interruptActiveWork();
        }
      },
    );
    useAudioCatalogScanStore.getState().setRuntime({status: 'starting'});
    this.waitForStoreHydration().then(() => {
      if (!this.started) return;
      this.hydrated = true;
      this.syncProviderCursors();
      this.runLoop();
    });
  }

  stop(): void {
    this.started = false;
    this.hydrated = false;
    this.interruptActiveWork();
    this.appStateSubscription?.remove();
    this.providerUnsubscribe?.();
    this.settingsUnsubscribe?.();
    this.appStateSubscription = undefined;
    this.providerUnsubscribe = undefined;
    this.settingsUnsubscribe = undefined;
    useAudioCatalogScanStore.getState().setRuntime({status: 'idle'});
  }

  setDetailPriorityActive(active: boolean): void {
    if (active) this.foregroundScanKeys.add('synopsis');
    else this.foregroundScanKeys.delete('synopsis');
    if (active) this.interruptActiveWork();
  }

  setAlternateTitleScanActive(key: string, active: boolean): void {
    const scanKey = `alternate:${key}`;
    if (active) this.foregroundScanKeys.add(scanKey);
    else this.foregroundScanKeys.delete(scanKey);
    if (active) this.interruptActiveWork();
  }

  setPlaybackActive(active: boolean): void {
    this.playbackActive = active;
    if (active) this.interruptActiveWork();
  }

  private interruptActiveWork(): void {
    this.activeController?.abort();
  }

  private async waitForStoreHydration(): Promise<void> {
    const persist = useAudioCatalogScanStore.persist;
    if (persist.hasHydrated()) return;
    await new Promise<void>(resolve => {
      const unsubscribe = persist.onFinishHydration(() => {
        unsubscribe();
        resolve();
      });
    });
  }

  private installedProviders(): ProviderExtension[] {
    const {installedProviders} = useContentStore.getState();
    const hideAdult = useNavigationPreferencesStore.getState().hideAdultProviders;
    return installedProviders.filter(
      provider =>
        provider.installed &&
        !provider.disabled &&
        isProviderVisible(provider, hideAdult) &&
        provider.value.trim().length > 0,
    );
  }

  private syncProviderCursors(): void {
    const store = useAudioCatalogScanStore.getState();
    const cursors = {...store.cursors};
    let changed = false;
    for (const provider of this.installedProviders()) {
      const key = providerKey(provider);
      const current = cursors[key];
      if (
        !current ||
        current.providerUrl !== provider.source.url ||
        current.providerVersion !== provider.version
      ) {
        cursors[key] = createCursor(provider);
        changed = true;
      }
    }
    if (changed) store.setCursors(cursors);
  }

  private isRunnable(): boolean {
    const state = useAudioCatalogScanStore.getState();
    const backgroundScanWhilePlaying = settingsStorage.getBackgroundAudioScanWhilePlaying();
    return (
      this.started &&
      this.appState === 'active' &&
      !state.paused &&
      this.foregroundScanKeys.size === 0 &&
      (this.playbackActive ? backgroundScanWhilePlaying : true) &&
      (!state.wifiOnly || this.wifiAvailable)
    );
  }

  private blockedStatus(): 'paused' | 'waiting-network' | 'waiting-playback' | 'waiting-title' | undefined {
    const state = useAudioCatalogScanStore.getState();
    if (!this.started || state.paused || this.appState !== 'active') return 'paused';
    if (this.playbackActive) return 'waiting-playback';
    if (this.foregroundScanKeys.size > 0) return 'waiting-title';
    if (state.wifiOnly && !this.wifiAvailable) return 'waiting-network';
    return undefined;
  }

  private async updateWifiState(): Promise<void> {
    const {wifiOnly} = useAudioCatalogScanStore.getState();
    if (!wifiOnly) {
      this.wifiAvailable = true;
      return;
    }
    if (Date.now() - this.lastWifiCheckAt < WIFI_RECHECK_MS) return;
    this.lastWifiCheckAt = Date.now();
    this.wifiAvailable = await isAudioScanOnWifi();
  }

  private async runLoop(): Promise<void> {
    if (this.loopRunning) return;
    this.loopRunning = true;
    while (this.started) {
      await this.updateWifiState();
      const blocked = this.blockedStatus();
      if (blocked) {
        useAudioCatalogScanStore.getState().setRuntime({status: blocked});
        await this.delay(LOOP_DELAY_MS);
        continue;
      }

      const providers = this.installedProviders();
      useAudioCatalogScanStore.getState().setRuntime({providerCount: providers.length});
      if (providers.length === 0) {
        useAudioCatalogScanStore.getState().setRuntime({status: 'up-to-date'});
        await this.delay(IDLE_DELAY_MS);
        continue;
      }

      const cursor = this.pickNextProvider(providers);
      if (!cursor) {
        useAudioCatalogScanStore.getState().setRuntime({
          status: 'up-to-date',
          currentProviderName: undefined,
          currentTitle: undefined,
        });
        await this.delay(IDLE_DELAY_MS);
        continue;
      }

      const provider = providers.find(item => providerKey(item) === cursor.key);
      if (!provider) continue;
      try {
        await this.processProviderStep(provider, cursor.value);
      } catch (error) {
        if (!this.started) break;
        if (!this.isRunnable()) continue;
        this.scheduleCatalogRetry(provider, cursor.value, error);
      }
      await this.delay(LOOP_DELAY_MS);
    }
    this.loopRunning = false;
  }

  private delay(milliseconds: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, milliseconds));
  }

  private pickNextProvider(
    providers: ProviderExtension[],
  ): {key: string; value: AudioProviderCatalogCursor} | undefined {
    const store = useAudioCatalogScanStore.getState();
    const now = Date.now();
    const start = providers.length
      ? store.roundRobinIndex % providers.length
      : 0;
    for (let offset = 0; offset < providers.length; offset += 1) {
      const index = (start + offset) % providers.length;
      const provider = providers[index];
      const key = providerKey(provider);
      const cursor = store.cursors[key] || createCursor(provider);
      const hasDueRetry = cursor.retries.some(retry => retry.nextRetryAt <= now);
      const passDue = cursor.nextRefreshAt <= now;
      const catalogRetryDue =
        cursor.catalogRetryAt === 0 || cursor.catalogRetryAt <= now;
      if (hasDueRetry || (passDue && catalogRetryDue)) {
        store.setRoundRobinIndex((index + 1) % providers.length);
        return {key, value: cursor};
      }
    }
    return undefined;
  }

  private async processProviderStep(
    provider: ProviderExtension,
    originalCursor: AudioProviderCatalogCursor,
  ): Promise<void> {
    let cursor =
      useAudioCatalogScanStore.getState().cursors[providerKey(provider)] ||
      originalCursor;

    const retryIndex = cursor.retries.findIndex(
      retry => retry.nextRetryAt <= Date.now(),
    );
    if (retryIndex >= 0) {
      await this.scanRetry(provider, cursor, retryIndex);
      return;
    }

    if (cursor.nextRefreshAt > Date.now()) return;
    if (!cursor.catalogs) {
      useAudioCatalogScanStore.getState().setRuntime({
        status: 'scanning',
        currentProviderName: provider.display_name,
        currentTitle: 'Loading catalog',
        lastError: undefined,
      });
      const catalogs = await this.runTimedProviderRequest(signal =>
        providerManager.getCatalog({providerValue: provider.value, signal}),
      );
      cursor = {
        ...cursor,
        catalogs,
        catalogIndex: 0,
        page: 1,
        posts: [],
        postIndex: 0,
        seenPageFingerprints: [],
        catalogRetryAt: 0,
        catalogFailureCount: 0,
      };
      useAudioCatalogScanStore.getState().setCursor(providerKey(provider), cursor);
      return;
    }

    if (cursor.catalogIndex >= cursor.catalogs.length) {
      cursor = {
        ...cursor,
        catalogs: null,
        catalogIndex: 0,
        page: 1,
        posts: [],
        postIndex: 0,
        seenPageFingerprints: [],
        nextRefreshAt: Date.now() + CATALOG_REFRESH_INTERVAL_MS,
        catalogFailureCount: 0,
      };
      useAudioCatalogScanStore.getState().setCursor(providerKey(provider), cursor);
      return;
    }

    if (cursor.postIndex >= cursor.posts.length) {
      const catalog = cursor.catalogs[cursor.catalogIndex];
      if (!catalog) {
        useAudioCatalogScanStore
          .getState()
          .setCursor(providerKey(provider), advanceCatalog(cursor));
        return;
      }

      useAudioCatalogScanStore.getState().setRuntime({
        status: 'scanning',
        currentProviderName: provider.display_name,
        currentTitle: `${catalog.title} · page ${cursor.page}`,
        lastError: undefined,
      });
      const posts = await this.runTimedProviderRequest(signal =>
        providerManager.getPosts({
          filter: catalog.filter,
          page: cursor.page,
          providerValue: provider.value,
          signal,
        }),
      );
      if (posts.length === 0) {
        useAudioCatalogScanStore
          .getState()
          .setCursor(providerKey(provider), advanceCatalog(cursor));
        return;
      }
      const fingerprint = pageFingerprint(posts);
      if (cursor.seenPageFingerprints.includes(fingerprint)) {
        useAudioCatalogScanStore
          .getState()
          .setCursor(providerKey(provider), advanceCatalog(cursor));
        return;
      }
      useAudioCatalogScanStore.getState().setCursor(providerKey(provider), {
        ...cursor,
        page: cursor.page + 1,
        posts,
        postIndex: 0,
        seenPageFingerprints: [
          ...cursor.seenPageFingerprints,
          fingerprint,
        ].slice(-MAX_PAGE_FINGERPRINTS),
        catalogRetryAt: 0,
        catalogFailureCount: 0,
      });
      return;
    }

    const post = cursor.posts[cursor.postIndex];
    if (!post?.link) {
      useAudioCatalogScanStore.getState().setCursor(providerKey(provider), {
        ...cursor,
        postIndex: cursor.postIndex + 1,
        activePostLink: undefined,
        resumePoint: undefined,
      });
      return;
    }
    const cacheKey = audioFormatCacheKey(provider.value, post.link);
    const completedAt =
      useAudioFormatCacheStore.getState().completedAtByScanKey[cacheKey] || 0;
    if (completedAt > 0 && Date.now() - completedAt < AUDIO_FORMAT_SCAN_TTL_MS) {
      useAudioCatalogScanStore.getState().setCursor(providerKey(provider), {
        ...cursor,
        postIndex: cursor.postIndex + 1,
        activePostLink: undefined,
        resumePoint: undefined,
      });
      this.incrementScannedCount();
      return;
    }
    await this.scanPost(provider, cursor, post, false);
  }

  private async scanRetry(
    provider: ProviderExtension,
    cursor: AudioProviderCatalogCursor,
    retryIndex: number,
  ): Promise<void> {
    const retry = cursor.retries[retryIndex];
    if (!retry) return;
    await this.scanPost(provider, cursor, retry.post, true, retryIndex);
  }

  private async scanPost(
    provider: ProviderExtension,
    cursor: AudioProviderCatalogCursor,
    post: Post,
    isRetry: boolean,
    retryIndex?: number,
  ): Promise<void> {
    const key = providerKey(provider);
    const currentRetry = isRetry ? cursor.retries[retryIndex ?? -1] : undefined;
    const resumePoint = isRetry
      ? currentRetry?.resumePoint
      : cursor.activePostLink === post.link
        ? cursor.resumePoint
        : undefined;
    useAudioCatalogScanStore.getState().setRuntime({
      status: 'scanning',
      currentProviderName: provider.display_name,
      currentTitle: post.title,
      lastError: undefined,
    });

    const controller = new AbortController();
    this.activeController = controller;
    try {
      const result = await scanContentAudio({
        provider,
        post,
        signal: controller.signal,
        resumePoint,
        yieldAfterServers: 3,
        shouldYield: () => !this.isRunnable(),
        onCheckpoint: checkpoint => {
          const latest =
            useAudioCatalogScanStore.getState().cursors[key] || cursor;
          if (isRetry && retryIndex != null) {
            const retries = [...latest.retries];
            if (retries[retryIndex]) {
              retries[retryIndex] = {
                ...retries[retryIndex],
                resumePoint: checkpoint.point,
              };
            }
            useAudioCatalogScanStore.getState().setCursor(key, {
              ...latest,
              retries,
            });
          } else {
            useAudioCatalogScanStore.getState().setCursor(key, {
              ...latest,
              activePostLink: post.link,
              resumePoint: checkpoint.point,
            });
          }
        },
      });

      const latest = useAudioCatalogScanStore.getState().cursors[key] || cursor;
      if (result.status === 'yielded' || !this.isRunnable()) {
        useAudioCatalogScanStore.getState().setRuntime({
          status: this.blockedStatus() || 'scanning',
        });
        return;
      }

      this.incrementScannedCount();
      if (isRetry && retryIndex != null) {
        const retries = [...latest.retries];
        if (result.status === 'complete') {
          retries.splice(retryIndex, 1);
        } else if (retries[retryIndex]) {
          const attempts = retries[retryIndex].attempts + 1;
          retries[retryIndex] = {
            ...retries[retryIndex],
            attempts,
            resumePoint: result.checkpoint.point,
            nextRetryAt: Date.now() + nextTitleRetryDelay(attempts),
          };
        }
        useAudioCatalogScanStore.getState().setCursor(key, {
          ...latest,
          retries,
        });
      } else if (result.status === 'complete') {
        useAudioCatalogScanStore.getState().setCursor(key, {
          ...latest,
          postIndex: cursor.postIndex + 1,
          activePostLink: undefined,
          resumePoint: undefined,
          retries: latest.retries.filter(entry => entry.post.link !== post.link),
        });
      } else {
        const retry = this.makeRetry(post, result.checkpoint.point);
        useAudioCatalogScanStore.getState().setCursor(key, {
          ...latest,
          postIndex: cursor.postIndex + 1,
          activePostLink: undefined,
          resumePoint: undefined,
          retries: this.upsertRetry(latest.retries, retry),
        });
      }
    } catch (error) {
      if (controller.signal.aborted && !this.isRunnable()) return;
      const latest = useAudioCatalogScanStore.getState().cursors[key] || cursor;
      const message = error instanceof Error ? error.message : 'Audio scan failed';
      if (isRetry && retryIndex != null) {
        const retries = [...latest.retries];
        const previous = retries[retryIndex];
        if (previous) {
          const attempts = previous.attempts + 1;
          retries[retryIndex] = {
            ...previous,
            attempts,
            nextRetryAt: Date.now() + nextTitleRetryDelay(attempts),
          };
        }
        useAudioCatalogScanStore.getState().setCursor(key, {...latest, retries});
      } else {
        const retry = this.makeRetry(post, latest.resumePoint || resumePoint);
        useAudioCatalogScanStore.getState().setCursor(key, {
          ...latest,
          postIndex: cursor.postIndex + 1,
          activePostLink: undefined,
          resumePoint: undefined,
          retries: this.upsertRetry(latest.retries, retry),
        });
      }
      useAudioCatalogScanStore.getState().setRuntime({
        status: 'error',
        lastError: `${provider.display_name}: ${message}`,
      });
    } finally {
      if (this.activeController === controller) this.activeController = undefined;
    }
  }

  private makeRetry(post: Post, resumePoint?: AudioCatalogRetry['resumePoint']): AudioCatalogRetry {
    return {
      post,
      attempts: 1,
      nextRetryAt: Date.now() + nextTitleRetryDelay(1),
      resumePoint,
    };
  }

  private upsertRetry(
    retries: AudioCatalogRetry[],
    retry: AudioCatalogRetry,
  ): AudioCatalogRetry[] {
    const existingIndex = retries.findIndex(item => item.post.link === retry.post.link);
    if (existingIndex < 0) return [...retries, retry];
    const next = [...retries];
    next[existingIndex] = retry;
    return next;
  }

  private incrementScannedCount(): void {
    const state = useAudioCatalogScanStore.getState();
    state.setRuntime({scannedCount: state.scannedCount + 1});
  }

  private async runTimedProviderRequest<T>(
    run: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const controller = new AbortController();
    this.activeController = controller;
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, PROVIDER_REQUEST_TIMEOUT_MS);
    try {
      return await run(controller.signal);
    } catch (error) {
      if (controller.signal.aborted && !timedOut) throw error;
      if (timedOut) throw new Error('Provider request timed out');
      throw error;
    } finally {
      clearTimeout(timeout);
      if (this.activeController === controller) this.activeController = undefined;
    }
  }

  private scheduleCatalogRetry(
    provider: ProviderExtension,
    cursor: AudioProviderCatalogCursor,
    error: unknown,
  ): void {
    if (!this.isRunnable()) return;
    const failures = cursor.catalogFailureCount + 1;
    const message = error instanceof Error ? error.message : 'Catalog check failed';
    useAudioCatalogScanStore.getState().setCursor(providerKey(provider), {
      ...cursor,
      catalogFailureCount: failures,
      catalogRetryAt: Date.now() + nextCatalogRetryDelay(failures),
    });
    useAudioCatalogScanStore.getState().setRuntime({
      status: 'error',
      currentProviderName: provider.display_name,
      lastError: `${provider.display_name}: ${message}`,
    });
  }
}

export const audioCatalogScanService = new AudioCatalogScanService();
