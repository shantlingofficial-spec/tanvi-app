import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {NativeModules, Platform, Pressable, View} from 'react-native';
import {isTV} from '../lib/tv';
import {settingsStorage} from '../lib/storage';
import AppText from './ui/Text';

// Android KEYCODE_DPAD_* / BACK / HOME / MENU values, dispatched to the
// activity window so the real TV focus system navigates exactly like a
// hardware remote.
const KEY_UP = 19;
const KEY_DOWN = 20;
const KEY_LEFT = 21;
const KEY_RIGHT = 22;
const KEY_CENTER = 23;
const KEY_BACK = 4;
const KEY_HOME = 3;
const KEY_MENU = 82;

const dispatchDPadKey = (keyCode: number) => {
  NativeModules.BackupExport?.dispatchDPadKey?.(keyCode)?.catch(
    () => undefined,
  );
};

const TransparentDPadButton = ({
  keyCode,
  label,
  repeatable = true,
  style,
  children,
}: {
  keyCode: number;
  label: string;
  repeatable?: boolean;
  style?: object;
  children: React.ReactNode;
}) => {
  const delayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const repeatTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopRepeat = useCallback(() => {
    if (delayTimerRef.current) {
      clearTimeout(delayTimerRef.current);
      delayTimerRef.current = null;
    }
    if (repeatTimerRef.current) {
      clearInterval(repeatTimerRef.current);
      repeatTimerRef.current = null;
    }
  }, []);
  useEffect(() => stopRepeat, [stopRepeat]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPressIn={() => {
        dispatchDPadKey(keyCode);
        if (repeatable) {
          delayTimerRef.current = setTimeout(() => {
            repeatTimerRef.current = setInterval(
              () => dispatchDPadKey(keyCode),
              180,
            );
          }, 450);
        }
      }}
      onPressOut={stopRepeat}
      onPress={stopRepeat}
      style={[
        {
          position: 'absolute',
          width: 52,
          height: 52,
          borderRadius: 26,
          backgroundColor: 'rgba(10,10,12,0.55)',
          borderWidth: 1,
          borderColor: 'rgba(255,255,255,0.35)',
          alignItems: 'center',
          justifyContent: 'center',
        },
        style,
      ]}>
      {children}
    </Pressable>
  );
};

/**
 * Transparent on-screen D-pad for testing remote behaviour while TV mode
 * is forced on actual mobile hardware. Never shown on real TVs (they have
 * a physical remote) or in mobile UI mode, and can be turned off in
 * Appearance settings without affecting physical remotes in any way.
 */
const TransparentDPadOverlay = () => {
  const [settingOn, setSettingOn] = useState(() =>
    settingsStorage.showTransparentDPad(),
  );
  useEffect(() => {
    const id = setInterval(
      () => setSettingOn(settingsStorage.showTransparentDPad()),
      750,
    );
    return () => clearInterval(id);
  }, []);

  if (Platform.isTV || !isTV || !settingOn) {
    return null;
  }

  return (
    <View
      pointerEvents="box-none"
      style={{
        position: 'absolute',
        right: 20,
        bottom: 32,
        width: 208,
        height: 214,
        zIndex: 999,
      }}>
      <TransparentDPadButton
        keyCode={KEY_UP}
        label="D-pad up"
        style={{top: 0, left: 56}}>
        <MaterialCommunityIcons name="chevron-up" size={26} color="#FFFFFF" />
      </TransparentDPadButton>
      <TransparentDPadButton
        keyCode={KEY_LEFT}
        label="D-pad left"
        style={{top: 56, left: 0}}>
        <MaterialCommunityIcons name="chevron-left" size={26} color="#FFFFFF" />
      </TransparentDPadButton>
      <TransparentDPadButton
        keyCode={KEY_CENTER}
        label="OK"
        repeatable={false}
        style={{top: 56, left: 56}}>
        <AppText role="labelLargeEmphasized" style={{color: '#FFFFFF'}}>
          OK
        </AppText>
      </TransparentDPadButton>
      <TransparentDPadButton
        keyCode={KEY_RIGHT}
        label="D-pad right"
        style={{top: 56, left: 112}}>
        <MaterialCommunityIcons name="chevron-right" size={26} color="#FFFFFF" />
      </TransparentDPadButton>
      <TransparentDPadButton
        keyCode={KEY_DOWN}
        label="D-pad down"
        style={{top: 112, left: 56}}>
        <MaterialCommunityIcons name="chevron-down" size={26} color="#FFFFFF" />
      </TransparentDPadButton>
      <TransparentDPadButton
        keyCode={KEY_BACK}
        label="Back"
        repeatable={false}
        style={{top: 172, left: 44, width: 76, height: 34, borderRadius: 17}}>
        <MaterialCommunityIcons name="arrow-left" size={16} color="#FFFFFF" />
        <AppText
          role="labelSmallEmphasized"
          style={{color: '#FFFFFF', marginLeft: 4}}>
          BACK
        </AppText>
      </TransparentDPadButton>
      <TransparentDPadButton
        keyCode={KEY_HOME}
        label="Home"
        repeatable={false}
        style={{top: 172, left: 124, width: 76, height: 34, borderRadius: 17}}>
        <MaterialCommunityIcons name="home" size={16} color="#FFFFFF" />
        <AppText
          role="labelSmallEmphasized"
          style={{color: '#FFFFFF', marginLeft: 4}}>
          HOME
        </AppText>
      </TransparentDPadButton>
      <TransparentDPadButton
        keyCode={KEY_MENU}
        label="Settings"
        repeatable={false}
        style={{top: 136, left: 124, width: 76, height: 34, borderRadius: 17}}>
        <MaterialCommunityIcons name="cog" size={16} color="#FFFFFF" />
        <AppText
          role="labelSmallEmphasized"
          style={{color: '#FFFFFF', marginLeft: 4}}>
          SETTINGS
        </AppText>
      </TransparentDPadButton>
    </View>
  );
};

export default TransparentDPadOverlay;
