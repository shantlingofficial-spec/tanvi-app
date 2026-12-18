import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import {useQuery} from '@tanstack/react-query';
import React, {useEffect, useMemo, useRef} from 'react';
import {ActivityIndicator, ScrollView, View} from 'react-native';
import {
  getAudioFormatBadgesFromTracks,
  isSurroundAudioFormat,
  prioritize1080pCandidates,
} from '../../../lib/audioFormats';
import {providerManager} from '../../../lib/services/ProviderManager';
import {remoteDeliveryService} from '../../../lib/remote/remoteDeliveryService';
import {audioCatalogScanService} from '../../../lib/services/audioCatalogScanService';
import {useVisibleInstalledProviders} from '../../../lib/hooks/useVisibleProviders';
import type {EpisodeLink, Info, Link, Post, Stream} from '../../../lib/providers/types';
import type {ProviderExtension} from '../../../lib/storage/extensionStorage';
import {mainStorage} from '../../../lib/storage/StorageService';
import useAudioFormatCacheStore, {
  AUDIO_FORMAT_SCAN_TTL_MS,
  audioFormatCacheKey,
} from '../../../lib/zustand/audioFormatCacheStore';
import type {CachedAudioFormatSource} from '../../../lib/zustand/audioFormatCacheStore';
import {useM3Colors} from '../../../theme/M3PaletteContext';
import {TVFocusable, TVFocusGuide} from '../../../components/tv';
import ProviderIcon from '../../../components/ProviderIcon';
import AppText from '../../../components/ui/Text';

export interface AlternateProviderMatch {
  provider: ProviderExtension;
  post: Post;
}

type ProviderSearchStatus =
  | 'checking'
  | 'available'
  | 'no-match'
  | 'unavailable'
  | 'timeout';

interface ProviderSearchResult {
  provider: ProviderExtension;
  status: Exclude<ProviderSearchStatus, 'checking'>;
  post?: Post;
}

interface AlternateProviderSectionProps {
  title: string;
  providerValue: string;
  contentType?: string;
  onSelect: (match: AlternateProviderMatch) => void;
}

const normalizeTitle = (value: string): string =>
  value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[([{](?:19|20)\d{2}[)\]}]/g, ' ')
    .replace(/\s+(?:19|20)\d{2}\s*$/, '')
    .replace(/\b(?:360|480|720|1080|2160)p\b|\b4k\b|\b(?:web[- ]?dl|blu[- ]?ray|bluray|hdr10|hdr|x26[45]|hevc)\b/gi, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');

const MAX_PROVIDER_SEARCHES = 3;
const PROVIDER_SEARCH_TIMEOUT_MS = 12_000;

// A content is already scanned when it has cached audio sources, even if the
// scan ended partially. Re-scanning those every visit is what made the section
// slow, so reuse whatever the cache already knows.
const hasCachedAudioScan = (providerValue: string, postLink: string): boolean => {
  const cache = useAudioFormatCacheStore.getState();
  const cacheKey = audioFormatCacheKey(providerValue, postLink);
  if ((cache.sourcesByContent[cacheKey]?.length ?? 0) > 0) return true;
  const completedAt = cache.completedAtByScanKey[cacheKey] || 0;
  return (
    completedAt > 0 &&
    Date.now() - completedAt < AUDIO_FORMAT_SCAN_TTL_MS
  );
};

const PROVIDER_MATCH_CACHE_PREFIX = 'alternate-provider-matches:v1:';

const hashString = (value: string): string => {
  let hash = 5381;
  for (let i = 0; i < value.length; i++) {
    hash = (hash * 33 + value.charCodeAt(i)) % 4294967296;
  }
  return hash.toString(16);
};

const providerMatchCacheKey = (
  providerValue: string,
  title: string,
  contentType: string | undefined,
  providers: ProviderExtension[],
): string =>
  `${PROVIDER_MATCH_CACHE_PREFIX}${hashString(
    [
      providerValue,
      title.trim().toLowerCase(),
      contentType ?? '',
      ...providers.map(item => `${item.source.author}:${item.value}`),
    ].join('|'),
  )}`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isPersistedPost = (value: unknown): value is Post =>
  isRecord(value) &&
  typeof value.title === 'string' &&
  typeof value.link === 'string' &&
  typeof value.image === 'string';

// Definitive title matches (found / confirmed absent) are persisted to MMKV
// so reopening a synopsis page does not re-search every provider after an
// app restart. Transient timeout/unavailable results are never persisted,
// and entries expire with the same TTL as audio-format scans.
const loadPersistedProviderMatches = (
  cacheKey: string,
  providers: ProviderExtension[],
): ProviderSearchResult[] | undefined => {
  try {
    const raw = mainStorage.getString(cacheKey);
    if (!raw) return undefined;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || typeof parsed.savedAt !== 'number' || !Array.isArray(parsed.matches)) {
      return undefined;
    }
    if (Date.now() - parsed.savedAt >= AUDIO_FORMAT_SCAN_TTL_MS) {
      mainStorage.delete(cacheKey);
      return undefined;
    }
    const byProviderKey = new Map<string, ProviderSearchResult>();
    for (const entry of parsed.matches) {
      if (!isRecord(entry) || typeof entry.providerKey !== 'string') continue;
      const provider = providers.find(
        item => `${item.source.author}:${item.value}` === entry.providerKey,
      );
      if (!provider) continue;
      if (entry.status === 'available' && isPersistedPost(entry.post)) {
        byProviderKey.set(entry.providerKey, {provider, status: 'available', post: entry.post});
      } else if (entry.status === 'no-match') {
        byProviderKey.set(entry.providerKey, {provider, status: 'no-match'});
      }
    }
    if (byProviderKey.size !== providers.length) return undefined;
    return providers.map(item =>
      byProviderKey.get(`${item.source.author}:${item.value}`)!,
    );
  } catch {
    return undefined;
  }
};

const savePersistedProviderMatches = (
  cacheKey: string,
  results: ProviderSearchResult[],
): void => {
  if (!results.every(result => result.status === 'available' || result.status === 'no-match')) {
    return;
  }
  try {
    mainStorage.setString(
      cacheKey,
      JSON.stringify({
        savedAt: Date.now(),
        matches: results.map(result => ({
          providerKey: `${result.provider.source.author}:${result.provider.value}`,
          status: result.status,
          ...(result.post ? {post: result.post} : {}),
        })),
      }),
    );
  } catch (error) {
    console.warn('[AlternateProviders] Match cache save failed:', error);
  }
};

const searchProvider = async (
  provider: ProviderExtension,
  title: string,
  normalizedTitle: string,
  contentType: string | undefined,
  parentSignal: AbortSignal,
): Promise<ProviderSearchResult> => {
  const controller = new AbortController();
  const abortWithParent = () => controller.abort();
  parentSignal.addEventListener('abort', abortWithParent, {once: true});

  let timedOut = false;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>(resolve => {
    timeoutId = setTimeout(() => {
      timedOut = true;
      resolve(null);
      controller.abort();
    }, PROVIDER_SEARCH_TIMEOUT_MS);
  });

  try {
    const posts = await Promise.race([
      providerManager.getSearchPosts({
        searchQuery: title,
        page: 1,
        providerValue: provider.value,
        signal: controller.signal,
      }),
      timeout,
    ]);
    if (parentSignal.aborted) throw new Error('Provider search cancelled');
    if (posts === null) return {provider, status: 'timeout'};

    const post = posts.find(candidate => {
      if (contentType && candidate.type && candidate.type !== contentType) {
        return false;
      }
      return normalizeTitle(candidate.title) === normalizedTitle;
    });
    return post
      ? {provider, post, status: 'available'}
      : {provider, status: 'no-match'};
  } catch (error) {
    if (parentSignal.aborted) throw error;
    return {provider, status: timedOut ? 'timeout' : 'unavailable'};
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    parentSignal.removeEventListener('abort', abortWithParent);
  }
};

const statusLabel = (status: ProviderSearchStatus) => {
  switch (status) {
    case 'checking':
      return 'Checking';
    case 'available':
      return 'Title found · Open';
    case 'no-match':
      return 'No title match';
    case 'timeout':
      return 'Timed out';
    default:
      return 'Unavailable';
  }
};

const statusIcon = (status: ProviderSearchStatus) => {
  switch (status) {
    case 'checking':
      return 'progress-clock';
    case 'available':
      return 'check-circle';
    case 'no-match':
      return 'magnify';
    case 'timeout':
      return 'timer-alert-outline';
    default:
      return 'alert-circle-outline';
  }
};

interface AudioScanCandidate {
  candidate: EpisodeLink;
  qualityLabel: string;
  seasonIndex: number;
  seasonTitle?: string;
}

interface ProviderAudioScanResult {
  providerKey: string;
  status: 'complete' | 'partial' | 'unavailable';
}

const isSeriesContent = (type?: string) =>
  !/\b(movie|film)\b/i.test(type || 'series');

const scanProviderAudio = async (
  match: AlternateProviderMatch,
  signal: AbortSignal,
): Promise<ProviderAudioScanResult> => {
  const {provider, post} = match;
  const cacheKey = audioFormatCacheKey(provider.value, post.link);
  const details: Info = await providerManager.getMetaData({
    link: post.link,
    provider: provider.value,
    signal,
  });
  const isSeries = isSeriesContent(details.type);
  const linkList = Array.isArray(details.linkList) ? details.linkList : [];
  let hadFailures = false;

  const candidateGroups = await Promise.all(
    linkList.map(async (season: Link, seasonIndex) => {
      const seasonTitle = String(season.title || '').trim();
      const seasonQualityLabel =
        isSeries && !/\bseason\s*\d+\b/i.test(seasonTitle)
          ? [`Season ${seasonIndex + 1}`, seasonTitle].filter(Boolean).join(' · ')
          : seasonTitle;

      if (season.directLinks?.length && (!isSeries || !season.episodesLink)) {
        return season.directLinks.map(directLink => ({
          candidate: {
            title: directLink.title || seasonTitle,
            link: directLink.link,
          },
          qualityLabel: /\b(?:2160p|1440p|1080p|720p|576p|480p|360p|4k)\b/i.test(
            directLink.title || '',
          )
            ? directLink.title
            : seasonQualityLabel,
          seasonIndex,
          seasonTitle,
        } satisfies AudioScanCandidate));
      }

      if (!season.episodesLink) return [];
      try {
        const episodes = await providerManager.getEpisodes({
          url: season.episodesLink,
          providerValue: provider.value,
          signal,
          silent: true,
        });
        return episodes.map(candidate => ({
          candidate,
          qualityLabel: seasonQualityLabel,
          seasonIndex,
          seasonTitle,
        } satisfies AudioScanCandidate));
      } catch {
        if (!signal.aborted) hadFailures = true;
        return [];
      }
    }),
  );

  if (signal.aborted) throw new Error('Provider audio scan cancelled');
  const candidates = prioritize1080pCandidates(
    candidateGroups.flat(),
    entry => `${entry.qualityLabel} ${entry.candidate.title}`,
  );
  const discoveredSources: CachedAudioFormatSource[] = [];
  let nextCandidateIndex = 0;

  const resolveCandidate = async (entry: AudioScanCandidate) => {
    let streams: Stream[] = [];
    try {
      streams = await providerManager.getStream({
        link: entry.candidate.link,
        type: details.type || 'series',
        signal,
        providerValue: provider.value,
      });
    } catch {
      if (!signal.aborted) hadFailures = true;
    }
    if (signal.aborted) return;

    for (const [streamIndex, stream] of streams.entries()) {
      if (
        !stream?.link ||
        stream.type?.toLowerCase() === 'torrent' ||
        stream.link.toLowerCase().startsWith('magnet:')
      ) {
        continue;
      }
      try {
        const inspected = await remoteDeliveryService.inspectTracks(
          stream.link,
          false,
          stream.headers,
          stream.type,
        );
        if (signal.aborted) return;
        const formats = getAudioFormatBadgesFromTracks(
          inspected.audioTracks || [],
        );
        if (formats.length === 0) continue;
        const sources = formats.map(format => ({
          format,
          label: stream.server?.trim() || `Server ${streamIndex + 1}`,
          qualityLabel: entry.qualityLabel || entry.candidate.title,
          seasonIndex: entry.seasonIndex,
          seasonTitle: entry.seasonTitle,
          ...(!isSeries ? {episodeLink: entry.candidate.link} : {}),
          server: stream.server,
          streamQuality: String(stream.quality || '').trim(),
          streamType: stream.type,
          streamIndex,
        }));
        discoveredSources.push(...sources);
        useAudioFormatCacheStore.getState().addSources(cacheKey, sources);
      } catch {
        if (!signal.aborted) hadFailures = true;
      }
    }
  };

  const resolveNextCandidate = async () => {
    while (!signal.aborted) {
      const entry = candidates[nextCandidateIndex++];
      if (!entry) return;
      await resolveCandidate(entry);
    }
  };
  await Promise.all([
    resolveNextCandidate(),
    resolveNextCandidate(),
  ]);
  if (signal.aborted) throw new Error('Provider audio scan cancelled');

  if (!hadFailures) {
    const store = useAudioFormatCacheStore.getState();
    store.replaceSources(cacheKey, discoveredSources);
    store.markScanComplete(cacheKey);
  }

  return {
    providerKey: `${provider.source.author}:${provider.value}`,
    status: hadFailures ? 'partial' : 'complete',
  };
};

const AlternateProviderSection = ({
  title,
  providerValue,
  contentType,
  onSelect,
}: AlternateProviderSectionProps) => {
  const colors = useM3Colors();
  const installedProviders = useVisibleInstalledProviders();
  const providers = useMemo(
    () =>
      installedProviders.filter(
        item => item.value !== providerValue && !item.disabled,
      ),
    [installedProviders, providerValue],
  );
  const normalizedTitle = normalizeTitle(title);
  const enabled = Boolean(
    title.trim() && normalizedTitle && providerValue !== 'local' && providers.length,
  );
  const matchCacheKey = providerMatchCacheKey(providerValue, title, contentType, providers);
  const forceMatchRefreshRef = useRef(false);

  const {data: results, isFetching, refetch} = useQuery({
    queryKey: [
      'alternate-provider-title-matches',
      providerValue,
      title.trim(),
      contentType,
      providers.map(item => `${item.source.author}:${item.value}`),
    ],
    enabled,
    staleTime: 5 * 60 * 1000,
    gcTime: 20 * 60 * 1000,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({signal}): Promise<ProviderSearchResult[]> => {
      if (forceMatchRefreshRef.current) {
        forceMatchRefreshRef.current = false;
      } else {
        const persisted = loadPersistedProviderMatches(matchCacheKey, providers);
        if (persisted) return persisted;
      }
      const resultsByIndex: ProviderSearchResult[] = new Array(providers.length);
      let nextIndex = 0;
      const searchNextProvider = async () => {
        while (!signal.aborted) {
          const index = nextIndex++;
          const provider = providers[index];
          if (!provider) return;
          resultsByIndex[index] = await searchProvider(
            provider,
            title.trim(),
            normalizedTitle,
            contentType,
            signal,
          );
        }
      };

      await Promise.all(
        Array.from(
          {length: Math.min(MAX_PROVIDER_SEARCHES, providers.length)},
          searchNextProvider,
        ),
      );
      if (signal.aborted) throw new Error('Provider search cancelled');
      savePersistedProviderMatches(matchCacheKey, resultsByIndex);
      return resultsByIndex;
    },
  });

  const audioSourcesByContent = useAudioFormatCacheStore(
    state => state.sourcesByContent,
  );
  const completedAtByScanKey = useAudioFormatCacheStore(
    state => state.completedAtByScanKey,
  );
  const matchedResults = useMemo(
    () =>
      (results ?? []).filter(
        (result): result is ProviderSearchResult & {post: Post} =>
          result.status === 'available' && Boolean(result.post),
      ),
    [results],
  );
  const pendingAudioScanMatches = matchedResults.filter(
    ({provider, post}) => !hasCachedAudioScan(provider.value, post.link),
  );

  const {isFetching: isScanningAudio} = useQuery({
    queryKey: [
      'alternate-provider-audio-scans',
      providerValue,
      normalizedTitle,
      matchedResults.map(
        ({provider, post}) =>
          `${provider.source.author}:${provider.value}:${post.link}`,
      ),
    ],
    enabled: enabled && pendingAudioScanMatches.length > 0,
    staleTime: query => {
      const scanResults = query.state.data as
        | ProviderAudioScanResult[]
        | undefined;
      return scanResults?.some(result => result.status !== 'complete')
        ? 0
        : AUDIO_FORMAT_SCAN_TTL_MS;
    },
    gcTime: 30 * AUDIO_FORMAT_SCAN_TTL_MS,
    retry: false,
    refetchOnWindowFocus: false,
    queryFn: async ({signal}): Promise<ProviderAudioScanResult[]> => {
      const pendingMatches = pendingAudioScanMatches;
      const scanResults: ProviderAudioScanResult[] = new Array(
        pendingMatches.length,
      );
      let nextIndex = 0;

      const scanNextProvider = async () => {
        while (!signal.aborted) {
          const index = nextIndex++;
          const match = pendingMatches[index];
          if (!match) return;
          try {
            scanResults[index] = await scanProviderAudio(match, signal);
          } catch {
            if (signal.aborted) throw new Error('Provider audio scan cancelled');
            scanResults[index] = {
              providerKey: `${match.provider.source.author}:${match.provider.value}`,
              status: 'unavailable',
            };
          }
        }
      };

      await Promise.all(
        Array.from(
          {length: Math.min(2, pendingMatches.length)},
          scanNextProvider,
        ),
      );
      if (signal.aborted) throw new Error('Provider audio scan cancelled');
      return scanResults;
    },
  });

  const alternateScanPriorityKey = `${providerValue}:${normalizedTitle}`;
  useEffect(() => {
    const needsPriority = enabled && (isFetching || isScanningAudio);
    audioCatalogScanService.setAlternateTitleScanActive(
      alternateScanPriorityKey,
      needsPriority,
    );
    return () =>
      audioCatalogScanService.setAlternateTitleScanActive(
        alternateScanPriorityKey,
        false,
      );
  }, [enabled, alternateScanPriorityKey, isFetching, isScanningAudio]);

  if (!enabled) return null;

  const visibleResults: Array<ProviderSearchResult | {
    provider: ProviderExtension;
    status: 'checking';
  }> = (results ?? providers.map(provider => ({provider, status: 'checking'})))
    .filter(result => result.status !== 'no-match');

  if (visibleResults.length === 0) return null;

  // Providers with cached surround audio (Atmos, DD/DDP 5.1/7.1, DTS) are
  // shown first; stereo-only and not-yet-scanned providers follow in their
  // original provider order (stable sort).
  const rankedResults = [...visibleResults].sort((a, b) => {
    const rank = (result: (typeof visibleResults)[number]): number => {
      if (result.status !== 'available' || !result.post) return 1;
      const key = audioFormatCacheKey(result.provider.value, result.post.link);
      return (audioSourcesByContent[key] ?? []).some(source =>
        isSurroundAudioFormat(source.format),
      )
        ? 0
        : 1;
    };
    return rank(a) - rank(b);
  });

  return (
    <TVFocusGuide
      autoFocus={false}
      style={{gap: 10, marginTop: 18, overflow: 'visible'}}>
      <View
        style={{
          alignItems: 'center',
          flexDirection: 'row',
          justifyContent: 'space-between',
          paddingHorizontal: 20,
        }}>
        <View style={{flex: 1, minWidth: 0}}>
          <AppText role="titleLargeEmphasized" style={{color: '#FFFFFF'}}>
            Other providers
          </AppText>
          <AppText role="bodySmall" style={{color: colors.onSurfaceVariant}}>
            Tap a provider to view its sources; badges show surround audio.
          </AppText>
        </View>
        <View style={{alignItems: 'center', flexDirection: 'row', gap: 10}}>
          {isFetching ? <ActivityIndicator size="small" color={colors.primary} /> : null}
          <TVFocusable
            accessibilityRole="button"
            accessibilityLabel="Retry provider check"
            disabled={isFetching}
            onPress={() => {
              // Bypass the persisted 7-day cache so Retry always re-searches.
              forceMatchRefreshRef.current = true;
              refetch().catch(() => undefined);
            }}
            borderRadius={8}
            style={{
              alignItems: 'center',
              backgroundColor: colors.surfaceContainerHigh,
              borderRadius: 8,
              flexDirection: 'row',
              gap: 6,
              paddingHorizontal: 10,
              paddingVertical: 8,
            }}
            focusedStyle={{backgroundColor: colors.surfaceContainerHighest}}>
            <MaterialCommunityIcons
              name="refresh"
              size={16}
              color={colors.primary}
            />
            <AppText role="labelMediumEmphasized" style={{color: colors.primary}}>
              Retry
            </AppText>
          </TVFocusable>
        </View>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{gap: 10, paddingHorizontal: 20}}>
        {rankedResults.map(result => {
          const available = result.status === 'available' && Boolean(result.post);
          const contentCacheKey =
            result.status === 'available' && result.post
            ? audioFormatCacheKey(result.provider.value, result.post.link)
            : undefined;
          const surroundFormats = contentCacheKey
            ? [
                ...new Set(
                  (audioSourcesByContent[contentCacheKey] ?? [])
                    .filter(source => isSurroundAudioFormat(source.format))
                    .map(source => source.format),
                ),
              ]
            : [];
          const scanCompletedAt = contentCacheKey
            ? completedAtByScanKey[contentCacheKey] || 0
            : 0;
          const isAudioScanComplete =
            scanCompletedAt > 0 &&
            Date.now() - scanCompletedAt < AUDIO_FORMAT_SCAN_TTL_MS;
          const isAudioScanPending =
            available && isScanningAudio && !isAudioScanComplete;
          const content = (
            <View
              style={{
                alignItems: 'center',
                backgroundColor: '#171717',
                borderColor: available ? colors.primary : '#3A3A3A',
                borderRadius: 10,
                borderWidth: available ? 1.5 : 1,
                flexDirection: 'row',
                gap: 12,
                minHeight: surroundFormats.length > 0 ? 94 : 72,
                paddingHorizontal: 12,
                paddingVertical: 10,
                width: 270,
              }}>
              <ProviderIcon
                uri={result.provider.icon}
                name={result.provider.display_name}
                size={38}
                background="#262626"
                color={colors.primary}
              />
              <View style={{flex: 1, minWidth: 0}}>
                <AppText
                  role="bodyLargeEmphasized"
                  numberOfLines={1}
                  style={{color: '#FFFFFF'}}>
                  {result.provider.display_name}
                </AppText>
                <View
                  style={{
                    alignItems: 'center',
                    flexDirection: 'row',
                    gap: 5,
                    marginTop: 3,
                  }}>
                  {result.status === 'checking' ? (
                    <ActivityIndicator size={11} color={colors.primary} />
                  ) : (
                    <MaterialCommunityIcons
                      name={statusIcon(result.status) as any}
                      size={14}
                      color={
                        result.status === 'available'
                          ? colors.primary
                          : result.status === 'unavailable' || result.status === 'timeout'
                            ? colors.error
                            : colors.onSurfaceVariant
                      }
                    />
                  )}
                  <AppText
                    role="bodySmall"
                    numberOfLines={1}
                    style={{color: colors.onSurfaceVariant, flexShrink: 1}}>
                    {statusLabel(result.status)}
                  </AppText>
                  {isAudioScanPending ? (
                    <AppText
                      role="labelSmall"
                      numberOfLines={1}
                      style={{color: colors.onSurfaceVariant, flexShrink: 1}}>
                      · Checking audio
                    </AppText>
                  ) : null}
                </View>
                {surroundFormats.length > 0 ? (
                  <View
                    style={{
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      gap: 4,
                      marginTop: 6,
                    }}>
                    {surroundFormats.map(format => (
                      <View
                        key={format}
                        style={{
                          backgroundColor: '#242424',
                          borderColor: '#555555',
                          borderRadius: 5,
                          borderWidth: 1,
                          maxWidth: '100%',
                          paddingHorizontal: 5,
                          paddingVertical: 2,
                        }}>
                        <AppText
                          role="labelSmallEmphasized"
                          numberOfLines={2}
                          style={{
                            color: colors.primary,
                            fontSize: 9,
                            lineHeight: 12,
                          }}>
                          {format}
                        </AppText>
                      </View>
                    ))}
                  </View>
                ) : null}
              </View>
            </View>
          );

          if (available && result.post) {
            return (
              <TVFocusable
                key={`${result.provider.source.author}:${result.provider.value}`}
                accessibilityRole="button"
                accessibilityLabel={`Open ${title} on ${result.provider.display_name}`}
                onPress={() => onSelect({provider: result.provider, post: result.post!})}
                borderRadius={10}
                focusScale={1.03}
                focusedStyle={{borderColor: colors.primary}}>
                {content}
              </TVFocusable>
            );
          }

          return (
            <View key={`${result.provider.source.author}:${result.provider.value}`}>
              {content}
            </View>
          );
        })}
      </ScrollView>
    </TVFocusGuide>
  );
};

export default React.memo(AlternateProviderSection);
