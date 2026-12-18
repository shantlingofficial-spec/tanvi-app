import {isExcludedQuality} from '../../lib/streamQuality';
import {
  getAudioFormatBadges,
  getAudioFormatBadgesFromTracks,
  prioritize1080pCandidates,
} from '../../lib/audioFormats';
import {useFocusEffect, useIsFocused, useNavigation} from '@react-navigation/native';
import {
  NativeStackNavigationProp,
  NativeStackScreenProps,
} from '@react-navigation/native-stack';
import {StatusBar} from 'expo-status-bar';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {BackHandler, FlatList, Image, Linking, RefreshControl, UIManager, View, findNodeHandle} from 'react-native';
import {Toast} from '../../platform/feedback';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import {HomeStackParamList, RootStackParamList, TabStackParamList} from '../../App';
import {downloadOutputExists} from '../../lib/downloadDestination';
import {
  buildOfflinePlayerParamsForDownload,
  findCompletedDownloadForInfo,
} from '../../lib/player/offlineContinueWatching';
import useDownloadsStore from '../../lib/zustand/downloadsStore';
import {isSafeExternalUrl} from '../../lib/sandbox/urlGuard';
import Button from '../../components/ui/Button';
import AppText from '../../components/ui/Text';
import {QueryErrorBoundary} from '../../components/ErrorBoundary';
import SeasonList from '../../components/SeasonList';
import ScreenOverlayHost from '../../components/ScreenOverlayHost';
import LocalEpisodeList from '../../components/local-content/LocalEpisodeList';
import SkeletonLoader from '../../components/Skeleton';
import {useContentDetails} from '../../lib/hooks/useContentInfo';
import {useArtworkShape} from '../../lib/hooks/useHomePageData';
import {useInfoAccent} from '../../lib/hooks/useInfoAccent';
import {providerManager} from '../../lib/services/ProviderManager';
import {remoteDeliveryService} from '../../lib/remote/remoteDeliveryService';
import {openExternalApp, usesExternalApp} from '../../lib/externalApps';
import type {EpisodeLink, Link, Stream} from '../../lib/providers/types';
import {settingsStorage} from '../../lib/storage';
import {createFollowedShowId} from '../../lib/storage/FollowedShowsStorage';
import useContentStore from '../../lib/zustand/contentStore';
import useFollowedShowsStore from '../../lib/zustand/followedShowsStore';
import useWatchListStore from '../../lib/zustand/watchListStore';
import useAudioFormatCacheStore, {
  AUDIO_FORMAT_SCAN_TTL_MS,
  audioFormatCacheKey,
} from '../../lib/zustand/audioFormatCacheStore';
import type {CachedAudioFormatSource} from '../../lib/zustand/audioFormatCacheStore';
import {M3PaletteContext, useM3Colors} from '../../theme/M3PaletteContext';
import type {MaterialColors} from '../../theme/colors';
import {buildDetailPalette} from '../../theme/detailPalette';
import ContentOverview, {
  shouldShowSearchInOverview,
} from './components/ContentOverview';
import AlternateProviderSection, {
  type AlternateProviderMatch,
} from './components/AlternateProviderSection';
import InfoStoryModal from './components/InfoStoryModal';
import LibraryCollectionDialog from '../../components/library/LibraryCollectionDialog';
import FollowShowDialog from '../../components/FollowShowDialog';
import ProviderMetadataDialog from '../../components/metadata/ProviderMetadataDialog';
import LocalMetadataDialog from '../../components/metadata/LocalMetadataDialog';
import InfoSkeleton from './components/InfoSkeleton';
import StatusBarScrim from '../../components/ui/StatusBarScrim';
import {TVFocusGuide} from '../../components/tv';
import {isTV} from '../../lib/tv';
import useTVNavigationStore from '../../lib/zustand/tvNavigationStore';
import {useFloatingTabBarInset} from '../../components/navigation/FloatingTabBarInsetContext';
import {audioCatalogScanService} from '../../lib/services/audioCatalogScanService';

type Props = NativeStackScreenProps<HomeStackParamList, 'Info'>;
const EMPTY_AUDIO_FORMATS: string[] = [];
const EMPTY_AUDIO_SOURCES: CachedAudioFormatSource[] = [];
const isSeriesContent = (type?: string): boolean =>
  !/\b(movie|film)\b/i.test(type || 'series');

interface AudioScanProgress {
  passKey: string;
  resolvedLinks: number;
  totalLinks: number;
  inspectedServers: number;
  totalServers: number;
  foundAudioFormats: number;
  failedChecks: number;
  finished?: boolean;
}

interface AudioScanCandidate {
  candidate: EpisodeLink;
  qualityLabel: string;
  seasonIndex: number;
}

export default function Info({route, navigation}: Props): React.JSX.Element {
  const colors = useM3Colors();
  const floatingTabBarInset = useFloatingTabBarInset();
  const searchNavigation =
    useNavigation<NativeStackNavigationProp<TabStackParamList>>();
  const rootNavigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const provider = useContentStore(state => state.provider);
  const installedProviders = useContentStore(state => state.installedProviders);
  const providerValue = route.params.provider || provider.value;
  const audioFormatKey = audioFormatCacheKey(providerValue, route.params.link);
  const cachedAudioFormats = useAudioFormatCacheStore(
    state => state.formatsByContent[audioFormatKey] || EMPTY_AUDIO_FORMATS,
  );
  const cachedAudioSources = useAudioFormatCacheStore(
    state => state.sourcesByContent[audioFormatKey] || EMPTY_AUDIO_SOURCES,
  );
  const setItemCollections = useWatchListStore(
    state => state.setItemCollections,
  );
  const removeItem = useWatchListStore(state => state.removeItem);
  // Id of the only category, or undefined when there are none or several.
  const onlyCollectionId = useWatchListStore(state =>
    state.collections.length === 1 ? state.collections[0].id : undefined,
  );
  const {
    info,
    meta,
    isLoading,
    isMetaLoading,
    isSynopsisLoading,
    error,
    refetch,
    localTitle,
  } = useContentDetails(route.params.link, providerValue);
  const remoteInLibrary = useWatchListStore(state =>
    state.watchList.some(item => item.link === route.params.link),
  );
  const inLibrary = localTitle ? localTitle.inLibrary !== false : remoteInLibrary;
  const followShowId = createFollowedShowId(providerValue, route.params.link);
  const isFollowing = useFollowedShowsStore(state =>
    state.shows.some(item => item.id === followShowId),
  );
  const [collectionPickerVisible, setCollectionPickerVisible] = useState(false);
  const [followDialogVisible, setFollowDialogVisible] = useState(false);
  const [activeSeasonIndex, setActiveSeasonIndex] = useState(0);
  const [requestedAudioSeason, setRequestedAudioSeason] = useState<{
    index: number;
    requestId: number;
  }>();
  const audioSeasonRequestIdRef = useRef(0);
  const audioScanPassKey = audioFormatKey;
  const audioScanCompletedAt = useAudioFormatCacheStore(
    state => state.completedAtByScanKey[audioScanPassKey] || 0,
  );
  const audioScanComplete =
    audioScanCompletedAt > 0 &&
    Date.now() - audioScanCompletedAt < AUDIO_FORMAT_SCAN_TTL_MS;
  const [activeSeasonEpisodes, setActiveSeasonEpisodes] = useState<
    EpisodeLink[]
  >([]);
  const [audioScanProgress, setAudioScanProgress] =
    useState<AudioScanProgress>();
  const [failedAudioScanPassKey, setFailedAudioScanPassKey] =
    useState<string>();
  const [audioScanRetryCount, setAudioScanRetryCount] = useState(0);
  const audioScanAttemptedKeys = useRef<Set<string>>(new Set());
  const audioScanControllerRef = useRef<{
    key: string;
    controller: AbortController;
  } | null>(null);
  const [metadataMenuVisible, setMetadataMenuVisible] = useState(false);
  const [readMore, setReadMore] = useState(false);
  const [storyVisible, setStoryVisible] = useState(false);
  const screenFocused = useIsFocused();
  const backButtonRef = useRef<View>(null);
  const registerBackFocus = useCallback(() => {
    if (!isTV || !screenFocused) return;
    const handle = findNodeHandle(backButtonRef.current);
    if (handle) useTVNavigationStore.getState().setActiveScreenFocusHandle(handle);
  }, [screenFocused]);

  useFocusEffect(useCallback(() => {
    if (!isTV) return;
    // The back button takes first focus through hasTVPreferredFocus. On return
    // from Player, the focused episode restores itself, so do not move focus.
    return () => {
      const handle = findNodeHandle(backButtonRef.current);
      const store = useTVNavigationStore.getState();
      if (handle && store.activeScreenFocusHandle === handle) {
        store.setActiveScreenFocusHandle(null);
      }
    };
  }, []));
  const exploreRef = useRef<View>(null);
  const closeStory = useCallback(() => {
    setStoryVisible(false);
    if (isTV) {
      setTimeout(() => {
        const handle = findNodeHandle(exploreRef.current);
        if (handle) {
          UIManager.dispatchViewManagerCommand(handle, 'requestTVFocus', []);
        }
      }, 100);
    }
  }, []);
  const [refreshing, setRefreshing] = useState(false);
  const refreshInFlight = useRef(false);
  const lastRefreshTokenRef = useRef<number | undefined>(undefined);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [isAtTop, setIsAtTop] = useState(true);
  const [statusBarScrimVisible, setStatusBarScrimVisible] = useState(false);
  const dynamicInfoAccentEnabled = settingsStorage.isDynamicInfoAccentEnabled();
  const {accent: imageAccent, ready: initialAccentReady} = useInfoAccent({
    poster: route.params.poster,
    background: isMetaLoading ? undefined : meta?.background || info?.image,
    pageKey: JSON.stringify([providerValue, route.params.link]),
    enabled: dynamicInfoAccentEnabled,
  });
  const contentProviderName = useMemo(
    () =>
      providerValue === 'local' ? 'Local content' : installedProviders.find(item => item.value === providerValue)
        ?.display_name || providerValue,
    [installedProviders, providerValue],
  );

  const displayTitle = meta?.name || info?.title;
  const displayLogo = meta?.logo || info?.logo;
  const synopsis =
    meta?.description || info?.synopsis || 'No synopsis available';
  const posterImage =
    info?.poster ||
    meta?.poster ||
    route.params.poster ||
    info?.image ||
    'https://placehold.jp/24/363636/ffffff/500x750.png?text=Aster%20Player';
  const backgroundImage =
    meta?.background ||
    info?.image ||
    'https://placehold.jp/24/363636/ffffff/900x1200.png?text=Aster%20Player';
  // Posters and small images are blurred behind the page, with the sharp
  // poster shown in the header instead of stretched across it.
  const {ready: backdropReady, posterLike: backdropPosterLike, aspectRatio: backdropAspectRatio} =
    useArtworkShape(backgroundImage);

  // Register only while this screen is focused. A hidden screen in a
  // mounted tab or stack must not swallow back presses.
  useFocusEffect(
    useCallback(() => {
      const onBack = () => {
        navigation.goBack();
        return true;
      };
      const sub = BackHandler.addEventListener('hardwareBackPress', onBack);
      return () => sub.remove();
    }, [navigation]),
  );

  const detailColors = useMemo<MaterialColors>(
    () => (imageAccent ? buildDetailPalette(colors, imageAccent) : colors),
    [colors, imageAccent],
  );

  const webUrl = info?.webUrl?.trim();
  const linkList = info?.linkList;
  const providerAudioFormats = useMemo(() => {
    const metadataAudioFormats = Array.isArray(meta?.audioFormats)
      ? meta.audioFormats
      : [];
    const metadataTags = Array.isArray(meta?.tags) ? meta.tags : [];
    const sourceLabels = (linkList ?? []).flatMap(item => [
      item.title,
      item.quality,
      ...(item.audioFormats ?? []),
      ...(item.directLinks ?? []).flatMap(directLink => [
        directLink.title,
        ...(directLink.audioFormats ?? []),
      ]),
    ]);
    return getAudioFormatBadges([
      ...(info?.audioFormats ?? []),
      ...(info?.tags ?? []),
      ...metadataAudioFormats,
      ...metadataTags,
      ...sourceLabels,
    ]);
  }, [info, linkList, meta]);
  const audioFormats = useMemo(
    () =>
      getAudioFormatBadges([
        ...providerAudioFormats,
        ...cachedAudioFormats,
        ...cachedAudioSources.map(source => source.format),
      ]),
    [cachedAudioFormats, cachedAudioSources, providerAudioFormats],
  );
  const audioScanStatus = useMemo(() => {
    if (audioScanProgress?.passKey !== audioScanPassKey) return undefined;
    const status = [];
    if (audioScanProgress.resolvedLinks < audioScanProgress.totalLinks) {
      status.push(
        `Finding source links (${audioScanProgress.resolvedLinks}/${audioScanProgress.totalLinks})`,
      );
    }
    if (audioScanProgress.totalServers > 0) {
      status.push(
        `Checking servers (${audioScanProgress.inspectedServers}/${audioScanProgress.totalServers})`,
      );
    }
    if (audioScanProgress.foundAudioFormats > 0) {
      status.push(`Found ${audioScanProgress.foundAudioFormats} audio formats`);
    }
    if (audioScanProgress.failedChecks > 0) {
      status.push(`Could not check ${audioScanProgress.failedChecks}`);
    }
    if (status.length === 0) return undefined;
    return `${status.join(' · ')}${audioScanProgress.finished ? '' : '…'}`;
  }, [audioScanPassKey, audioScanProgress]);
  const audioScanFailed = failedAudioScanPassKey === audioScanPassKey;
  const retryAudioScan = useCallback(() => {
    const activeScan = audioScanControllerRef.current;
    if (activeScan?.key === audioScanPassKey) {
      activeScan.controller.abort();
      audioScanControllerRef.current = null;
    }
    audioScanAttemptedKeys.current.delete(audioScanPassKey);
    useAudioFormatCacheStore.getState().invalidateScan(audioScanPassKey);
    setAudioScanProgress(undefined);
    setFailedAudioScanPassKey(current =>
      current === audioScanPassKey ? undefined : current,
    );
    setAudioScanRetryCount(count => count + 1);
  }, [audioScanPassKey]);
  const filteredLinkList = useMemo(() => {
    if (!linkList) {
      return [];
    }
    const excludedQualities = settingsStorage.getExcludedQualities();
    const filtered = linkList.filter(
      (item: Link) => !isExcludedQuality(item.quality, excludedQualities),
    );
    return filtered.length > 0 ? filtered : linkList;
  }, [linkList]);

  useEffect(() => {
    const needsForegroundScan =
      screenFocused &&
      !localTitle &&
      providerValue !== 'local' &&
      ((!info && isLoading && !error) ||
        (filteredLinkList.length > 0 &&
          !audioScanComplete &&
          !audioScanFailed));
    audioCatalogScanService.setDetailPriorityActive(needsForegroundScan);
    return () => audioCatalogScanService.setDetailPriorityActive(false);
  }, [
    screenFocused,
    localTitle,
    providerValue,
    info,
    isLoading,
    error,
    filteredLinkList.length,
    audioScanComplete,
    audioScanFailed,
  ]);

  useEffect(() => {
    return () => {
      const activeScan = audioScanControllerRef.current;
      if (activeScan?.key === audioScanPassKey) {
        activeScan.controller.abort();
        audioScanControllerRef.current = null;
      }
      audioScanAttemptedKeys.current.delete(audioScanPassKey);
    };
  }, [audioScanPassKey]);

  useEffect(() => {
    if (screenFocused) return;
    const activeScan = audioScanControllerRef.current;
    if (activeScan) {
      activeScan.controller.abort();
      audioScanControllerRef.current = null;
      audioScanAttemptedKeys.current.delete(activeScan.key);
      setAudioScanProgress(undefined);
    }
  }, [screenFocused]);

  useEffect(() => {
    if (
      !screenFocused ||
      !info ||
      localTitle ||
      providerValue === 'local' ||
      filteredLinkList.length === 0 ||
      audioScanComplete ||
      audioScanAttemptedKeys.current.has(audioScanPassKey)
    ) {
      return;
    }

    audioScanAttemptedKeys.current.add(audioScanPassKey);
    const controller = new AbortController();
    audioScanControllerRef.current = {key: audioScanPassKey, controller};
    setFailedAudioScanPassKey(current =>
      current === audioScanPassKey ? undefined : current,
    );

    const discoveredAudioSources: CachedAudioFormatSource[] = [];
    const scanSources = async () => {
      const isSeries = isSeriesContent(info.type);
      let hadFailures = false;
      let foundAudioFormats = 0;
      let failedChecks = 0;
      const updateProgress = (
        resolvedLinks: number,
        totalLinks: number,
        inspectedServers: number,
        totalServers: number,
      ) => {
        if (controller.signal.aborted) return;
        setAudioScanProgress({
          passKey: audioScanPassKey,
          resolvedLinks,
          totalLinks,
          inspectedServers,
          totalServers,
          foundAudioFormats,
          failedChecks,
        });
      };

      updateProgress(0, filteredLinkList.length, 0, 0);
      const candidateGroups = await Promise.all(
        filteredLinkList.map(async (season, seasonIndex) => {
          const title = String(season.title || '').trim();
          const qualityLabel =
            isSeries && !/\bseason\s*\d+\b/i.test(title)
              ? [`Season ${seasonIndex + 1}`, title]
                  .filter(Boolean)
                  .join(' · ')
              : title;

          if (
            season.directLinks?.length &&
            (!isSeries || !season.episodesLink)
          ) {
            return season.directLinks.map(directLink => ({
              candidate: {
                title: directLink.title || title,
                link: directLink.link,
              },
              qualityLabel: /\b(?:2160p|1440p|1080p|720p|576p|480p|360p|4k)\b/i.test(
                directLink.title || '',
              )
                ? directLink.title
                : qualityLabel,
              seasonIndex,
            } satisfies AudioScanCandidate));
          }

          if (!season.episodesLink) return [];
          try {
            const episodes =
              seasonIndex === activeSeasonIndex && activeSeasonEpisodes.length > 0
                ? activeSeasonEpisodes
                : await providerManager.getEpisodes({
                    url: season.episodesLink,
                    providerValue,
                    signal: controller.signal,
                    silent: true,
                  });
            return episodes.map(candidate => ({
              candidate,
              qualityLabel,
              seasonIndex,
            } satisfies AudioScanCandidate));
          } catch {
            if (!controller.signal.aborted) {
              hadFailures = true;
              failedChecks += 1;
            }
            return [];
          }
        }),
      );
      const candidates = prioritize1080pCandidates(
        candidateGroups.flat(),
        entry => `${entry.qualityLabel} ${entry.candidate.title}`,
      );
      if (controller.signal.aborted) return false;
      if (candidates.length === 0) return !hadFailures;

      let nextCandidateIndex = 0;
      let completedLinks = 0;
      let inspectedServers = 0;
      let totalServers = 0;
      updateProgress(0, candidates.length, inspectedServers, totalServers);

      const resolveCandidate = async (entry: AudioScanCandidate) => {
        const {candidate} = entry;
        let streams: Stream[] = [];
        try {
          streams = await providerManager.getStream({
            link: candidate.link,
            type: info.type || 'series',
            signal: controller.signal,
            providerValue,
          });
        } catch {
          hadFailures = true;
          failedChecks += 1;
        }

        if (controller.signal.aborted) return;
        const availableStreams = streams.flatMap((stream, index) => {
          if (
            !stream?.link ||
            stream.type?.toLowerCase() === 'torrent' ||
            stream.link.toLowerCase().startsWith('magnet:')
          ) {
            return [];
          }
          const streamQuality = String(stream.quality || '').trim();
          const serverLabel = stream.server?.trim() || `Server ${index + 1}`;
          return [{stream, serverLabel, streamQuality, streamIndex: index}];
        });
        totalServers += availableStreams.length;
        completedLinks += 1;
        updateProgress(
          completedLinks,
          candidates.length,
          inspectedServers,
          totalServers,
        );

        for (const streamEntry of availableStreams) {
          if (controller.signal.aborted) return;
          try {
            const inspected = await remoteDeliveryService.inspectTracks(
              streamEntry.stream.link,
              false,
              streamEntry.stream.headers,
              streamEntry.stream.type,
            );
            if (controller.signal.aborted) return;
            const formats = getAudioFormatBadgesFromTracks(
              inspected.audioTracks || [],
            );
            if (formats.length > 0) {
              foundAudioFormats += formats.length;
              const sources = formats.map(format => ({
                format,
                label: streamEntry.serverLabel,
                qualityLabel: entry.qualityLabel || candidate.title,
                seasonIndex: entry.seasonIndex,
                seasonTitle: filteredLinkList[entry.seasonIndex]?.title,
                ...(!isSeries ? {episodeLink: candidate.link} : {}),
                server: streamEntry.stream.server,
                streamQuality: streamEntry.streamQuality,
                streamType: streamEntry.stream.type,
                streamIndex: streamEntry.streamIndex,
              }));
              discoveredAudioSources.push(...sources);
              useAudioFormatCacheStore
                .getState()
                .addSources(audioFormatKey, sources);
            }
          } catch {
            if (!controller.signal.aborted) {
              hadFailures = true;
              failedChecks += 1;
            }
          }
          inspectedServers += 1;
          updateProgress(
            completedLinks,
            candidates.length,
            inspectedServers,
            totalServers,
          );
        }
      };

      const resolveNextCandidate = async (): Promise<void> => {
        while (!controller.signal.aborted) {
          const candidateEntry = candidates[nextCandidateIndex++];
          if (!candidateEntry) return;
          await resolveCandidate(candidateEntry);
        }
      };

      await Promise.all([resolveNextCandidate(), resolveNextCandidate()]);
      if (controller.signal.aborted) return false;
      return !hadFailures;
    };

    const finishScan = (completed: boolean) => {
      if (audioScanControllerRef.current?.controller === controller) {
        audioScanControllerRef.current = null;
      }
      if (!controller.signal.aborted) {
        setAudioScanProgress(current => {
          if (current?.passKey !== audioScanPassKey) return current;
          return completed ? undefined : {...current, finished: true};
        });
        if (completed) {
          const store = useAudioFormatCacheStore.getState();
          store.replaceSources(audioFormatKey, discoveredAudioSources);
          store.markScanComplete(audioScanPassKey);
          setFailedAudioScanPassKey(current =>
            current === audioScanPassKey ? undefined : current,
          );
        } else {
          setFailedAudioScanPassKey(audioScanPassKey);
        }
      }
    };

    scanSources().then(finishScan, () => finishScan(false));
  }, [
    audioFormatKey,
    audioScanPassKey,
    audioScanComplete,
    audioScanRetryCount,
    activeSeasonEpisodes,
    activeSeasonIndex,
    filteredLinkList,
    info,
    localTitle,
    providerValue,
    screenFocused,
  ]);

  // Promise chain instead of try/finally: React Compiler skips any component
  // that contains a finally clause.
  const handleRefresh = useCallback(() => {
    if (refreshInFlight.current) return Promise.resolve();
    refreshInFlight.current = true;
    setRefreshing(true);
    setRefreshVersion(version => version + 1);
    const refresh = localTitle ? refetch() : Promise.race([
      refetch(),
      new Promise(resolve => setTimeout(resolve, 10000)),
    ]);
    return refresh.catch(cause => {
      Toast.show(cause instanceof Error ? cause.message : 'Unable to refresh this title', Toast.LONG);
    }).finally(() => {
      refreshInFlight.current = false;
      setTimeout(() => {
        setRefreshing(false);
      }, 50);
    });
  }, [refetch, localTitle]);

  useEffect(() => {
    const token = route.params.refreshToken;
    if (!token || lastRefreshTokenRef.current === token) {
      return;
    }
    lastRefreshTokenRef.current = token;
    setRefreshVersion(version => version + 1);
    refetch().catch(() => {});
  }, [route.params.refreshToken, refetch]);

  const handleScroll = useCallback((event: any) => {
    const offsetY = event.nativeEvent?.contentOffset?.y ?? 0;
    setStatusBarScrimVisible(offsetY > 12);
    setIsAtTop(offsetY <= 0);
  }, []);

  const toggleLibrary = useCallback(() => {
    if (settingsStorage.isHapticFeedbackEnabled()) {
      ReactNativeHapticFeedback.trigger('effectClick', {
        enableVibrateFallback: true,
        ignoreAndroidSystemSettings: false,
      });
    }
    // With one category, save to it or remove directly. With none or several,
    // ask where to save.
    if (localTitle || !onlyCollectionId) {
      setCollectionPickerVisible(true);
      return;
    }
    if (inLibrary) {
      removeItem(route.params.link);
      return;
    }
    setItemCollections(
      {
        title: displayTitle,
        poster: posterImage,
        link: route.params.link,
        provider: providerValue,
      },
      [onlyCollectionId],
    );
  }, [
    displayTitle,
    localTitle,
    inLibrary,
    onlyCollectionId,
    posterImage,
    providerValue,
    removeItem,
    route.params.link,
    setItemCollections,
  ]);

  const handleActiveSeasonChange = useCallback(
    (_season: Link, index: number, episodes: EpisodeLink[]) => {
      setActiveSeasonIndex(index);
      setActiveSeasonEpisodes(episodes);
    },
    [],
  );

  const openFollowedShowsSettings = useCallback(() => {
    searchNavigation.navigate('SettingsStack', {
      screen: 'FollowedShows',
      initial: false,
    } as never);
  }, [searchNavigation]);

  const searchTitle = useCallback(() => {
    if (!displayTitle) {
      return;
    }
    searchNavigation.navigate('SearchStack', {
      screen: 'SearchResults',
      params: {filter: displayTitle},
    } as never);
  }, [displayTitle, searchNavigation]);

  const handleSelectAlternateProvider = useCallback(
    (match: AlternateProviderMatch) => {
      navigation.replace('Info', {
        link: match.post.link,
        provider: match.provider.value,
        poster: match.post.image,
      });
    },
    [navigation],
  );

  const handleAudioSourcePress = useCallback(
    (source: CachedAudioFormatSource) => {
      if (isSeriesContent(info?.type)) {
        const matchingSeasonIndex = source.seasonTitle
          ? filteredLinkList.findIndex(
              season => season.title === source.seasonTitle,
            )
          : -1;
        audioSeasonRequestIdRef.current += 1;
        setRequestedAudioSeason({
          index:
            matchingSeasonIndex >= 0
              ? matchingSeasonIndex
              : source.seasonIndex,
          requestId: audioSeasonRequestIdRef.current,
        });
        return;
      }

      if (!source.episodeLink) {
        Toast.show('This audio source is no longer available.', Toast.SHORT);
        return;
      }

      const normalizeQuality = (value?: string) =>
        String(value || '').trim().toLowerCase().replace(/p$/, '');
      providerManager
        .getStream({
          link: source.episodeLink,
          type: info?.type || 'movie',
          providerValue,
        })
        .then(streams => {
          const matchesSource = (stream: Stream) =>
            stream.server === source.server &&
            normalizeQuality(stream.quality) ===
              normalizeQuality(source.streamQuality) &&
            String(stream.type || '').toLowerCase() ===
              String(source.streamType || '').toLowerCase();
          const indexedStream =
            source.streamIndex == null ? undefined : streams[source.streamIndex];
          const matchingStreams = streams.filter(matchesSource);
          const selectedStream =
            indexedStream && matchesSource(indexedStream)
              ? indexedStream
              : matchingStreams.length === 1
                ? matchingStreams[0]
                : undefined;
          if (!selectedStream) {
            Toast.show(
              'This audio source is no longer available. Refresh the title and try again.',
              Toast.SHORT,
            );
            return;
          }

          if (usesExternalApp('player')) {
            openExternalApp(
              'player',
              selectedStream.link,
              'video/*',
              selectedStream.headers,
              displayTitle || source.qualityLabel,
            ).catch(() => {
              Toast.show(
                'Unable to open the selected external player.',
                Toast.SHORT,
              );
            });
            return;
          }

          rootNavigation.navigate('Player', {
            linkIndex: 0,
            episodeList: [
              {
                title: displayTitle || source.qualityLabel,
                link: source.episodeLink!,
              },
            ],
            type: info?.type || 'movie',
            primaryTitle: displayTitle,
            secondaryTitle: source.qualityLabel,
            poster: {
              logo: displayLogo,
              poster: posterImage,
              background: backgroundImage,
            },
            providerValue,
            infoUrl: route.params.link,
            initialStream: selectedStream,
          });
        })
        .catch(() => {
          Toast.show(
            'Unable to open this audio source. Refresh the title and try again.',
            Toast.SHORT,
          );
        });
    },
    [
      backgroundImage,
      displayLogo,
      displayTitle,
      info?.type,
      filteredLinkList,
      posterImage,
      providerValue,
      rootNavigation,
      route.params.link,
    ],
  );

  const handleOpenWeb = useCallback(() => {
    if (!webUrl) {
      return;
    }
    if (settingsStorage.isSkipInAppWebview()) {
      if (!isSafeExternalUrl(webUrl)) {
        Toast.show('Unsupported link', Toast.SHORT);
        return;
      }
      Linking.openURL(webUrl).catch(() => {
        Toast.show('Failed to open browser', Toast.SHORT);
      });
    } else {
      navigation.navigate('Webview', {link: webUrl});
    }
  }, [navigation, webUrl]);

  if (error && !info) {
    const downloads = useDownloadsStore.getState().downloads;
    const offlineDownload = findCompletedDownloadForInfo(
      downloads,
      route.params.link,
      providerValue,
    );
    const handlePlayOfflineDownload = async () => {
      if (!offlineDownload) return;
      const exists = await downloadOutputExists(offlineDownload.filePath).catch(
        () => false,
      );
      if (!exists) {
        Toast.show(
          'Downloaded file is no longer available on device',
          Toast.SHORT,
        );
        return;
      }
      const rootNav =
        navigation.getParent<NativeStackNavigationProp<RootStackParamList>>() ||
        (navigation as unknown as NativeStackNavigationProp<RootStackParamList>);
      rootNav.navigate(
        'Player',
        buildOfflinePlayerParamsForDownload(offlineDownload, downloads, {
          alwaysCast: !isTV && settingsStorage.isAlwaysCastMode(),
          fallbackPoster: route.params.poster,
          fallbackProvider: providerValue,
          fallbackInfoUrl: route.params.link,
        }),
      );
    };

    return (
      <View
        style={{
          alignItems: 'center',
          backgroundColor: colors.background,
          flex: 1,
          justifyContent: 'center',
          padding: 24,
        }}>
        <StatusBar style="light" />
        <AppText
          role="headlineSmallEmphasized"
          style={{color: colors.error, textAlign: 'center'}}>
          Failed to load content
        </AppText>
        <AppText
          role="bodyMedium"
          style={{
            color: colors.onSurfaceVariant,
            marginTop: 8,
            textAlign: 'center',
          }}>
          {error.message || 'An unexpected error occurred'}
        </AppText>
        <View style={{flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 10, marginTop: 22}}>
          {offlineDownload ? (
            <Button variant="filled" onPress={handlePlayOfflineDownload}>
              Play downloaded
            </Button>
          ) : null}
          <Button variant="destructive" onPress={handleRefresh}>
            Try again
          </Button>
          <Button variant="tonal" onPress={navigation.goBack}>
            Go back
          </Button>
        </View>
      </View>
    );
  }

  const isContentLoading =
    !info || (dynamicInfoAccentEnabled && !initialAccentReady);
  if (isContentLoading) {
    return (
      <View style={{backgroundColor: '#000000', flex: 1}}>
        <StatusBar style="light" />
        <InfoSkeleton onBack={navigation.goBack} />
      </View>
    );
  }

  const canFollowShow = !localTitle && filteredLinkList.length > 0;
  const hasStory = Boolean(info?.tmdbId || info?.imdbId);
  const trimmedTrailerUrl = info?.trailerUrl?.trim();
  const showSearchInline = shouldShowSearchInOverview({
    hasFollow: canFollowShow,
    hasWeb: Boolean(webUrl),
    hasExploreOrTrailer: hasStory || Boolean(trimmedTrailerUrl),
  });

  return (
    <QueryErrorBoundary>
      <M3PaletteContext.Provider value={detailColors}>
        <View style={{backgroundColor: detailColors.background, flex: 1}}>
          <View
            pointerEvents="none"
            style={{
              height: 340,
              left: 0,
              position: 'absolute',
              right: 0,
              top: 0,
            }}>
            {backdropReady ? (
              <Image
                source={{uri: backgroundImage}}
                resizeMode="cover"
                resizeMethod="resize"
                blurRadius={backdropPosterLike ? 18 : 0}
                style={{
                  height: 340,
                  opacity: backdropPosterLike ? 0.75 : 1,
                  width: '100%',
                }}
              />
            ) : null}
          </View>
          <StatusBarScrim visible={statusBarScrimVisible} />
          <StatusBar style="light" />
          <TVFocusGuide autoFocus={true} trapFocusDown={true} trapFocusRight={true} style={{flex: 1}}>
          <ScreenOverlayHost>
          <FlatList
            style={{backgroundColor: 'transparent'}}
            data={[]}
            keyExtractor={(_, index) => String(index)}
            renderItem={() => null}
            ListHeaderComponent={
              <>
                <ContentOverview
                  backgroundImage={backgroundImage}
                  headerPoster={backdropPosterLike ? backgroundImage : undefined}
                  headerPosterAspectRatio={backdropAspectRatio}
                  audioFormats={audioFormats}
                  audioSources={cachedAudioSources}
                  audioScanComplete={audioScanComplete}
                  audioSourceAction={
                    isSeriesContent(info?.type)
                      ? 'select'
                      : 'play'
                  }
                  onSelectAudioSource={handleAudioSourcePress}
                  audioScanStatus={audioScanStatus}
                  audioScanFailed={audioScanFailed}
                  onRetryAudioScan={retryAudioScan}
                  genres={meta?.genres}
                  inLibrary={inLibrary}
                  isFollowing={isFollowing}
                  isLoading={isLoading && !info}
                  logo={displayLogo}
                  onBack={navigation.goBack}
                  onFollowShow={
                    canFollowShow
                      ? () => setFollowDialogVisible(true)
                      : undefined
                  }
                  onOpenMenu={() => setMetadataMenuVisible(true)}
                  backButtonRef={backButtonRef}
                  onBackButtonLayout={registerBackFocus}
                  onOpenStory={
                    hasStory
                      ? () => setStoryVisible(true)
                      : undefined
                  }
                  exploreRef={exploreRef}
                  onOpenWeb={webUrl ? handleOpenWeb : undefined}
                  onSearchTitle={searchTitle}
                  onToggleLibrary={toggleLibrary}
                  onToggleSynopsis={() => setReadMore(value => !value)}
                  providerName={contentProviderName}
                  rating={meta?.imdbRating || info?.rating}
                  readMore={readMore}
                  runtime={meta?.runtime}
                  synopsis={synopsis}
                  synopsisLoading={isSynopsisLoading}
                  tags={info?.tags}
                  title={displayTitle}
                  trailerUrl={trimmedTrailerUrl}
                  year={meta?.year}
                />
                {info && !localTitle && providerValue !== 'local' ? (
                  <AlternateProviderSection
                    title={displayTitle || info.title}
                    providerValue={providerValue}
                    contentType={info.type}
                    onSelect={handleSelectAlternateProvider}
                  />
                ) : null}
                <View
                  style={{
                    backgroundColor: detailColors.background,
                    paddingHorizontal: 18,
                    paddingTop: 24,
                  }}>
                  {isLoading && !info ? (
                    <View style={{gap: 12}}>
                      <SkeletonLoader show height={28} width={120} />
                      <SkeletonLoader show height={72} width="100%" />
                    </View>
                  ) : localTitle ? (
                    <LocalEpisodeList title={localTitle} />
                  ) : (
                    <SeasonList
                      refreshing={refreshing}
                      refreshVersion={refreshVersion}
                      providerValue={providerValue}
                      LinkList={filteredLinkList}
                      poster={{
                        logo: displayLogo,
                        poster: posterImage,
                        background: backgroundImage,
                      }}
                      type={info?.type || 'series'}
                      metaTitle={displayTitle}
                      imdbId={info?.imdbId}
                      synopsis={synopsis}
                      routeParams={route.params}
                      quickDownload={info?.quickDownload}
                      onActiveSeasonChange={handleActiveSeasonChange}
                      requestedSeason={requestedAudioSeason}
                    />
                  )}
                </View>
              </>
            }
            ListFooterComponent={
              <View
                style={{
                  backgroundColor: detailColors.background,
                  height: 110 + floatingTabBarInset,
                }}
              />
            }
            onScroll={handleScroll}
            scrollEventThrottle={16}
            showsVerticalScrollIndicator={false}
            refreshControl={
              <RefreshControl
                colors={[detailColors.primary]}
                progressBackgroundColor={detailColors.surfaceContainer}
                refreshing={refreshing}
                onRefresh={handleRefresh}
                enabled={isAtTop || refreshing}
              />
            }
          />
          </ScreenOverlayHost>
          </TVFocusGuide>
          <InfoStoryModal
            fallbackBackdrop={backgroundImage}
            fallbackOverview={synopsis}
            fallbackTitle={displayTitle}
            imdbId={info?.imdbId}
            onClose={closeStory}
            tmdbId={info?.tmdbId}
            type={info?.type}
            visible={storyVisible}
          />
          <LibraryCollectionDialog
            visible={collectionPickerVisible}
            onClose={() => setCollectionPickerVisible(false)}
            item={{
              title: displayTitle,
              poster: posterImage,
              link: route.params.link,
              provider: providerValue,
            }}
          />
          {localTitle && <LocalMetadataDialog
            visible={metadataMenuVisible}
            onClose={() => setMetadataMenuVisible(false)}
            title={localTitle}
            onRescan={handleRefresh}
            rescanning={refreshing}
          />}
          {info && !localTitle && <ProviderMetadataDialog
            visible={metadataMenuVisible}
            onClose={() => setMetadataMenuVisible(false)}
            info={info}
            provider={providerValue}
            link={route.params.link}
            onSearchTitle={showSearchInline ? undefined : searchTitle}
          />}
          {!localTitle && filteredLinkList.length > 0 && (
            <FollowShowDialog
              visible={followDialogVisible}
              onClose={() => setFollowDialogVisible(false)}
              link={route.params.link}
              provider={providerValue}
              providerName={contentProviderName}
              title={displayTitle || 'Unknown title'}
              poster={posterImage}
              seasons={filteredLinkList}
              activeSeasonIndex={activeSeasonIndex}
              activeSeasonEpisodes={activeSeasonEpisodes}
              onOpenSettings={openFollowedShowsSettings}
            />
          )}
        </View>
      </M3PaletteContext.Provider>
    </QueryErrorBoundary>
  );
}
