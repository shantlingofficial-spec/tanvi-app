import {NativeModules, Platform} from 'react-native';

interface AudioScanNetworkModule {
  isWifiConnected?: () => Promise<boolean>;
}

export const isAudioScanOnWifi = async (): Promise<boolean> => {
  if (Platform.OS !== 'android') return false;
  const module = NativeModules.HttpDownloadModule as
    | AudioScanNetworkModule
    | undefined;
  if (typeof module?.isWifiConnected !== 'function') return false;
  try {
    return await module.isWifiConnected();
  } catch {
    return false;
  }
};
