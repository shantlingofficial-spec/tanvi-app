import {DevSettings, NativeModules} from 'react-native';
import * as Updates from 'expo-updates';

/**
 * Restart the app so startup-time settings (e.g. the isTV module constant)
 * are re-evaluated. Native activity recreate is preferred because JS-only
 * reloads can no-op in release builds with updates disabled.
 * Returns false when only a best-effort JS reload was attempted.
 */
export const restartApp = async (reason: string): Promise<boolean> => {
  try {
    const backupExport = NativeModules.BackupExport;
    if (backupExport?.restartApp) {
      await backupExport.restartApp();
      return true;
    }
  } catch {
    // Fall through to the JS reload paths below.
  }
  if (Updates.isEnabled) {
    await Updates.reloadAsync();
    return true;
  }
  DevSettings.reload(reason);
  return false;
};
