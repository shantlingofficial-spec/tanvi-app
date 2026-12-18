import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import {NativeModules, Platform} from 'react-native';
import {settingsStorage, type AudioCacheBackupFrequency} from './storage';
import {type SafDownloadLocation} from './downloadLocation';
import type {CachedAudioFormatSource} from './zustand/audioFormatCacheStore';
import useAudioFormatCacheStore from './zustand/audioFormatCacheStore';

const BACKUP_SCHEMA = 'tanvi-audio-format-cache';
const BACKUP_VERSION = 1;
const NATIVE_BACKUP_MODULE = NativeModules.BackupExport as
  | {
      setAudioCacheSnapshot?: (snapshot: string) => Promise<boolean>;
      configureAudioCacheBackup?: (
        folderUri: string,
        frequency: AudioCacheBackupFrequency,
        snapshot: string,
      ) => Promise<boolean>;
      backupAudioCacheNow?: (
        folderUri: string,
        snapshot: string,
      ) => Promise<boolean>;
      getAudioCacheBackupStatus?: () => Promise<AudioCacheBackupStatus>;
      save?: (fileName: string, content: string) => Promise<boolean>;
    }
  | undefined;

export interface AudioCacheBackupData {
  formatsByContent: Record<string, string[]>;
  sourcesByContent: Record<string, CachedAudioFormatSource[]>;
  scanSourcesByContent: Record<string, CachedAudioFormatSource[]>;
  completedScans: Record<string, true>;
  completedAtByScanKey: Record<string, number>;
}

export interface AudioCacheBackupFile {
  schema: typeof BACKUP_SCHEMA;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  cache: AudioCacheBackupData;
}

export interface AudioCacheBackupStatus {
  frequency: AudioCacheBackupFrequency;
  lastBackupAt: number;
  lastError: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isStringArrayMap = (value: unknown): value is Record<string, string[]> =>
  isRecord(value) &&
  Object.values(value).every(
    item => Array.isArray(item) && item.every(entry => typeof entry === 'string'),
  );

const isSource = (value: unknown): value is CachedAudioFormatSource =>
  isRecord(value) &&
  typeof value.format === 'string' &&
  typeof value.label === 'string' &&
  typeof value.qualityLabel === 'string' &&
  typeof value.seasonIndex === 'number' &&
  Number.isInteger(value.seasonIndex);

const isSourceArrayMap = (
  value: unknown,
): value is Record<string, CachedAudioFormatSource[]> =>
  isRecord(value) &&
  Object.values(value).every(
    item => Array.isArray(item) && item.every(isSource),
  );

const isCompletedScanMap = (value: unknown): value is Record<string, true> =>
  isRecord(value) && Object.values(value).every(item => item === true);

const isTimestampMap = (value: unknown): value is Record<string, number> =>
  isRecord(value) &&
  Object.values(value).every(
    item => typeof item === 'number' && Number.isFinite(item),
  );

export const createAudioCacheBackupData = (): AudioCacheBackupData => {
  const state = useAudioFormatCacheStore.getState();
  return {
    formatsByContent: state.formatsByContent,
    sourcesByContent: state.sourcesByContent,
    scanSourcesByContent: state.scanSourcesByContent,
    completedScans: state.completedScans,
    completedAtByScanKey: state.completedAtByScanKey,
  };
};

const createBackupFile = (): AudioCacheBackupFile => ({
  schema: BACKUP_SCHEMA,
  version: BACKUP_VERSION,
  exportedAt: new Date().toISOString(),
  cache: createAudioCacheBackupData(),
});

const serializeBackupFile = (): string =>
  JSON.stringify(createBackupFile(), null, 2);

export const validateAudioCacheBackupData = (value: unknown): void => {
  if (value === undefined) return;
  if (
    !isRecord(value) ||
    !isStringArrayMap(value.formatsByContent) ||
    !isSourceArrayMap(value.sourcesByContent) ||
    !isSourceArrayMap(value.scanSourcesByContent) ||
    !isCompletedScanMap(value.completedScans) ||
    !isTimestampMap(value.completedAtByScanKey)
  ) {
    throw new Error('The audio cache backup is incomplete or damaged.');
  }
};

export const parseAudioCacheBackup = (text: string): AudioCacheBackupFile => {
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed) || parsed.schema !== BACKUP_SCHEMA || parsed.version !== BACKUP_VERSION || !isRecord(parsed.cache)) {
    throw new Error('This file is not a TANVI audio cache backup.');
  }

  validateAudioCacheBackupData(parsed.cache);
  return parsed as unknown as AudioCacheBackupFile;
};

const requireAndroidBackupModule = () => {
  if (Platform.OS !== 'android' || !NATIVE_BACKUP_MODULE) {
    throw new Error('Audio cache backups are available on Android devices.');
  }
  return NATIVE_BACKUP_MODULE;
};

export const getAudioCacheBackupFrequency = () =>
  settingsStorage.getAudioCacheBackupFrequency();

export const setAudioCacheBackupFrequency = async (
  frequency: AudioCacheBackupFrequency,
): Promise<void> => {
  const previous = settingsStorage.getAudioCacheBackupFrequency();
  settingsStorage.setAudioCacheBackupFrequency(frequency);
  try {
    await refreshAudioCacheBackupSchedule();
  } catch (error) {
    settingsStorage.setAudioCacheBackupFrequency(previous);
    await refreshAudioCacheBackupSchedule().catch(() => undefined);
    throw error;
  }
};

export const getAudioCacheBackupFolder = (): SafDownloadLocation | null => {
  const dedicated = settingsStorage.getAudioCacheBackupLocationConfig();
  if (dedicated?.type === 'saf') {
    return dedicated;
  }
  const download = settingsStorage.getDownloadLocationConfig();
  return download?.type === 'saf' ? download : null;
};

export const refreshAudioCacheBackupSchedule = async (): Promise<void> => {
  if (Platform.OS !== 'android') return;
  const native = requireAndroidBackupModule();
  const snapshot = serializeBackupFile();
  await native.setAudioCacheSnapshot?.(snapshot);

  const frequency = settingsStorage.getAudioCacheBackupFrequency();
  const folder = getAudioCacheBackupFolder();
  const hasSharedFolder = frequency !== 'off' && folder !== null;
  const folderUri = hasSharedFolder ? folder.uri : '';
  const scheduledFrequency = hasSharedFolder ? frequency : 'off';
  if (!native.configureAudioCacheBackup) {
    throw new Error('Update TANVI to enable scheduled audio cache backups.');
  }
  await native.configureAudioCacheBackup(folderUri, scheduledFrequency, snapshot);
};

export const backupAudioCacheNow = async (folderUri: string): Promise<void> => {
  const native = requireAndroidBackupModule();
  if (!native.backupAudioCacheNow) {
    throw new Error('Update TANVI to enable audio cache backups.');
  }
  await native.backupAudioCacheNow(folderUri, serializeBackupFile());
};

export const getAudioCacheBackupStatus = async (): Promise<AudioCacheBackupStatus> => {
  const native = requireAndroidBackupModule();
  if (!native.getAudioCacheBackupStatus) {
    return {
      frequency: settingsStorage.getAudioCacheBackupFrequency(),
      lastBackupAt: 0,
      lastError: '',
    };
  }
  return native.getAudioCacheBackupStatus();
};

export const exportAudioCacheBackup = async (): Promise<boolean> => {
  const native = requireAndroidBackupModule();
  if (!native.save) {
    throw new Error('Update TANVI to export an audio cache backup.');
  }
  const date = new Date().toISOString().slice(0, 10);
  return native.save(`TANVI-audio-cache-${date}.json`, serializeBackupFile());
};

export const pickAudioCacheBackup = async (): Promise<AudioCacheBackupFile | undefined> => {
  const result = await DocumentPicker.getDocumentAsync({
    type: ['application/json', 'application/octet-stream', 'text/plain'],
    multiple: false,
    copyToCacheDirectory: true,
  });
  if (result.canceled || !result.assets?.[0]) return undefined;
  const text = await FileSystem.readAsStringAsync(result.assets[0].uri);
  return parseAudioCacheBackup(text);
};

export const restoreAudioCacheBackupData = (cache?: AudioCacheBackupData): void => {
  if (cache === undefined) return;
  validateAudioCacheBackupData(cache);
  useAudioFormatCacheStore.setState(state => ({...state, ...cache}));
};

export const restoreAudioCacheBackup = (backup: AudioCacheBackupFile): void => {
  restoreAudioCacheBackupData(backup.cache);
};

let snapshotTimer: ReturnType<typeof setTimeout> | undefined;
let snapshotQueue: Promise<unknown> = Promise.resolve();

const queueAudioCacheSnapshot = () => {
  const native = NATIVE_BACKUP_MODULE;
  if (Platform.OS !== 'android' || !native?.setAudioCacheSnapshot) return;
  if (snapshotTimer) clearTimeout(snapshotTimer);
  snapshotTimer = setTimeout(() => {
    snapshotTimer = undefined;
    const snapshot = serializeBackupFile();
    snapshotQueue = snapshotQueue
      .catch(() => undefined)
      .then(() => native.setAudioCacheSnapshot!(snapshot))
      .catch(error => console.warn('[AudioCacheBackup] Snapshot update failed:', error));
  }, 900);
};

export const initializeAudioCacheBackup = (): (() => void) => {
  if (Platform.OS !== 'android') return () => undefined;
  const unsubscribe = useAudioFormatCacheStore.subscribe(queueAudioCacheSnapshot);
  queueAudioCacheSnapshot();
  refreshAudioCacheBackupSchedule().catch(error =>
    console.warn('[AudioCacheBackup] Schedule setup failed:', error),
  );
  return () => {
    unsubscribe();
    if (snapshotTimer) clearTimeout(snapshotTimer);
    snapshotTimer = undefined;
  };
};
