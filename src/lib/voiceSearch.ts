import {NativeModules, Platform} from 'react-native';

/**
 * In-app voice search (primary input on TVs, where typing is painful).
 *
 * Fire OS reserves the remote's mic button for Alexa/system voice search,
 * which hands the user off to other apps — third-party apps generally never
 * receive that key. TV search surfaces therefore expose their own mic
 * button that launches Android speech recognition from inside TANVI, so the
 * transcript always returns to TANVI's search field.
 *
 * Resolves with the recognized text, or null when cancelled/unavailable.
 */
export const recognizeSpeech = async (): Promise<string | null> => {
  if (Platform.OS !== 'android') {
    return null;
  }
  const voiceSearch = NativeModules.VoiceSearch as
    | {recognize?: () => Promise<string | null>}
    | undefined;
  if (!voiceSearch?.recognize) {
    return null;
  }
  try {
    const text = await voiceSearch.recognize();
    const trimmed = text?.trim();
    return trimmed ? trimmed : null;
  } catch (error) {
    console.warn('[VoiceSearch] Recognition failed:', error);
    return null;
  }
};
