import {normalizeContentTags} from '../../../lib/contentTags';
import {fitArtworkSize} from '../../../lib/artworkLayout';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import React, {useEffect, useMemo, useState} from 'react';
import {Image, Linking, View, findNodeHandle, useWindowDimensions} from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import {useM3Colors} from '../../../theme/M3PaletteContext';
import {
  isAudioFormatTag,
  isSurroundAudioFormat,
} from '../../../lib/audioFormats';
import SkeletonLoader from '../../../components/Skeleton';
import AppText from '../../../components/ui/Text';
import SynopsisText from './SynopsisText';
import {isTV} from '../../../lib/tv';
import {TVFocusGuide} from '../../../components/tv';
import useTVNavigationStore from '../../../lib/zustand/tvNavigationStore';
import type {CachedAudioFormatSource} from '../../../lib/zustand/audioFormatCacheStore';

export const shouldShowSearchInOverview = ({
  hasFollow,
  hasWeb,
  hasExploreOrTrailer,
}: {
  hasFollow: boolean;
  hasWeb: boolean;
  hasExploreOrTrailer: boolean;
}): boolean => {
  // Save is always shown; move Search to the menu only when 3+ other actions fit on the page.
  const nonSearchActionCount =
    1 +
    (hasFollow ? 1 : 0) +
    (hasWeb ? 1 : 0) +
    (hasExploreOrTrailer ? 1 : 0);
  return nonSearchActionCount < 3;
};

interface ContentOverviewProps {
  backgroundImage?: string;
  audioFormats?: string[];
  audioSources?: CachedAudioFormatSource[];
  audioScanComplete?: boolean;
  audioScanStatus?: string;
  audioScanFailed?: boolean;
  audioSourceAction?: 'play' | 'select';
  onSelectAudioSource?: (source: CachedAudioFormatSource) => void;
  onRetryAudioScan?: () => void;
  /** Sharp artwork fitted at its original ratio over the blurred backdrop. */
  headerPoster?: string;
  headerPosterAspectRatio?: number;
  genres?: string[];
  inLibrary: boolean;
  isFollowing?: boolean;
  isLoading: boolean;
  logo?: string;
  onBack: () => void;
  onFollowShow?: () => void;
  onOpenMenu?: () => void;
  backButtonRef?: React.RefObject<View | null>;
  onBackButtonLayout?: () => void;
  onOpenStory?: () => void;
  exploreRef?: React.RefObject<View | null>;
  onOpenWeb?: () => void;
  onSearchTitle?: () => void;
  onToggleLibrary: () => void;
  onToggleSynopsis: () => void;
  providerName: string;
  rating?: string;
  readMore: boolean;
  runtime?: string;
  synopsis: string;
  synopsisLoading: boolean;
  tags?: string[];
  title?: string;
  trailerUrl?: string;
  year?: string;
}

import {TVFocusable} from '../../../components/tv';

const HeaderIconButton = ({
  icon,
  label,
  onPress,
  focusRef,
  onLayout,
  preferredFocus = true,
}: {
  icon: React.ComponentProps<typeof MaterialCommunityIcons>['name'];
  label: string;
  onPress: () => void;
  focusRef?: React.RefObject<View | null>;
  onLayout?: () => void;
  preferredFocus?: boolean;
}) => {
  const colors = useM3Colors();

  return (
    <TVFocusable
      ref={focusRef}
      onLayout={onLayout}
      onFocus={() => {
        if (isTV && focusRef?.current) {
          const handle = findNodeHandle(focusRef.current);
          if (handle) useTVNavigationStore.getState().setActiveScreenFocusHandle(handle);
        }
      }}
      hasTVPreferredFocus={isTV && preferredFocus}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={{
        alignItems: 'center',
        height: 44,
        justifyContent: 'center',
        width: 44,
      }}>
      <MaterialCommunityIcons name={icon} size={28} color={colors.primary} />
    </TVFocusable>
  );
};

const InfoAction = ({
  icon,
  label,
  onPress,
  focusRef,
}: {
  icon: React.ComponentProps<typeof MaterialCommunityIcons>['name'];
  label: string;
  onPress: () => void;
  focusRef?: React.RefObject<View | null>;
}) => {
  const colors = useM3Colors();

  return (
    <TVFocusable
      ref={focusRef}
      onFocus={() => {
        if (isTV && focusRef?.current) {
          const handle = findNodeHandle(focusRef.current);
          if (handle) {
            useTVNavigationStore.getState().setActiveScreenFocusHandle(handle);
          }
        }
      }}
      accessibilityLabel={label}
      onPress={onPress}
      style={{
        alignItems: 'center',
        flex: 1,
        justifyContent: 'flex-start',
        minHeight: 76,
        paddingHorizontal: 4,
        paddingVertical: 8,
      }}>
      <MaterialCommunityIcons name={icon} size={30} color={colors.primary} />
      <AppText
        role="labelMediumEmphasized"
        numberOfLines={2}
        style={{
          color: colors.onSurfaceVariant,
          marginTop: 9,
          textAlign: 'center',
        }}>
        {label}
      </AppText>
    </TVFocusable>
  );
};

const CompactChip = ({label}: {label: string}) => {
  const colors = useM3Colors();

  return (
    <View
      style={{
        backgroundColor: '#171717',
        borderRadius: 8,
        paddingHorizontal: 9,
        paddingVertical: 5,
      }}>
      <AppText role="labelMediumEmphasized" style={{color: colors.primary}}>
        {label}
      </AppText>
    </View>
  );
};

const AudioFormatChip = ({
  source,
  action,
  onPress,
}: {
  source: CachedAudioFormatSource;
  action: 'play' | 'select';
  onPress: () => void;
}) => (
  <TVFocusable
    accessibilityRole="button"
    accessibilityLabel={`${action === 'play' ? 'Play' : 'Select'} ${source.format}, ${source.qualityLabel}, ${source.label}`}
    onPress={onPress}
    style={{
      backgroundColor: '#111111',
      borderColor: '#6B6B6B',
      borderRadius: 8,
      borderWidth: 1,
      maxWidth: 310,
      minWidth: 180,
      paddingHorizontal: 10,
      paddingVertical: 8,
    }}>
    <AppText
      role="labelSmallEmphasized"
      style={{color: '#FFFFFF', fontSize: 12, letterSpacing: 0.2}}>
      {source.format}
    </AppText>
    <AppText
      role="labelSmall"
      style={{color: '#E2E2E2', fontSize: 10, lineHeight: 14, marginTop: 3}}>
      {source.qualityLabel}
    </AppText>
    <AppText
      role="labelSmallEmphasized"
      style={{color: '#BDBDBD', fontSize: 10, marginTop: 3}}>
      {source.label}
    </AppText>
  </TVFocusable>
);

const ContentOverview = ({
  headerPoster,
  headerPosterAspectRatio,
  audioFormats = [],
  audioSources = [],
  audioScanComplete = false,
  audioScanStatus,
  audioScanFailed = false,
  audioSourceAction = 'play',
  onSelectAudioSource,
  onRetryAudioScan,
  genres,
  inLibrary,
  isFollowing = false,
  isLoading,
  logo,
  onBack,
  onFollowShow,
  onOpenMenu,
  backButtonRef,
  onBackButtonLayout,
  onOpenStory,
  exploreRef,
  onOpenWeb,
  onSearchTitle,
  onToggleLibrary,
  onToggleSynopsis,
  providerName,
  rating,
  readMore,
  runtime,
  synopsis,
  synopsisLoading,
  tags,
  title,
  trailerUrl,
  year,
}: ContentOverviewProps) => {
  const insets = useSafeAreaInsets();
  const {width: screenWidth} = useWindowDimensions();
  const artworkTop = (isTV ? 42 : insets.top + 12) + 8;
  const artworkSize = fitArtworkSize(headerPosterAspectRatio ?? 2 / 3, screenWidth - 48, 340 - artworkTop - 20);
  const colors = useM3Colors();
  const [logoFailed, setLogoFailed] = useState(false);
  const metadata = useMemo(
    () =>
      normalizeContentTags([year, runtime, ...(genres ?? []), ...(tags ?? [])])
        .filter(item => !isAudioFormatTag(item))
        .slice(0, 6),
    [genres, runtime, tags, year],
  );
  const sourcedFormats = useMemo(
    () =>
      new Set(
        audioSources
          .filter(source => isSurroundAudioFormat(source.format))
          .map(source => source.format),
      ),
    [audioSources],
  );
  const surroundAudioSources = useMemo(
    () => audioSources.filter(source => isSurroundAudioFormat(source.format)),
    [audioSources],
  );
  const surroundAudioFormats = useMemo(
    () => audioFormats.filter(isSurroundAudioFormat),
    [audioFormats],
  );
  const unsourcedAudioFormats = useMemo(
    () => surroundAudioFormats.filter(format => !sourcedFormats.has(format)),
    [sourcedFormats, surroundAudioFormats],
  );
  const normalizedRating = rating?.replace(/\s*\/\s*10$/i, '').trim();
  const trimmedTrailerUrl = trailerUrl?.trim();
  const showSearchInline =
    Boolean(onSearchTitle) &&
    shouldShowSearchInOverview({
      hasFollow: Boolean(onFollowShow),
      hasWeb: Boolean(onOpenWeb),
      hasExploreOrTrailer: Boolean(onOpenStory || trimmedTrailerUrl),
    });

  useEffect(() => {
    setLogoFailed(false);
  }, [logo]);

  return (
    <View>
      <View
        style={{
          height: 340,
          overflow: 'hidden',
          width: '100%',
        }}>
        <LinearGradient
          colors={['rgba(0,0,0,0.12)', 'rgba(0,0,0,0.1)', colors.background]}
          locations={[0, 0.58, 1]}
          style={{
            height: 340,
            left: 0,
            position: 'absolute',
            right: 0,
            top: 0,
          }}
        />

        {headerPoster ? (
          <View
            pointerEvents="none"
            style={{
              alignItems: 'center',
              justifyContent: 'center',
              bottom: 20,
              left: 0,
              position: 'absolute',
              right: 0,
              top: artworkTop,
            }}>
            <View
              style={{
                width: artworkSize.width,
                height: artworkSize.height,
                borderRadius: 12,
                elevation: 12,
                overflow: 'hidden',
              }}>
              <Image
                source={{uri: headerPoster}}
                resizeMode="contain"
                resizeMethod="resize"
                style={{height: '100%', width: '100%'}}
              />
            </View>
          </View>
        ) : null}

        {onOpenMenu && (
          <View style={{position: 'absolute', right: 18, top: isTV ? 42 : insets.top + 12, zIndex: 2}}>
            <HeaderIconButton icon="dots-vertical" label="More options" onPress={onOpenMenu} preferredFocus={false} />
          </View>
        )}
        <View
          style={{
            alignItems: 'center',
            flexDirection: 'row',
            left: 12,
            position: 'absolute',
            top: isTV ? 42 : insets.top + 12,
          }}>
          <HeaderIconButton
            focusRef={backButtonRef}
            onLayout={onBackButtonLayout}
            icon="arrow-left"
            label="Go back"
            onPress={onBack}
          />
        </View>
      </View>

      <View style={{backgroundColor: colors.background, paddingHorizontal: 20}}>
        <View
          style={{
            alignItems: 'flex-end',
            flexDirection: 'row',
            gap: 16,
            justifyContent: 'space-between',
          }}>
          <View style={{flex: 1, minWidth: 0}}>
            {isLoading ? (
              <SkeletonLoader show height={38} width={190} marginVertical={0} />
            ) : logo && !logoFailed ? (
              <Image
                source={{uri: logo}}
                onError={() => setLogoFailed(true)}
                resizeMode="contain"
                resizeMethod="resize"
                style={{height: 64, width: 220}}
              />
            ) : (
              <AppText
                role="headlineMediumEmphasized"
                numberOfLines={2}
                style={{color: colors.onBackground}}>
                {title || 'Unknown title'}
              </AppText>
            )}
          </View>
          {normalizedRating ? (
            <View
              style={{
                alignItems: 'baseline',
                flexDirection: 'row',
                paddingBottom: 4,
              }}>
              <AppText
                role="headlineMediumEmphasized"
                style={{color: colors.onBackground}}>
                {normalizedRating}
              </AppText>
              <AppText
                role="titleMediumEmphasized"
                style={{color: colors.onSurfaceVariant}}>
                /10
              </AppText>
            </View>
          ) : null}
        </View>

        {metadata.length > 0 ? (
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              gap: 7,
              marginTop: 16,
            }}>
            {metadata.map(item => (
              <CompactChip key={item} label={item} />
            ))}
          </View>
        ) : null}

        {surroundAudioSources.length > 0 || unsourcedAudioFormats.length > 0 ? (
          <View
            accessibilityLabel="Available audio formats"
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              gap: 7,
              marginTop: metadata.length > 0 ? 10 : 16,
            }}>
            {surroundAudioSources.map(source => (
              <AudioFormatChip
                key={[
                  source.format,
                  source.seasonIndex,
                  source.qualityLabel,
                  source.label,
                  source.server,
                  source.streamQuality,
                  source.streamType,
                  source.episodeLink,
                ].join('-')}
                source={source}
                action={audioSourceAction}
                onPress={() => onSelectAudioSource?.(source)}
              />
            ))}
            {unsourcedAudioFormats.map(format => (
              <CompactChip key={format} label={format} />
            ))}
          </View>
        ) : null}
        {audioScanComplete &&
        surroundAudioSources.length === 0 &&
        unsourcedAudioFormats.length === 0 ? (
          <AppText
            role="labelMedium"
            style={{color: colors.onSurfaceVariant, marginTop: 12}}>
            No audio format details were found for this provider.
          </AppText>
        ) : null}
        {audioScanStatus ? (
          <AppText
            role="labelMedium"
            style={{color: colors.onSurfaceVariant, marginTop: 12}}>
            {audioScanStatus}
          </AppText>
        ) : null}
        {audioScanFailed ? (
          <View style={{marginTop: 10}}>
            <AppText
              role="labelMedium"
              style={{color: colors.onSurfaceVariant, marginBottom: 8}}>
              Some sources could not be checked.
            </AppText>
            {onRetryAudioScan ? (
              <TVFocusable
                accessibilityRole="button"
                accessibilityLabel="Retry audio scan"
                onPress={onRetryAudioScan}
                style={{
                  alignSelf: 'flex-start',
                  backgroundColor: '#1D1D1D',
                  borderRadius: 8,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                }}
                focusedStyle={{backgroundColor: '#333333'}}>
                <AppText
                  role="labelMediumEmphasized"
                  style={{color: colors.primary}}>
                  Retry audio scan
                </AppText>
              </TVFocusable>
            ) : null}
          </View>
        ) : null}
        {audioScanComplete && onRetryAudioScan ? (
          <TVFocusable
            accessibilityRole="button"
            accessibilityLabel="Refresh audio format scan"
            onPress={onRetryAudioScan}
            borderRadius={8}
            style={{
              alignSelf: 'flex-start',
              alignItems: 'center',
              backgroundColor: '#1D1D1D',
              borderRadius: 8,
              flexDirection: 'row',
              gap: 7,
              marginTop: 10,
              paddingHorizontal: 12,
              paddingVertical: 8,
            }}
            focusedStyle={{backgroundColor: '#333333'}}>
            <MaterialCommunityIcons
              name="refresh"
              size={16}
              color={colors.primary}
            />
            <AppText
              role="labelMediumEmphasized"
              style={{color: colors.primary}}>
              Refresh audio details
            </AppText>
          </TVFocusable>
        ) : null}

        <View
          style={{
            alignItems: 'center',
            flexDirection: 'row',
            justifyContent: 'space-between',
            marginTop: 20,
          }}>
          <View style={{alignItems: 'center', flexDirection: 'row', flex: 1}}>
            <AppText
              role="titleLargeEmphasized"
              style={{color: colors.onBackground, marginRight: 12}}>
              Synopsis
            </AppText>
            <AppText
              role="labelLargeEmphasized"
              numberOfLines={1}
              style={{color: colors.primary}}>
              {providerName}
            </AppText>
          </View>
        </View>

        {synopsisLoading ? (
          <View style={{gap: 7, marginTop: 12}}>
            <SkeletonLoader show height={18} width="100%" marginVertical={0} />
            <SkeletonLoader show height={18} width="94%" marginVertical={0} />
            <SkeletonLoader show height={18} width="72%" marginVertical={0} />
          </View>
        ) : (
          <SynopsisText
            synopsis={synopsis}
            expanded={readMore}
            onToggle={onToggleSynopsis}
          />
        )}

        <TVFocusGuide
          trapFocusRight={true}
          style={{
            flexDirection: 'row',
            marginHorizontal: -4,
            marginTop: 18,
          }}>
          {onFollowShow ? (
            <InfoAction
              icon={isFollowing ? 'bell-ring' : 'bell-plus-outline'}
              label={isFollowing ? 'Following' : 'Follow'}
              onPress={onFollowShow}
            />
          ) : null}
          {showSearchInline && onSearchTitle ? (
            <InfoAction icon="magnify" label="Search" onPress={onSearchTitle} />
          ) : null}
          {onOpenWeb ? (
            <InfoAction icon="web" label="Web" onPress={onOpenWeb} />
          ) : null}
          {onOpenStory ? (
            <InfoAction
              icon="book-open-page-variant-outline"
              label="Explore"
              focusRef={exploreRef}
              onPress={onOpenStory}
            />
          ) : trimmedTrailerUrl ? (
            <InfoAction
              icon="movie-play-outline"
              label="Trailer"
              onPress={() => Linking.openURL(trimmedTrailerUrl)}
            />
          ) : null}
          <InfoAction
            icon={inLibrary ? 'bookmark-check' : 'bookmark-plus-outline'}
            label={inLibrary ? 'Saved' : 'Save'}
            onPress={onToggleLibrary}
          />
        </TVFocusGuide>
      </View>
    </View>
  );
};

export default ContentOverview;
