import {normalizeContentTags} from '../lib/contentTags';
import {fitArtworkSize} from '../lib/artworkLayout';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import {settingsStorage} from '../lib/storage';
import {useIsFocused, useNavigation} from '@react-navigation/native';
import {NativeStackNavigationProp} from '@react-navigation/native-stack';
import React, {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  useWindowDimensions,
  AppState,
  Platform,
  Image,
  Modal,
  Pressable,
  ScrollView,
  View,
  findNodeHandle,
  Keyboard,
} from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import {Gesture, GestureDetector} from 'react-native-gesture-handler';
import Animated, {
  FadeIn,
  FadeInDown,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import {SafeAreaView, useSafeAreaInsets} from 'react-native-safe-area-context';
import {HomeStackParamList} from '../App';
import {
  useArtworkShape,
  useHeroMetadata,
  useHeroRotation,
} from '../lib/hooks/useHomePageData';
import {useBrowsingProvider} from '../lib/hooks/useVisibleProviders';
import useHeroStore from '../lib/zustand/herostore';
import useWatchListStore, {type WatchList} from '../lib/zustand/watchListStore';
import useNavigationPreferencesStore from '../lib/zustand/navigationPreferencesStore';
import LibraryCollectionDialog from './library/LibraryCollectionDialog';
import {useM3Colors} from '../theme/M3PaletteContext';
import {Toast} from '../platform/feedback';
import {restartApp} from '../lib/restartApp';
import {
  fetchIMDbSuggestions,
  type IMDbSuggestion,
} from '../lib/services/imdbSuggestions';
import {sanitizeSearchQuery} from '../lib/utils/helpers';
import SearchSuggestions from './search/SearchSuggestions';
import Button from './ui/Button';
import SearchField, {type SearchFieldRef} from './ui/SearchField';
import AppText from './ui/Text';
import {isTV} from '../lib/tv';
import {TVFocusable, TVFocusGuide} from './tv';
import {recognizeSpeech} from '../lib/voiceSearch';
import {useTVFocusBorderColor} from '../lib/tv/useTVFocusBorderColor';

interface HeroProps {
  isDrawerOpen: boolean;
  isVisible?: boolean;
  onOpenDrawer: () => void;
}

const HERO_HEIGHT = 500;
const HERO_CONTENT_BOTTOM = 22;
const MIN_POSTER_HEIGHT = 110;
const HERO_CATEGORIES = [
  {label: 'TV Shows', filter: 'series'},
  {label: 'Movies', filter: 'movie'},
  {label: 'New & Hot', filter: 'new'},
];

const useAppActive = () => {
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state =>
      setActive(state === 'active'),
    );
    return () => subscription.remove();
  }, []);
  return active;
};

const HeroTopButton = React.forwardRef<
  View,
  {
    disabled?: boolean;
    filled?: boolean;
    labelText?: string;
    icon: React.ComponentProps<typeof MaterialCommunityIcons>['name'];
    iconColor: string;
    label: string;
    onPress: () => void;
    nextFocusDown?: number | null;
    nextFocusLeft?: number | null;
    nextFocusRight?: number | null;
    nextFocusUp?: number | null;
    hasTVPreferredFocus?: boolean;
    onLayout?: (event: any) => void;
  }
>(
  (
    {
      disabled = false,
      filled = false,
      labelText,
      icon,
      iconColor,
      label,
      onPress,
      nextFocusDown,
      nextFocusLeft,
      nextFocusRight,
      nextFocusUp,
      hasTVPreferredFocus,
      onLayout,
    },
    ref,
  ) => {
    const focusBorderColor = useTVFocusBorderColor();

    if (isTV) {
      return (
        <TVFocusable
          ref={ref}
          onLayout={onLayout}
          accessibilityLabel={label}
          accessibilityRole="button"
          disabled={disabled}
          hasTVPreferredFocus={hasTVPreferredFocus}
          nextFocusDown={nextFocusDown}
          nextFocusLeft={nextFocusLeft}
          nextFocusRight={nextFocusRight}
          nextFocusUp={nextFocusUp}
          onPress={onPress}
          borderRadius={24}
          focusScale={1.18}
          focusBorderColor={focusBorderColor}
          style={{
            alignItems: 'center',
            backgroundColor: filled ? '#282828' : 'rgba(0, 0, 0, 0.45)',
            borderColor: filled ? '#404040' : 'rgba(255, 255, 255, 0.15)',
            borderRadius: labelText ? 4 : 24,
            borderWidth: 1,
            flexDirection: labelText ? 'row' : undefined,
            gap: labelText ? 8 : undefined,
            height: labelText ? 42 : 48,
            justifyContent: 'center',
            opacity: disabled ? 0 : 1,
            paddingHorizontal: labelText ? 14 : 0,
            width: labelText ? 132 : 48,
          }}>
          {({focused}) => (
            <>
              <MaterialCommunityIcons
                name={icon}
                size={labelText ? 22 : 28}
                color={filled ? '#FFFFFF' : focused ? '#FFFFFF' : iconColor}
              />
              {labelText ? (
                <AppText
                  role="labelLargeEmphasized"
                  style={{color: '#FFFFFF'}}>
                  {labelText}
                </AppText>
              ) : null}
            </>
          )}
        </TVFocusable>
      );
    }

    return (
      <Pressable
        ref={ref as any}
        onLayout={onLayout}
        accessibilityLabel={label}
        accessibilityRole="button"
        disabled={disabled}
        onPress={onPress}
        android_ripple={{color: filled ? 'rgba(0,0,0,0.16)' : 'rgba(255,255,255,0.18)', borderless: false}}
        style={{
          backgroundColor: filled ? '#282828' : undefined,
          borderRadius: filled ? (labelText ? 4 : 24) : undefined,
          borderColor: filled ? '#404040' : undefined,
          borderWidth: filled ? 1 : 0,
          alignItems: 'center',
          flexDirection: labelText ? 'row' : undefined,
          gap: labelText ? 8 : undefined,
          height: labelText ? 42 : 48,
          justifyContent: 'center',
          opacity: disabled ? 0 : 1,
          overflow: 'hidden',
          paddingHorizontal: labelText ? 14 : 0,
          width: labelText ? 132 : 48,
        }}>
        <MaterialCommunityIcons
          name={icon}
          size={labelText ? 22 : filled ? 26 : 30}
          color={filled ? '#FFFFFF' : iconColor}
        />
        {labelText ? (
          <AppText role="labelLargeEmphasized" style={{color: '#FFFFFF'}}>
            {labelText}
          </AppText>
        ) : null}
      </Pressable>
    );
  },
);

const Hero = memo(
  ({isDrawerOpen, isVisible = true, onOpenDrawer}: HeroProps) => {
    const colors = useM3Colors();
    const insets = useSafeAreaInsets();
    const [logoFailed, setLogoFailed] = useState(false);
    const [searchActive, setSearchActive] = useState(false);
    const [libraryItem, setLibraryItem] = useState<WatchList | null>(null);
    const [searchText, setSearchText] = useState('');
    const [suggestions, setSuggestions] = useState<IMDbSuggestion[]>([]);
    const searchFieldRef = useRef<SearchFieldRef>(null);
    const hamburgerRef = useRef<View>(null);
    const searchRef = useRef<View>(null);
    const modeToggleRef = useRef<View>(null);
    const modeToggleBusyRef = useRef(false);
    const watchNowRef = useRef<View>(null);

    const [hamburgerNode, setHamburgerNode] = useState<number | null>(null);
    const [searchNode, setSearchNode] = useState<number | null>(null);
    const [modeToggleNode, setModeToggleNode] = useState<number | null>(null);
    const [watchNowNode, setWatchNowNode] = useState<number | null>(null);
    const categoryRefs = useRef<Array<View | null>>([]);
    const [categoryNodes, setCategoryNodes] = useState<Array<number | null>>([]);

    const updateHamburgerNode = useCallback(() => {
      if (!isTV) return;
      if (hamburgerRef.current) {
        const handle = findNodeHandle(hamburgerRef.current);
        if (handle) setHamburgerNode(handle);
      }
    }, []);

    const updateSearchNode = useCallback(() => {
      if (!isTV) return;
      if (searchRef.current) {
        const handle = findNodeHandle(searchRef.current);
        if (handle) setSearchNode(handle);
      }
    }, []);

    const updateModeToggleNode = useCallback(() => {
      if (!isTV) return;
      if (modeToggleRef.current) {
        const handle = findNodeHandle(modeToggleRef.current);
        if (handle) setModeToggleNode(handle);
      }
    }, []);

    const updateWatchNowNode = useCallback(() => {
      if (!isTV) return;
      if (watchNowRef.current) {
        const handle = findNodeHandle(watchNowRef.current);
        if (handle) setWatchNowNode(handle);
      }
    }, []);

    const updateCategoryNode = useCallback((index: number) => {
      if (!isTV) return;
      const ref = categoryRefs.current[index];
      if (!ref) return;
      const handle = findNodeHandle(ref);
      if (handle) {
        setCategoryNodes(previous => {
          const next = [...previous];
          next[index] = handle;
          return next;
        });
      }
    }, []);

    useEffect(() => {
      if (!isTV) return;
      const t = setTimeout(() => {
        updateHamburgerNode();
        updateSearchNode();
        updateModeToggleNode();
        updateWatchNowNode();
        HERO_CATEGORIES.forEach((_, index) => updateCategoryNode(index));
      }, 150);
      return () => clearTimeout(t);
    }, [
      updateHamburgerNode,
      updateSearchNode,
      updateModeToggleNode,
      updateWatchNowNode,
      updateCategoryNode,
      isDrawerOpen,
    ]);

    // TV/Mobile preview toggle: isTV is fixed at startup (see
    // lib/tv/constants), so switching persists the override and reloads
    // the app into the other mode — same pattern as Force TV in Appearance.
    const handleModeToggle = useCallback(async () => {
      if (modeToggleBusyRef.current) return;
      modeToggleBusyRef.current = true;
      const nextIsTV = !isTV;
      settingsStorage.setForceMobileModeEnabled?.(!nextIsTV);
      if (!Platform.isTV) {
        settingsStorage.setForceTVModeEnabled?.(nextIsTV);
      }
      Toast.show(
        nextIsTV ? 'Restarting in TV mode…' : 'Restarting in Mobile mode…',
        Toast.LONG,
      );
      const restarted = await restartApp(
        nextIsTV ? 'TV mode' : 'Mobile mode on TV',
      );
      if (!restarted) {
        Toast.show('Restart TANVI to apply the new mode', Toast.LONG);
      }
    }, []);

    const provider = useBrowsingProvider();
    const heroes = useHeroStore(state => state.heroes);
    const isFocused = useIsFocused();
    const appActive = useAppActive();
    const {
      post: hero,
      activeIndex,
      readyLinks,
      step,
    } = useHeroRotation(
      heroes,
      provider.value,
      searchActive || !!libraryItem || isDrawerOpen || !isVisible || !isFocused || !appActive,
    );
    const navigation =
      useNavigation<NativeStackNavigationProp<HomeStackParamList>>();

    // Horizontal swipe changes the hero. The artwork follows the finger a
    // little, then springs back while the next hero fades in.
    const dragX = useSharedValue(0);
    const canSwipe = !isTV && readyLinks.length > 1;
    const swipeGesture = useMemo(
      () =>
        Gesture.Pan()
          .enabled(canSwipe)
          .activeOffsetX([-15, 15])
          .failOffsetY([-12, 12])
          .onUpdate(event => {
            dragX.set(event.translationX * 0.35);
          })
          .onEnd(event => {
            const passed =
              Math.abs(event.translationX) > 60 ||
              Math.abs(event.velocityX) > 600;
            if (passed) {
              runOnJS(step)(event.translationX < 0 ? 1 : -1);
            }
            dragX.set(withSpring(0, {damping: 20, stiffness: 220}));
          })
          .onFinalize(() => {
            if (dragX.get() !== 0) {
              dragX.set(withSpring(0, {damping: 20, stiffness: 220}));
            }
          }),
      [canSwipe, dragX, step],
    );
    const dragStyle = useAnimatedStyle(() => ({
      opacity: 1 - Math.min(Math.abs(dragX.get()) / 300, 0.35),
      transform: [{translateX: dragX.get()}],
    }));
    const {data: heroData} = useHeroMetadata(
      hero?.link || '',
      provider.value,
    );

    const showHeroLibraryButton = useNavigationPreferencesStore(
      state => state.showHeroLibraryButton,
    );
    const showHamburgerMenu = useNavigationPreferencesStore(
      state => state.showHamburgerMenu ?? true,
    );
    const disableDrawer = useNavigationPreferencesStore(
      state => Boolean(state.disableDrawer),
    );
    const showMenuButton = showHamburgerMenu && (isTV || !disableDrawer);
    const effectiveHamburgerNode = showMenuButton ? hamburgerNode : null;
    const topFocusNode = effectiveHamburgerNode ?? searchNode ?? undefined;
    const firstCategoryNode = categoryNodes[0] ?? undefined;
    const lastCategoryNode =
      categoryNodes[HERO_CATEGORIES.length - 1] ?? undefined;
    const inLibrary = useWatchListStore(
      state =>
        showHeroLibraryButton && state.watchList.some(item => item.link === hero?.link),
    );

    const toggleLibrary = () => {
      if (!hero?.link || !provider.value) {
        return;
      }
      if (settingsStorage.isHapticFeedbackEnabled()) {
        ReactNativeHapticFeedback.trigger('effectTick', {
          enableVibrateFallback: true,
          ignoreAndroidSystemSettings: false,
        });
      }
      const item = {
        title: heroData?.title || hero.title,
        poster: heroData?.poster || heroData?.image || hero.image || '',
        link: hero.link,
        provider: provider.value,
      };
      const {collections, removeItem, setItemCollections} =
        useWatchListStore.getState();
      if (collections.length !== 1) {
        setLibraryItem(item);
      } else if (inLibrary) {
        removeItem(item.link);
      } else {
        setItemCollections(item, [collections[0].id]);
      }
    };

    const imageSource = useMemo(
      () => ({
        uri:
          heroData?.background ||
          heroData?.image ||
          heroData?.poster ||
          hero?.image ||
          '',
      }),
      [hero?.image, heroData],
    );
    const imageUri = imageSource.uri;
    // Posters and small images are shown blurred instead of stretched sharp.
    // The image is drawn once its size is known, so it never jumps from sharp
    // to blurred.
    const {ready: artworkReady, posterLike, aspectRatio} = useArtworkShape(imageUri);
    const {width: viewportWidth} = useWindowDimensions();
    // The title block waits for the same measurement, so it appears once at
    // its final size instead of shrinking when poster mode kicks in.
    const textReady = !imageUri || artworkReady;
    // The poster fills the space between the top buttons and the title block.
    // It is left out when that space is too small to show it well.
    const [contentHeight, setContentHeight] = useState(0);
    // Poster mode also uses a smaller logo and title to leave it more room.
    const posterTop = insets.top + 8;
    const posterBottom = HERO_CONTENT_BOTTOM + contentHeight + 10;
    const posterSize = fitArtworkSize(aspectRatio ?? 2 / 3, viewportWidth - 48,
      Math.max(0, HERO_HEIGHT - posterTop - posterBottom));
    const showPoster =
      posterLike &&
      contentHeight > 0 &&
      HERO_HEIGHT - posterTop - posterBottom >= MIN_POSTER_HEIGHT;

    useEffect(() => {
      setLogoFailed(false);
    }, [heroData?.logo]);

    useEffect(() => {
      if (!searchActive) {
        return;
      }
      const frame = requestAnimationFrame(() =>
        searchFieldRef.current?.focus(),
      );
      return () => cancelAnimationFrame(frame);
    }, [searchActive]);

    const suppressSuggestionsRef = useRef(false);

    const handleTextChange = useCallback((text: string) => {
      suppressSuggestionsRef.current = false;
      setSearchText(text);
    }, []);

    const submitProviderSearch = useCallback(
      (value: string) => {
        Keyboard.dismiss();
        const query = value.trim();
        if (!query) {
          return;
        }
        setSearchActive(false);
        setSearchText('');
        setSuggestions([]);
        if (/^https?:\/\//i.test(query)) {
          navigation.navigate('Info', {
            link: query,
            provider: provider.value,
          });
          return;
        }
        navigation.navigate('ScrollList', {
          providerValue: provider.value,
          filter: query,
          title: provider.display_name,
          isSearch: true,
        });
      },
      [navigation, provider.display_name, provider.value],
    );

    const handleVoiceSearch = useCallback(async () => {
      const query = await recognizeSpeech();
      if (!query) {
        Toast.show('Voice search cancelled or unavailable', Toast.LONG);
        return;
      }
      submitProviderSearch(query);
    }, [submitProviderSearch]);

    const handleSelectSuggestion = useCallback(
      (title: string) => {
        const cleanTitle = sanitizeSearchQuery(title);
        Keyboard.dismiss();
        suppressSuggestionsRef.current = true;
        setSuggestions([]);
        setSearchText(cleanTitle);
        submitProviderSearch(cleanTitle);
      },
      [submitProviderSearch],
    );

    // Fill the field for editing; suggestions refresh for the new text.
    const handleFillSuggestion = useCallback((title: string) => {
      setSearchText(sanitizeSearchQuery(title));
    }, []);

    const browseCategory = useCallback(
      (filter: string, title: string) => {
        navigation.navigate('ScrollList', {
          providerValue: provider.value,
          filter,
          title,
          isSearch: true,
        });
      },
      [navigation, provider.value],
    );

    // Debounced IMDb search suggestions for home page search. The timer lives in
    // the effect so the component stays compatible with React Compiler.
    useEffect(() => {
      if (!searchActive || searchText.trim().length < 2) {
        setSuggestions([]);
        return;
      }
      let cancelled = false;
      const timer = setTimeout(async () => {
        if (suppressSuggestionsRef.current) {
          setSuggestions([]);
          return;
        }
        const results = await fetchIMDbSuggestions(searchText.trim());
        if (!cancelled) {
          setSuggestions(results);
        }
      }, 250);
      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }, [searchText, searchActive]);

    const genres = useMemo(
      // Poster mode keeps genres to one short row to leave the poster room.
      () =>
        normalizeContentTags(heroData?.genre || heroData?.tags || []).slice(0, posterLike ? 2 : 3),
      [heroData, posterLike],
    );
    const openDetails = useCallback(() => {
      if (!hero?.link) {
        return;
      }
      navigation.navigate('Info', {
        link: hero.link,
        provider: provider.value,
        poster: heroData?.poster || heroData?.image || heroData?.background,
      });
    }, [hero, heroData, navigation, provider.value]);

    return (
      <GestureDetector gesture={swipeGesture}>
        <View
          style={{
            backgroundColor: colors.surfaceContainerLow,
            height: HERO_HEIGHT,
            overflow: 'hidden',
          }}>
          <Animated.View style={[{position: 'absolute', inset: 0}, dragStyle]}>
            {!imageUri ? (
              <View
                style={{
                  flex: 1,
                  backgroundColor: colors.surfaceContainerHighest,
                }}
              />
            ) : !artworkReady ? (
              <View
                style={{
                  flex: 1,
                  backgroundColor: colors.surfaceContainerHighest,
                }}
              />
            ) : (
              <Animated.Image
                key={imageUri}
                entering={FadeIn.duration(450)}
                source={imageSource}
                resizeMode="cover"
                resizeMethod="resize"
                // A tall cover crop otherwise retains full-HD landscape bitmaps.
                // Bound the phone background upload; the foreground stays sharp.
                // Supported by the native Image view; missing from this TV fork's TS props.
                {...{resizeMultiplier: isTV ? 1 : 0.5}}
                blurRadius={posterLike ? (isTV ? (settingsStorage.isLowPowerDevice() ? 6 : 18) : 6) : 0}
                style={{
                  height: '100%',
                  opacity: posterLike ? 0.75 : 1,
                  width: '100%',
                }}
              />
            )}
          </Animated.View>

          <LinearGradient
            colors={[
              'rgba(0,0,0,0.2)',
              'rgba(0,0,0,0.08)',
              'rgba(0,0,0,0.72)',
              colors.background,
            ]}
            locations={[0, 0.28, 0.7, 1]}
            style={{position: 'absolute', inset: 0}}
          />
          {showPoster ? (
            // The sharp poster sits over its blurred copy, between the top
            // buttons and the title block, never behind the text.
            <Animated.View
              pointerEvents="none"
              style={[
                {
                  alignItems: 'center',
                  justifyContent: 'center',
                  bottom: posterBottom,
                  left: 0,
                  position: 'absolute',
                  right: 0,
                  top: posterTop,
                },
                dragStyle,
              ]}>
              <Animated.View
                key={`poster-${imageUri}`}
                entering={FadeIn.duration(450)}
                style={{
                  width: posterSize.width,
                  height: posterSize.height,
                  borderRadius: 12,
                  elevation: 12,
                  overflow: 'hidden',
                }}>
                <Image
                  source={imageSource}
                  resizeMode="contain"
                  resizeMethod="resize"
                  style={{height: '100%', width: '100%'}}
                />
              </Animated.View>
            </Animated.View>
          ) : null}

          <TVFocusGuide
            trapFocusUp={true}
            style={{
              alignItems: 'center',
              flexDirection: 'row',
              justifyContent: 'space-between',
              left: isTV ? 24 : 16,
              position: 'absolute',
              right: isTV ? 48 : 16,
              top: insets.top + (isTV ? 16 : 6),
              zIndex: 30,
            }}>
            <View style={{alignItems: 'center', flexDirection: 'row', gap: 12}}>
              <AppText
                role="titleLargeEmphasized"
                style={{
                  color: '#E50914',
                  fontSize: 21,
                  fontWeight: '900',
                  letterSpacing: 1.5,
                }}>
                TANVI
              </AppText>
              {showMenuButton ? (
              <HeroTopButton
                ref={hamburgerRef}
                onLayout={updateHamburgerNode}
                icon="menu"
                iconColor="#FFFFFF"
                label="Open provider drawer"
                disabled={isDrawerOpen}
                hasTVPreferredFocus={isTV && !isDrawerOpen}
                nextFocusRight={searchNode ?? undefined}
                nextFocusDown={firstCategoryNode ?? watchNowNode ?? undefined}
                nextFocusUp={effectiveHamburgerNode ?? undefined}
                onPress={onOpenDrawer}
              />
              ) : null}
            </View>
            <View style={{alignItems: 'center', flexDirection: 'row', gap: 12}}>
              <HeroTopButton
                ref={modeToggleRef}
                onLayout={updateModeToggleNode}
                icon={isTV ? 'cellphone' : 'television'}
                iconColor="#FFFFFF"
                label={
                  isTV
                    ? 'Switch to Mobile mode'
                    : 'Switch to TV mode'
                }
                labelText={isTV ? 'Mobile' : 'TV'}
                nextFocusRight={searchNode ?? undefined}
                nextFocusLeft={effectiveHamburgerNode ?? undefined}
                nextFocusDown={
                  firstCategoryNode ?? watchNowNode ?? undefined
                }
                nextFocusUp={modeToggleNode ?? undefined}
                onPress={handleModeToggle}
              />
              <HeroTopButton
                ref={searchRef}
                onLayout={updateSearchNode}
                icon="magnify"
                iconColor="#FFFFFF"
                label={`Search in ${provider.display_name}`}
                hasTVPreferredFocus={isTV && !isDrawerOpen && !showMenuButton}
                nextFocusLeft={
                  modeToggleNode ?? effectiveHamburgerNode ?? undefined
                }
                nextFocusRight={searchNode ?? undefined}
                nextFocusDown={firstCategoryNode ?? watchNowNode ?? undefined}
                nextFocusUp={searchNode ?? undefined}
                onPress={() => setSearchActive(true)}
              />
            </View>
          </TVFocusGuide>

          <View
            style={{
              left: isTV ? 24 : 16,
              position: 'absolute',
              right: isTV ? 48 : 16,
              top: insets.top + (isTV ? 76 : 58),
              zIndex: 20,
            }}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{gap: 8, paddingRight: 8}}>
              {HERO_CATEGORIES.map((category, index) =>
                isTV ? (
                  <TVFocusable
                    key={category.label}
                    ref={node => {
                      categoryRefs.current[index] = node;
                    }}
                    onLayout={() => updateCategoryNode(index)}
                    accessibilityRole="button"
                    accessibilityLabel={`Browse ${category.label}`}
                    onPress={() => browseCategory(category.filter, category.label)}
                    borderRadius={18}
                    focusScale={1.12}
                    nextFocusLeft={
                      index > 0 ? categoryNodes[index - 1] ?? undefined : undefined
                    }
                    nextFocusRight={
                      index < HERO_CATEGORIES.length - 1
                        ? categoryNodes[index + 1] ?? undefined
                        : undefined
                    }
                    nextFocusDown={watchNowNode ?? undefined}
                    nextFocusUp={
                      index === 0 ? topFocusNode : searchNode ?? undefined
                    }
                    style={{
                      alignItems: 'center',
                      backgroundColor: 'rgba(20,20,20,0.68)',
                      borderColor: 'rgba(255,255,255,0.42)',
                      borderRadius: 18,
                      borderWidth: 1,
                      justifyContent: 'center',
                      paddingHorizontal: 14,
                      paddingVertical: 7,
                    }}>
                    <AppText role="labelMediumEmphasized" style={{color: '#FFFFFF'}}>
                      {category.label}
                    </AppText>
                  </TVFocusable>
                ) : (
                  <Pressable
                    key={category.label}
                    accessibilityRole="button"
                    accessibilityLabel={`Browse ${category.label}`}
                    onPress={() => browseCategory(category.filter, category.label)}
                    android_ripple={{color: 'rgba(255,255,255,0.16)'}}
                    style={{
                      alignItems: 'center',
                      backgroundColor: 'rgba(20,20,20,0.68)',
                      borderColor: 'rgba(255,255,255,0.42)',
                      borderRadius: 18,
                      borderWidth: 1,
                      justifyContent: 'center',
                      paddingHorizontal: 14,
                      paddingVertical: 7,
                    }}>
                    <AppText role="labelMediumEmphasized" style={{color: '#FFFFFF'}}>
                      {category.label}
                    </AppText>
                  </Pressable>
                ),
              )}
            </ScrollView>
          </View>

          <Animated.View
            entering={FadeInDown.delay(100)
              .springify()
              .damping(18)
              .stiffness(180)}
            onLayout={event =>
              setContentHeight(event.nativeEvent.layout.height)
            }
            style={{
              alignItems: 'flex-start',
              bottom: HERO_CONTENT_BOTTOM,
              left: 16,
              position: 'absolute',
              right: 16,
            }}>
            {textReady ? (
              <Animated.View
                key={hero?.link || 'empty'}
                entering={FadeIn.duration(350)}
                style={{alignItems: 'flex-start', width: '100%'}}>
                {heroData?.logo && !logoFailed ? (
                  <Image
                    source={{uri: heroData.logo}}
                    onError={() => setLogoFailed(true)}
                    resizeMode="contain"
                    resizeMethod="resize"
                    style={
                      posterLike
                        ? {height: 60, width: 210}
                        : {height: 76, width: 250}
                    }
                  />
                ) : heroData?.title || hero?.title ? (
                  <AppText
                    numberOfLines={posterLike ? 1 : 2}
                    role={posterLike ? 'titleLargeEmphasized' : 'headlineLarge'}
                    style={{
                      color: '#FFFFFF',
                      maxWidth: 340,
                      textAlign: 'left',
                    }}>
                    {heroData?.title || hero?.title}
                  </AppText>
                ) : null}

                {genres.length > 0 ? (
                  <View
                    style={{
                      flexDirection: 'row',
                      flexWrap: 'wrap',
                      gap: 8,
                      justifyContent: 'flex-start',
                      marginTop: posterLike ? 6 : 10,
                    }}>
                    {genres.map((genre: string) => (
                      <View
                        key={genre}
                        style={{
                          backgroundColor: 'rgba(20,20,20,0.72)',
                          borderColor: 'rgba(255,255,255,0.22)',
                          borderRadius: 4,
                          borderWidth: 1,
                          paddingHorizontal: posterLike ? 8 : 9,
                          paddingVertical: posterLike ? 3 : 4,
                        }}>
                        <AppText
                          role={
                            posterLike
                              ? 'labelSmallEmphasized'
                              : 'labelMediumEmphasized'
                          }
                          style={{color: '#FFFFFF'}}>
                          {genre}
                        </AppText>
                      </View>
                    ))}
                  </View>
                ) : null}
              </Animated.View>
            ) : null}

            <View
              style={{
                alignItems: 'center',
                flexDirection: 'row',
                gap: 8,
                justifyContent: 'flex-start',
                marginTop: posterLike ? 10 : 12,
                width: '100%',
              }}>
              <Button
                ref={watchNowRef}
                onLayout={updateWatchNowNode}
                variant="white"
                containerColor="#FFFFFF"
                contentColor="#000000"
                compact
                style={{alignSelf: 'stretch', borderRadius: 4, width: 132}}
                nextFocusUp={lastCategoryNode ?? topFocusNode}
                onPress={openDetails}>
                Play
              </Button>
              {showHeroLibraryButton && (
                <HeroTopButton
                  filled
                  icon={inLibrary ? 'check' : 'plus'}
                  iconColor="#FFFFFF"
                  label={inLibrary ? 'Saved to Library' : 'Add to Library'}
                  labelText={inLibrary ? 'In My List' : 'My List'}
                  onPress={toggleLibrary}
                  nextFocusLeft={watchNowNode}
                  nextFocusUp={lastCategoryNode ?? topFocusNode}
                />
              )}
            </View>
          </Animated.View>
          {/* The dots sit below the title block so they never take space from
            the poster. */}
          {readyLinks.length > 1 ? (
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={{
                alignSelf: 'center',
                bottom: 9,
                flexDirection: 'row',
                gap: 6,
                position: 'absolute',
              }}>
              {heroes.map((post, index) =>
                readyLinks.includes(post.link) ? (
                  <View
                    key={post.link}
                    style={{
                      backgroundColor:
                        index === activeIndex
                          ? '#FFFFFF'
                          : 'rgba(255,255,255,0.4)',
                      borderRadius: 3,
                      height: 6,
                      width: index === activeIndex ? 18 : 6,
                    }}
                  />
                ) : null,
              )}
            </View>
          ) : null}

          {libraryItem && (
            <LibraryCollectionDialog
              visible
              item={libraryItem}
              onClose={() => setLibraryItem(null)}
            />
          )}

          {/* Full-screen Search Overlay with Auto-completion Suggestions */}
          <Modal
            visible={searchActive}
            animationType="fade"
            statusBarTranslucent
            onRequestClose={() => {
              setSearchActive(false);
              setSearchText('');
              setSuggestions([]);
            }}>
            <SafeAreaView
              style={{flex: 1, backgroundColor: colors.background}}
              edges={['top', 'left', 'right']}>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  paddingHorizontal: 16,
                  paddingTop: 8,
                  paddingBottom: 10,
                  gap: 8,
                }}>
                {isTV ? (
                  <TVFocusable
                    accessibilityLabel="Close search"
                    accessibilityRole="button"
                    hasTVPreferredFocus={true}
                    borderRadius={22}
                    focusScale={1.1}
                    onPress={() => {
                      setSearchActive(false);
                      setSearchText('');
                      setSuggestions([]);
                    }}
                    style={{
                      alignItems: 'center',
                      borderRadius: 22,
                      height: 44,
                      justifyContent: 'center',
                      width: 44,
                    }}>
                    <MaterialCommunityIcons
                      name="arrow-left"
                      size={26}
                      color={colors.onSurface}
                    />
                  </TVFocusable>
                ) : (
                  <Pressable
                    accessibilityLabel="Close search"
                    accessibilityRole="button"
                    onPress={() => {
                      setSearchActive(false);
                      setSearchText('');
                      setSuggestions([]);
                    }}
                    style={({pressed}) => ({
                      alignItems: 'center',
                      height: 48,
                      justifyContent: 'center',
                      opacity: pressed ? 0.62 : 1,
                      width: 44,
                    })}>
                    <MaterialCommunityIcons
                      name="arrow-left"
                      size={26}
                      color={colors.onSurface}
                    />
                  </Pressable>
                )}

                <View style={{flex: 1}}>
                  <SearchField
                    ref={searchFieldRef}
                    value={searchText}
                    onChangeText={handleTextChange}
                    onSubmit={submitProviderSearch}
                    onClear={() => {
                      suppressSuggestionsRef.current = false;
                      setSearchText('');
                      setSuggestions([]);
                    }}
                    placeholder={`Search in ${provider.display_name}...`}
                  />
                </View>

                {isTV && (
                  <TVFocusable
                    accessibilityLabel="Voice search"
                    accessibilityRole="button"
                    borderRadius={22}
                    focusScale={1.1}
                    onPress={handleVoiceSearch}
                    style={{
                      alignItems: 'center',
                      borderRadius: 22,
                      height: 44,
                      justifyContent: 'center',
                      width: 44,
                    }}>
                    <MaterialCommunityIcons
                      name="microphone"
                      size={22}
                      color={colors.onSurface}
                    />
                  </TVFocusable>
                )}

                {isTV && searchText.length > 0 && (
                  <TVFocusable
                    accessibilityLabel="Clear search"
                    accessibilityRole="button"
                    borderRadius={22}
                    focusScale={1.1}
                    onPress={() => {
                      suppressSuggestionsRef.current = false;
                      setSearchText('');
                      setSuggestions([]);
                    }}
                    style={{
                      alignItems: 'center',
                      borderRadius: 22,
                      height: 44,
                      justifyContent: 'center',
                      width: 44,
                    }}>
                    <MaterialCommunityIcons
                      name="close"
                      size={22}
                      color={colors.onSurfaceVariant}
                    />
                  </TVFocusable>
                )}
              </View>

              {/* Real-time Search Suggestions */}
              <View style={{flex: 1}}>
                <SearchSuggestions
                  suggestions={suggestions}
                  onSelectSuggestion={handleSelectSuggestion}
                  onFillSuggestion={handleFillSuggestion}
                />
              </View>
            </SafeAreaView>
          </Modal>
        </View>
      </GestureDetector>
    );
  },
);

Hero.displayName = 'Hero';

export default Hero;
