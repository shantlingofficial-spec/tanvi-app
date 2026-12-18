import type {BottomTabBarProps} from '@react-navigation/bottom-tabs';
import React, {useState} from 'react';
import {
  Animated,
  TouchableOpacity,
  StyleSheet,
  useWindowDimensions,
  View,
  findNodeHandle,
} from 'react-native';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {settingsStorage} from '../../lib/storage';
import useNavigationPreferencesStore from '../../lib/zustand/navigationPreferencesStore';
import {useTabVisibilityStore} from '../../lib/zustand/tabVisibilityStore';
import {useM3Colors} from '../../theme/M3PaletteContext';
import AppText from '../ui/Text';
import {AnimatedTabIcon, type AnimatedTabIconName} from './AnimatedTabIcon';
import {isTabRouteOnSubpage, TAB_ROOT_SCREENS} from './FloatingTabBarInsetContext';
import {GlassTabBar, type GlassTabItem} from './GlassTabBar';
import {isTV} from '../../lib/tv/constants';
import {useTVFocusBorderColor} from '../../lib/tv/useTVFocusBorderColor';

const TAB_ICONS: Record<string, AnimatedTabIconName> = {
  HomeStack: 'home',
  SearchStack: 'search',
  WatchListStack: 'watchlist',
  DownloadsStack: 'download',
  SettingsStack: 'settings',
};

interface TabButtonProps {
  routeKey: string;
  routeName: string;
  isFocused: boolean;
  isFirst: boolean;
  isLast: boolean;
  label: string;
  icon: AnimatedTabIconName;
  accessibilityLabel?: string;
  isNavigationRail: boolean;
  showLabels: boolean;
  colors: any;
  onPress: () => void;
  onLongPress: () => void;
  onTVFocus?: () => void;
  onTVBlur?: () => void;
}

import {TVFocusable} from '../tv';

import useTVNavigationStore, {
  selectRailFocusHandle,
} from '../../lib/zustand/tvNavigationStore';

const useRailFocusHandle = isTV
  ? () => useTVNavigationStore(selectRailFocusHandle)
  : () => null;

const StreamingTabButton = ({
  routeKey,
  isFocused,
  isFirst,
  isLast,
  label,
  icon,
  accessibilityLabel,
  isNavigationRail,
  showLabels,
  colors,
  onPress,
  onLongPress,
  onTVFocus,
  onTVBlur,
}: TabButtonProps) => {
  const focusBorderColor = useTVFocusBorderColor();
  const railFocusHandle = useRailFocusHandle();
  const tabRef = React.useRef<View>(null);
  const [tabHandle, setTabHandle] = useState<number | null>(null);

  if (isTV) {
    return (
      <TVFocusable
        ref={tabRef}
        registerScreenFocus={false}
        onLayout={() => {
          if (tabRef.current) {
            setTabHandle(findNodeHandle(tabRef.current));
          }
        }}
        nextFocusLeft={tabHandle}
        nextFocusRight={railFocusHandle ?? undefined}
        nextFocusUp={isFirst ? tabHandle : undefined}
        nextFocusDown={isLast ? tabHandle : undefined}
        key={routeKey}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel || label}
        onPress={onPress}
        onLongPress={onLongPress}
        onFocus={onTVFocus}
        onBlur={onTVBlur}
        focusScale={1.08}
        showFocusBorder={false}
        style={{
          alignItems: 'center',
          height: showLabels ? 72 : 56,
          justifyContent: 'center',
          minWidth: 48,
          width: 88,
          marginVertical: 4,
        }}>
        {({focused}) => (
          <>
            <View
              pointerEvents="none"
              style={{
                alignItems: 'center',
                backgroundColor: isFocused
                  ? colors.secondaryContainer
                  : focused
                    ? colors.surfaceContainerHighest
                    : 'transparent',
                borderColor: focused ? focusBorderColor : 'transparent',
                borderWidth: focused ? 2.5 : 0,
                borderRadius: 16,
                height: 34,
                justifyContent: 'center',
                overflow: 'hidden',
                width: 58,
              }}>
              <AnimatedTabIcon
                name={icon}
                active={isFocused || focused}
                color={
                  isFocused
                    ? colors.onSecondaryContainer
                    : focused
                      ? colors.onSurface
                      : colors.onSurfaceVariant
                }
                size={24}
              />
            </View>
            {showLabels ? (
              <AppText
                role={
                  isFocused || focused ? 'labelMediumEmphasized' : 'labelMedium'
                }
                numberOfLines={1}
                style={{
                  color:
                    isFocused || focused
                      ? colors.onSurface
                      : colors.onSurfaceVariant,
                  marginTop: 4,
                  textAlign: 'center',
                  fontWeight: focused ? '700' : isFocused ? '600' : '400',
                }}>
                {label}
              </AppText>
            ) : null}
          </>
        )}
      </TVFocusable>
    );
  }

  return (
    <TouchableOpacity
      key={routeKey}
      accessibilityRole="button"
      accessibilityState={isFocused ? {selected: true} : {}}
      accessibilityLabel={accessibilityLabel || label}
      activeOpacity={0.85}
      onLongPress={onLongPress}
      onPress={onPress}
      style={{
        alignItems: 'center',
        flex: isNavigationRail ? undefined : 1,
        height: isNavigationRail
          ? showLabels
            ? 72
            : 56
          : showLabels
            ? 58
            : 42,
        justifyContent: 'center',
        minWidth: 48,
        width: isNavigationRail ? 88 : undefined,
      }}>
      <View
        pointerEvents="none"
        style={{
          alignItems: 'center',
          backgroundColor: 'transparent',
          borderRadius: 16,
          height: 34,
          justifyContent: 'center',
          overflow: 'hidden',
          width: 58,
        }}>
        <AnimatedTabIcon
          name={icon}
          active={isFocused}
          color={isFocused ? '#FFFFFF' : '#808080'}
          size={24}
        />
      </View>
      {showLabels ? (
        <AppText
          role={isFocused ? 'labelSmallEmphasized' : 'labelSmall'}
          numberOfLines={1}
          style={{
            color: isFocused ? '#FFFFFF' : '#808080',
            fontSize: 10,
            fontWeight: isFocused ? '600' : '500',
            letterSpacing: 0.2,
            marginTop: 2,
            textAlign: 'center',
          }}>
          {label}
        </AppText>
      ) : null}
    </TouchableOpacity>
  );
};

const getTabLabel = (
  descriptors: BottomTabBarProps['descriptors'],
  routeKey: string,
  routeName: string,
) => {
  const descriptor = descriptors[routeKey];
  return typeof descriptor?.options.tabBarLabel === 'string'
    ? descriptor.options.tabBarLabel
    : typeof descriptor?.options.title === 'string'
      ? descriptor.options.title
      : routeName;
};

const StreamingTabBar = ({
  state,
  descriptors,
  navigation,
  blurTarget,
}: BottomTabBarProps & {blurTarget?: View}) => {
  const colors = useM3Colors();
  const insets = useSafeAreaInsets();
  const {width: windowWidth, height: windowHeight} = useWindowDimensions();
  const isNavigationRail = isTV || Math.min(windowWidth, windowHeight) >= 600;
  const railWidth = 96 + insets.left;
  // On TV the rail is hidden off-screen until focus enters it (auto-hide);
  // tablets keep the always-visible rail.
  const isAutoHideRail = isTV && isNavigationRail;
  const glassEnabled = useNavigationPreferencesStore(
    state => state.glassTabBar,
  );
  const hideGlassTabBarInSubpages = useNavigationPreferencesStore(
    state => state.hideGlassTabBarInSubpages,
  );
  const glass = glassEnabled && !isNavigationRail;
  const showLabels = settingsStorage.showTabBarLabels();
  const bottomBarPadding = Math.max(insets.bottom, 8);
  const activeTabKey = state.routes[state.index]?.key ?? null;
  const activeSubpage = useTabVisibilityStore(s => activeTabKey ? s.subpages[activeTabKey] : undefined);
  const stateRef = React.useRef(state);
  const navigationRef = React.useRef(navigation);

  React.useLayoutEffect(() => {
    stateRef.current = state;
    navigationRef.current = navigation;
  }, [navigation, state]);

  React.useLayoutEffect(() => {
    if (isTV) useTVNavigationStore.getState().setActiveTabKey(activeTabKey);
  }, [activeTabKey]);

  const [railVisible, setRailVisible] = React.useState(!isAutoHideRail);
  const railWidthAnim = React.useRef(
    new Animated.Value(isAutoHideRail ? 0 : railWidth),
  ).current;
  // Keyed by route: a plain counter can imbalance if a focus event fires
  // without a matching blur, leaving the rail stuck open (or closed).
  const railFocusedKeysRef = React.useRef<Set<string>>(new Set());
  const railHideTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );

  React.useEffect(() => {
    if (!isAutoHideRail) return;
    Animated.timing(railWidthAnim, {
      toValue: railVisible ? railWidth : 0,
      duration: 220,
      useNativeDriver: false,
    }).start();
  }, [isAutoHideRail, railVisible, railWidth, railWidthAnim]);

  React.useEffect(
    () => () => {
      if (railHideTimerRef.current) clearTimeout(railHideTimerRef.current);
    },
    [],
  );

  const handleRailItemFocus = React.useCallback((routeKey: string) => {
    if (railHideTimerRef.current) {
      clearTimeout(railHideTimerRef.current);
      railHideTimerRef.current = null;
    }
    railFocusedKeysRef.current.add(routeKey);
    setRailVisible(true);
  }, []);

  const handleRailItemBlur = React.useCallback((routeKey: string) => {
    railFocusedKeysRef.current.delete(routeKey);
    if (railFocusedKeysRef.current.size === 0) {
      if (railHideTimerRef.current) clearTimeout(railHideTimerRef.current);
      railHideTimerRef.current = setTimeout(() => setRailVisible(false), 250);
    }
  }, []);

  const activateTab = React.useCallback(
    (index: number, options?: {skipHaptic?: boolean}) => {
      const currentState = stateRef.current;
      const currentNavigation = navigationRef.current;
      const route = currentState.routes[index];
      if (!route) return false;

      const event = currentNavigation.emit({
        type: 'tabPress',
        target: route.key,
        canPreventDefault: true,
      });
      if (event.defaultPrevented) return false;

      if (index !== currentState.index) {
        if (!options?.skipHaptic && settingsStorage.isHapticFeedbackEnabled()) {
          ReactNativeHapticFeedback.trigger('effectClick', {
            enableVibrateFallback: true,
            ignoreAndroidSystemSettings: false,
          });
        }
        if (isTV && TAB_ROOT_SCREENS[route.name]) {
          currentNavigation.navigate(route.name, {
            screen: TAB_ROOT_SCREENS[route.name],
          });
        } else {
          currentNavigation.navigate(route.name, route.params);
        }
      } else if (isTV) {
        const rootScreen = TAB_ROOT_SCREENS[route.name];
        if (rootScreen) {
          currentNavigation.navigate(route.name, {
            screen: rootScreen,
          });
        }
      }
      return true;
    },
    [],
  );

  const glassItems: GlassTabItem[] = React.useMemo(
    () =>
      state.routes.map(route => {
        const descriptor = descriptors[route.key];
        return {
          key: route.key,
          label: getTabLabel(descriptors, route.key, route.name),
          icon: TAB_ICONS[route.name] ?? 'home',
          accessibilityLabel: descriptor?.options.tabBarAccessibilityLabel,
        };
      }),
    [descriptors, state.routes],
  );

  if (glass) {
    const activeRoute = state.routes[state.index];
    const hiddenOnSubpage =
      hideGlassTabBarInSubpages && (activeSubpage ?? isTabRouteOnSubpage(activeRoute));
    const hideOnKeyboard = Boolean(
      activeRoute
        ? descriptors[activeRoute.key]?.options.tabBarHideOnKeyboard
        : false,
    );

    return (
      <GlassTabBar
        blurTarget={blurTarget}
        items={glassItems}
        selectedIndex={state.index}
        showLabels={showLabels}
        hideOnKeyboard={hideOnKeyboard}
        hidden={hiddenOnSubpage}
        onSelect={activateTab}
      />
    );
  }

  const tabs = state.routes.map((route, index) => {
    const descriptor = descriptors[route.key];
    return (
      <StreamingTabButton
        key={route.key}
        routeKey={route.key}
        routeName={route.name}
        isFocused={state.index === index}
        isFirst={index === 0}
        isLast={index === state.routes.length - 1}
        label={getTabLabel(descriptors, route.key, route.name)}
        icon={TAB_ICONS[route.name] ?? 'home'}
        accessibilityLabel={descriptor.options.tabBarAccessibilityLabel}
        isNavigationRail={isNavigationRail}
        showLabels={showLabels}
        colors={colors}
        onPress={() => activateTab(index)}
        onLongPress={() =>
          navigation.emit({type: 'tabLongPress', target: route.key})
        }
        onTVFocus={
          isAutoHideRail ? () => handleRailItemFocus(route.key) : undefined
        }
        onTVBlur={
          isAutoHideRail ? () => handleRailItemBlur(route.key) : undefined
        }
      />
    );
  });

  return (
    <Animated.View
      style={{
        overflow: isAutoHideRail ? 'hidden' : undefined,
        // Fully invisible when collapsed: no strip/background may remain.
        // Buttons stay mounted and focusable (opacity does not block TV
        // focus), so D-pad Left still lands on the rail and expands it.
        opacity: isAutoHideRail && !railVisible ? 0 : 1,
        backgroundColor: isNavigationRail
          ? isAutoHideRail && !railVisible
            ? 'transparent'
            : colors.surfaceContainerHigh
          : '#000000',
        borderRightColor: isNavigationRail ? colors.outlineVariant : undefined,
        borderRightWidth: isNavigationRail
          ? isAutoHideRail && !railVisible
            ? 0
            : StyleSheet.hairlineWidth
          : 0,
        borderTopColor: isNavigationRail ? undefined : '#262626',
        borderTopWidth: isNavigationRail ? 0 : StyleSheet.hairlineWidth,
        height: isNavigationRail ? '100%' : undefined,
        paddingBottom: isNavigationRail
          ? Math.max(insets.bottom, 12)
          : bottomBarPadding,
        paddingLeft: isNavigationRail ? insets.left : 4,
        paddingRight: isAutoHideRail && !railVisible ? 0 : 4,
        paddingTop: isNavigationRail ? Math.max(insets.top, 16) : 4,
        width: isAutoHideRail
          ? railWidthAnim
          : isNavigationRail
            ? railWidth
            : undefined,
      }}>
      <View
        style={{
          alignItems: isNavigationRail ? 'center' : undefined,
          flex: isNavigationRail ? 1 : undefined,
          flexDirection: isNavigationRail ? 'column' : 'row',
          gap: isNavigationRail ? 8 : undefined,
          height: isNavigationRail ? undefined : showLabels ? 58 : 42,
        }}>
        {tabs}
      </View>
    </Animated.View>
  );
};

export default StreamingTabBar;
