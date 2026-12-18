import React, {useCallback, useEffect, useRef, useState} from 'react';
import {BackHandler, DevSettings, Platform, TextInput, View} from 'react-native';
import {Toast} from '../../platform/feedback';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import {useFocusEffect} from '@react-navigation/native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import * as Updates from 'expo-updates';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import type {SettingsStackParamList} from '../../App';
import BackupExportDialog from '../../components/BackupExportDialog';
import BackupImportDialog from '../../components/BackupImportDialog';
import {TVFocusable, TVFocusGuide} from '../../components/tv';
import AppText from '../../components/ui/Text';
import SettingsPage from '../../components/ui/SettingsPage';
import SettingsRow from '../../components/ui/SettingsRow';
import SettingsSection from '../../components/ui/SettingsSection';
import SettingsSwitchRow from '../../components/ui/SettingsSwitchRow';
import {exportBackup, listOnDeviceBackupFiles, parseBackup, pickBackup, readOnDeviceBackupFile, restoreBackup, type BackupSelection, type OnDeviceBackupFile, type VegaBackup} from '../../lib/backup';
import {clearAppCache} from '../../lib/clearAppCache';
import {clearWebViewData} from '../../lib/clearWebViewData';
import {
  clearAllMMKVStorage,
  settingsStorage,
} from '../../lib/storage';
import {
  clearSyncedWatchProgress,
  getCloudSyncStatus,
  startCloudSync,
  stopCloudSync,
  subscribeCloudSyncStatus,
  syncCloudNow,
  syncFromSharedFolder,
  type CloudSyncStatus,
} from '../../lib/sync/syncService';
import {
  approveCloudPairing,
  buildCloudPairingQr,
  createCloudPairing,
  createUserWithEmail,
  deleteCloudPairing,
  deleteCloudSpace,
  ensureCloudSpace,
  getCloudCurrentUser,
  getCloudSpaceId,
  getCloudSpaceMemberCount,
  isCloudConfigured,
  setCloudSpaceId,
  onCloudAuthStateChanged,
  onCloudPairingStatus,
  parseCloudPairingQr,
  signInAnonymouslyCloud,
  signInWithEmail,
  signOutCloud,
} from '../../lib/sync/cloudSync';
import QRCode from 'react-native-qrcode-svg';
import {VegaCastScanner} from '../../components/remote-player/VegaCastScanner';
import {isTV} from '../../lib/tv';
import {showAppDialog} from '../../lib/zustand/appDialogStore';
import {useM3Colors} from '../../theme/M3PaletteContext';
import {
  backupAudioCacheNow,
  exportAudioCacheBackup,
  getAudioCacheBackupFolder,
  getAudioCacheBackupStatus,
  getAudioCacheBackupFrequency,
  pickAudioCacheBackup,
  parseAudioCacheBackup,
  refreshAudioCacheBackupSchedule,
  restoreAudioCacheBackup,
  setAudioCacheBackupFrequency,
  type AudioCacheBackupStatus,
  type AudioCacheBackupFile,
} from '../../lib/audioCacheBackup';
import {
  RESTRICTED_DOWNLOAD_LOCATION_MESSAGE,
  UNREADABLE_DOWNLOAD_LOCATION_MESSAGE,
  createDefaultBackupFolderLocation,
  isFireTVDevice,
  isSafDownloadLocation,
  selectDownloadLocation,
  validateDownloadLocationAccess,
  type SafDownloadLocation,
} from '../../lib/downloadLocation';
import type {AudioCacheBackupFrequency} from '../../lib/storage';

type Props = NativeStackScreenProps<SettingsStackParamList, 'DataManagement'>;

export default function DataManagement({navigation}: Props) {
  const colors = useM3Colors();
  const [backupOptionsVisible, setBackupOptionsVisible] = useState(false);
  const [syncEnabled, setSyncEnabled] = useState(() => settingsStorage.isSyncEnabled());
  const [audioBackupFrequency, setAudioBackupFrequencyState] = useState<AudioCacheBackupFrequency>(getAudioCacheBackupFrequency);
  const [audioBackupStatus, setAudioBackupStatus] = useState<AudioCacheBackupStatus | null>(null);
  const [audioBackupFolder, setAudioBackupFolderState] = useState<SafDownloadLocation | null>(() => getAudioCacheBackupFolder());
  const [backgroundScanWhilePlaying, setBackgroundScanWhilePlayingState] = useState(() => settingsStorage.getBackgroundAudioScanWhilePlaying());
  const [onDeviceImportFor, setOnDeviceImportFor] = useState<'main' | 'audioCache' | null>(null);
  const [onDeviceBackupFiles, setOnDeviceBackupFiles] = useState<OnDeviceBackupFile[]>([]);
  const [cloudConfigured] = useState(() => isCloudConfigured());
  const [cloudUserEmail, setCloudUserEmail] = useState<string | null>(
    () => getCloudCurrentUser()?.email ?? null,
  );
  // Anonymous (TV) sign-in must NOT be treated as "connected": it is only
  // step 1 of pairing. The TV is linked only after a phone approves, which
  // is tracked separately via cloudTvLinked (space member count > 1).
  const [cloudIsAnonymous, setCloudIsAnonymous] = useState(
    () => {
      const user = getCloudCurrentUser();
      return !!user && !user.email;
    },
  );
  const [cloudTvLinked, setCloudTvLinked] = useState(false);
  const [cloudEmail, setCloudEmail] = useState('');
  const [cloudPassword, setCloudPassword] = useState('');
  const [cloudManualCode, setCloudManualCode] = useState('');
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudPairingCode, setCloudPairingCode] = useState<string | null>(null);
  // QR-first: pairing UI (preparing → QR/code) takes priority over the
  // generic "connected" branch as soon as Connect is tapped on TV.
  const [cloudPairingStarting, setCloudPairingStarting] = useState(false);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<CloudSyncStatus>(() =>
    getCloudSyncStatus(),
  );
  const [cloudPairingExpiresAt, setCloudPairingExpiresAt] = useState<
    number | null
  >(null);
  const [cloudPairingSecondsLeft, setCloudPairingSecondsLeft] = useState<
    number | null
  >(null);

  useEffect(() => subscribeCloudSyncStatus(setCloudSyncStatus), []);

  useEffect(() => {
    if (!cloudPairingCode || !cloudPairingExpiresAt) {
      setCloudPairingSecondsLeft(null);
      return;
    }
    const tick = () =>
      setCloudPairingSecondsLeft(
        Math.max(0, Math.ceil((cloudPairingExpiresAt - Date.now()) / 1000)),
      );
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [cloudPairingCode, cloudPairingExpiresAt]);
  const [cloudScanOpen, setCloudScanOpen] = useState(false);
  const cloudPairingUnsubscribeRef = useRef<(() => void) | null>(null);
  const cloudTvConnectRef = useRef<() => void>(() => undefined);

  useFocusEffect(
    useCallback(() => {
      if (!isTV) return;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        if (navigation.canGoBack()) {
          navigation.goBack();
          return true;
        }
        return false;
      });
      return () => sub.remove();
    }, [navigation]),
  );

  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'android') return;
      getAudioCacheBackupStatus()
        .then(setAudioBackupStatus)
        .catch(error => console.warn('[AudioCacheBackup] Status load failed:', error));
      setAudioBackupFrequencyState(getAudioCacheBackupFrequency());
      setAudioBackupFolderState(getAudioCacheBackupFolder());
      setBackgroundScanWhilePlayingState(settingsStorage.getBackgroundAudioScanWhilePlaying());
    }, []),
  );

  const handleSyncToggle = useCallback((next: boolean) => {
    settingsStorage.setSyncEnabled(next);
    setSyncEnabled(next);
    if (next) {
      syncFromSharedFolder().catch(error =>
        console.warn('[VegaSync] Sync on toggle failed:', error),
      );
    }
  }, []);

  const handleBackgroundScanToggle = useCallback((next: boolean) => {
    settingsStorage.setBackgroundAudioScanWhilePlaying(next);
    setBackgroundScanWhilePlayingState(next);
  }, []);

  useEffect(() => {
    const unsubscribe = onCloudAuthStateChanged(user => {
      // Email only: an anonymous TV user has no email and is not "connected"
      // yet — mapping them to a truthy label hid the pairing QR/code UI.
      setCloudUserEmail(user?.email ?? null);
      setCloudIsAnonymous(!!user && !user.email);
      if (!user) {
        setCloudTvLinked(false);
      }
    });
    return () => {
      unsubscribe();
      cloudPairingUnsubscribeRef.current?.();
      cloudPairingUnsubscribeRef.current = null;
    };
  }, []);

  // TV: an anonymous user with a space whose members include a phone is
  // linked; a solo space (only the TV uid) still needs pairing. This also
  // restores the correct state if the phone approved while this screen
  // (or app) was closed.
  useEffect(() => {
    if (!isTV || !cloudIsAnonymous) return;
    const spaceId = getCloudSpaceId();
    if (!spaceId) {
      setCloudTvLinked(false);
      return;
    }
    let cancelled = false;
    getCloudSpaceMemberCount(spaceId)
      .then(count => {
        if (!cancelled) setCloudTvLinked(count > 1);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [cloudIsAnonymous]);

  const handleCloudEmailAuth = useCallback(
    async (mode: 'signin' | 'signup') => {
      if (cloudBusy) return;
      if (!cloudEmail.trim() || !cloudPassword) {
        Toast.show('Enter your email and password', Toast.LONG);
        return;
      }
      setCloudBusy(true);
      try {
        if (mode === 'signin') {
          await signInWithEmail(cloudEmail, cloudPassword);
        } else {
          await createUserWithEmail(cloudEmail, cloudPassword);
        }
        await ensureCloudSpace();
        await startCloudSync();
        Toast.show('Cloud sync connected', Toast.SHORT);
      } catch (error) {
        showAppDialog({
          title: 'Could not sign in to cloud',
          message:
            error instanceof Error ? error.message : 'Sign-in failed.',
          variant: 'error',
          actions: [{label: 'OK'}],
        });
      } finally {
        setCloudBusy(false);
      }
    },
    [cloudBusy, cloudEmail, cloudPassword],
  );

  const handleCloudSignOut = useCallback(async () => {
    if (cloudBusy) return;
    setCloudBusy(true);
    try {
      stopCloudSync();
      cloudPairingUnsubscribeRef.current?.();
      cloudPairingUnsubscribeRef.current = null;
      setCloudPairingCode(null);
      await signOutCloud();
      setCloudUserEmail(null);
      setCloudIsAnonymous(false);
      setCloudTvLinked(false);
      setCloudPairingStarting(false);
      setCloudPairingExpiresAt(null);
      Toast.show('Signed out of cloud sync', Toast.SHORT);
    } catch (error) {
      showAppDialog({
        title: 'Could not sign out',
        message:
          error instanceof Error ? error.message : 'Sign-out failed.',
        variant: 'error',
        actions: [{label: 'OK'}],
      });
    } finally {
      setCloudBusy(false);
    }
  }, [cloudBusy]);

  const performCloudDelete = useCallback(async () => {
    if (cloudBusy) return;
    setCloudBusy(true);
    try {
      stopCloudSync();
      cloudPairingUnsubscribeRef.current?.();
      cloudPairingUnsubscribeRef.current = null;
      setCloudPairingCode(null);
      setCloudPairingExpiresAt(null);
      setCloudPairingStarting(false);
      const spaceId =
        getCloudSpaceId() ||
        (await ensureCloudSpace().catch(() => null));
      if (!spaceId) {
        throw new Error('No cloud space found on this device.');
      }
      await deleteCloudSpace(spaceId);
      await signOutCloud();
      setCloudUserEmail(null);
      setCloudIsAnonymous(false);
      setCloudTvLinked(false);
      Toast.show('Cloud data deleted', Toast.SHORT);
    } catch (error) {
      startCloudSync().catch(() => undefined);
      showAppDialog({
        title: 'Could not delete cloud data',
        message:
          error instanceof Error
            ? error.message
            : 'Some cloud data may remain. Try again.',
        variant: 'error',
        actions: [{label: 'OK'}],
      });
    } finally {
      setCloudBusy(false);
    }
  }, [cloudBusy]);

  const handleCloudDeleteData = useCallback(() => {
    if (cloudBusy) return;
    showAppDialog({
      title: 'Delete cloud data?',
      message:
        'This permanently deletes all synced data for this cloud account from the cloud. Local data on this device stays. Other devices keep their local data and must sign in or pair again to start a fresh cloud space.',
      variant: 'error',
      actions: [
        {label: 'Cancel'},
        {
          label: 'Delete cloud data',
          variant: 'destructive',
          onPress: () => {
            performCloudDelete().catch(() => undefined);
          },
        },
      ],
    });
  }, [cloudBusy, performCloudDelete]);

  const handleCloudTvConnect = useCallback(async () => {
    if (cloudBusy) return;
    setCloudBusy(true);
    setCloudPairingStarting(true);
    try {
      // Anonymous sign-in only lets this TV create/listen to the pairing
      // request. QR first: no space is created on the TV — the phone's
      // email account owns the sync space and supplies its id on approval.
      if (!getCloudCurrentUser()) {
        await signInAnonymouslyCloud();
      }
      const pairing = await createCloudPairing('Fire TV');
      setCloudPairingCode(pairing.code);
      setCloudPairingExpiresAt(Date.now() + 10 * 60 * 1000);
      cloudPairingUnsubscribeRef.current?.();
      cloudPairingUnsubscribeRef.current = onCloudPairingStatus(
        pairing.code,
        (status, approvedSpaceId) => {
          if (status === 'approved') {
            setCloudTvLinked(true);
            setCloudPairingCode(null);
            setCloudPairingExpiresAt(null);
            if (approvedSpaceId) {
              setCloudSpaceId(approvedSpaceId);
            }
            Toast.show('Phone connected — cloud sync is on', Toast.SHORT);
            startCloudSync().catch(() => undefined);
          }
        },
      );
      // Sync intentionally NOT started here: it begins on phone approval,
      // against the phone's email-owned space.
    } catch (error) {
      showAppDialog({
        title: 'Cloud pairing could not start',
        message:
          error instanceof Error
            ? error.message
            : 'Check the connection and try again.',
        variant: 'error',
        actions: [{label: 'OK'}],
      });
    } finally {
      setCloudBusy(false);
      setCloudPairingStarting(false);
    }
  }, [cloudBusy]);

  useEffect(() => {
    cloudTvConnectRef.current = handleCloudTvConnect;
  });

  // Expired TV pairing codes regenerate automatically with a fresh code.
  useEffect(() => {
    if (!cloudPairingCode || cloudPairingSecondsLeft !== 0 || cloudBusy) {
      return;
    }
    deleteCloudPairing(cloudPairingCode).catch(() => undefined);
    cloudTvConnectRef.current();
  }, [cloudBusy, cloudPairingCode, cloudPairingSecondsLeft]);

  const handleCloudApproveCode = useCallback(
    async (codeRaw: string) => {
      if (cloudBusy) return;
      const code = codeRaw.trim();
      if (!/^\d{6}$/.test(code)) {
        Toast.show('Enter the 6-digit code shown on the TV', Toast.LONG);
        return;
      }
      setCloudBusy(true);
      try {
        await approveCloudPairing(code);
        await startCloudSync();
        setCloudManualCode('');
        Toast.show('TV connected — cloud sync is on', Toast.SHORT);
      } catch (error) {
        showAppDialog({
          title: 'Could not connect TV',
          message:
            error instanceof Error
              ? error.message
              : 'The TV code could not be used.',
          variant: 'error',
          actions: [{label: 'OK'}],
        });
      } finally {
        setCloudBusy(false);
      }
    },
    [cloudBusy],
  );

  const handleCloudCancelPairing = useCallback(async () => {
    const code = cloudPairingCode;
    cloudPairingUnsubscribeRef.current?.();
    cloudPairingUnsubscribeRef.current = null;
    setCloudPairingCode(null);
    setCloudPairingExpiresAt(null);
    if (code) {
      await deleteCloudPairing(code);
    }
  }, [cloudPairingCode]);

  const confirmClearWatchProgress = useCallback(() => {
    showAppDialog({
      title: 'Clear watch progress?',
      message:
        'This clears saved episode and video playback positions on this device and, when sync is on, on other devices running the latest version. Watchlist, downloads, providers, and Continue watching will not be cleared.',
      actions: [
        {label: 'Cancel'},
        {
          label: 'Clear',
          variant: 'destructive',
          onPress: () => {
            clearSyncedWatchProgress();
            Toast.show('Watch progress cleared', Toast.SHORT);
          },
        },
      ],
    });
  }, []);

  const clearCacheHandler = useCallback(async () => {
    if (settingsStorage.isHapticFeedbackEnabled()) {
      ReactNativeHapticFeedback.trigger('virtualKey', {
        enableVibrateFallback: true,
        ignoreAndroidSystemSettings: false,
      });
    }
    await clearAppCache();
    Toast.show('App cache cleared', Toast.SHORT);
  }, []);

  const confirmClearWebViewData = useCallback(() => {
    showAppDialog({
      title: 'Clear WebView data?',
      message:
        'This clears cached pages, cookies, and site storage from the built-in WebView. You may need to re-verify or sign in to some providers again.',
      actions: [
        {label: 'Cancel'},
        {
          label: 'Clear',
          variant: 'destructive',
          onPress: async () => {
            try {
              await clearWebViewData();
              Toast.show('WebView data cleared', Toast.SHORT);
            } catch (error) {
              console.error('Failed to clear WebView data:', error);
              Toast.show(
                'Failed to clear WebView data',
                Toast.SHORT,
              );
            }
          },
        },
      ],
    });
  }, []);

  const reloadApp = useCallback(async (reason: string) => {
    if (Updates.isEnabled) {
      await Updates.reloadAsync();
      return;
    }
    DevSettings.reload(reason);
  }, []);

  const eraseAllLocalData = useCallback(async () => {
    clearAllMMKVStorage();
    await reloadApp('All MMKV storage erased');
  }, [reloadApp]);

  const confirmEraseAllLocalData = useCallback(() => {
    showAppDialog({
      title: 'Erase all local data?',
      message:
        'This permanently erases every TANVI MMKV store, including settings, installed provider data, Library, Continue watching, download records, and cached state. This cannot be undone. Downloaded media files on disk are not deleted.',
      variant: 'error',
      actions: [
        {label: 'Cancel'},
        {
          label: 'Erase everything',
          variant: 'destructive',
          onPress: eraseAllLocalData,
        },
      ],
    });
  }, [eraseAllLocalData]);

  const exportBackupHandler = useCallback(async (selection: BackupSelection) => {
    setBackupOptionsVisible(false);
    try {
      if (await exportBackup(selection)) {
        Toast.show('Backup saved', Toast.SHORT);
      }
    } catch (error) {
      console.error('Failed to export backup:', error);
      Toast.show('Failed to save backup', Toast.SHORT);
    }
  }, []);

  const confirmRestoreMainBackup = useCallback((backup: VegaBackup) => {
    showAppDialog({
      title: 'Restore backup?',
      message:
        `This restores ${[
          backup.settings !== undefined && 'settings',
          backup.library !== undefined && 'library',
          backup.providers !== undefined && 'providers',
          backup.history !== undefined && 'watch history',
          backup.progress !== undefined && 'watch progress',
          backup.audioCache !== undefined && 'audio cache',
        ].filter(Boolean).join(', ')}. Sections absent from the backup stay unchanged. TANVI will restart after restoring.`,
      actions: [
        {label: 'Cancel'},
        {
          label: 'Restore',
          variant: 'primary',
          onPress: async () => {
            restoreBackup(backup);
            await reloadApp('Backup restored');
          },
        },
      ],
    });
  }, [reloadApp]);

  const openOnDeviceImportChooser = useCallback(
    async (kind: 'main' | 'audioCache') => {
      try {
        setOnDeviceBackupFiles(await listOnDeviceBackupFiles());
        setOnDeviceImportFor(kind);
      } catch (error) {
        console.log('Error listing on-device backups:', error);
        showAppDialog({
          title: 'Could not list backup files',
          message: 'TANVI could not read its TANVI folder on this device.',
          variant: 'error',
          actions: [{label: 'OK'}],
        });
      }
    },
    [],
  );

  const importBackupHandler = useCallback(async () => {
    // Fire OS has no usable system document picker: choose from the
    // on-device TANVI folder in-app instead.
    if (isFireTVDevice()) {
      openOnDeviceImportChooser('main');
      return;
    }
    try {
      const backup = await pickBackup();
      if (!backup) {
        return;
      }
      confirmRestoreMainBackup(backup);
    } catch (error) {
      showAppDialog({
        title: 'Could not restore backup',
        message:
          error instanceof Error ? error.message : 'Failed to read the file',
        variant: 'error',
        actions: [{label: 'OK'}],
      });
    }
  }, [confirmRestoreMainBackup, openOnDeviceImportChooser]);

  const pickAudioBackupFolder = useCallback(async (): Promise<SafDownloadLocation | null> => {
    // Fire OS has no usable system folder picker: use the fixed TANVI
    // folder on this device (same folder exports write to).
    if (isFireTVDevice()) {
      return new Promise(resolve => {
        showAppDialog({
          title: 'Backup folder',
          message:
            'Fire TV has no usable system folder picker, so audio-cache backups are saved to the TANVI folder on this device — the same folder backup exports use. You can import them back from the on-device backup list.',
          actions: [
            {label: 'Cancel', onPress: () => resolve(null)},
            {
              label: 'Use TANVI folder',
              variant: 'primary',
              onPress: async () => {
                const location = createDefaultBackupFolderLocation();
                settingsStorage.setAudioCacheBackupLocation(location);
                setAudioBackupFolderState(location);
                await refreshAudioCacheBackupSchedule();
                Toast.show('Backup folder saved', Toast.SHORT);
                resolve(location);
              },
            },
          ],
        });
      });
    }
    try {
      const picked = await selectDownloadLocation();
      if (picked.status === 'cancelled') {
        return null;
      }
      if (picked.status === 'restricted') {
        Toast.show(RESTRICTED_DOWNLOAD_LOCATION_MESSAGE, Toast.LONG);
        return null;
      }
      if (!isSafDownloadLocation(picked.location)) {
        Toast.show(UNREADABLE_DOWNLOAD_LOCATION_MESSAGE, Toast.LONG);
        return null;
      }
      if (!(await validateDownloadLocationAccess(picked.location))) {
        Toast.show(UNREADABLE_DOWNLOAD_LOCATION_MESSAGE, Toast.LONG);
        return null;
      }
      settingsStorage.setAudioCacheBackupLocation(picked.location);
      setAudioBackupFolderState(picked.location);
      await refreshAudioCacheBackupSchedule();
      Toast.show('Backup folder saved', Toast.SHORT);
      return picked.location;
    } catch (error) {
      console.log('Error picking audio cache backup folder:', error);
      Toast.show('Unable to open folder picker', Toast.LONG);
      return null;
    }
  }, []);

  const askForAudioBackupFolder = useCallback(
    (): Promise<SafDownloadLocation | null> =>
      new Promise(resolve => {
        showAppDialog({
          title: 'Choose backup folder',
          message:
            'Android does not allow choosing the Downloads folder itself. In the next screen open Downloads (or USB storage), create or open a subfolder such as TANVI, then tap "Use this folder".',
          actions: [
            {label: 'Cancel', onPress: () => resolve(null)},
            {
              label: 'Choose folder',
              variant: 'primary',
              onPress: () => {
                pickAudioBackupFolder().then(resolve);
              },
            },
          ],
        });
      }),
    [pickAudioBackupFolder],
  );

  const ensureAudioBackupFolder = useCallback(async (): Promise<SafDownloadLocation | null> => {
    const existing = getAudioCacheBackupFolder();
    if (existing) {
      return existing;
    }
    return askForAudioBackupFolder();
  }, [askForAudioBackupFolder]);

  const chooseAudioCacheBackupFrequency = useCallback(() => {
    const options: Array<{value: AudioCacheBackupFrequency; label: string}> = [
      {value: 'off', label: 'Off'},
      {value: 'daily', label: 'Daily'},
      {value: 'weekly', label: 'Weekly'},
      {value: 'monthly', label: 'Monthly'},
    ];
    showAppDialog({
      title: 'Automatic audio cache backup',
      message:
        'TANVI will save the audio-format cache in the selected shared backup folder. Android may delay scheduled backups while the device is asleep.',
      actions: [
        {label: 'Cancel'},
        ...options.map(option => ({
          label: option.value === audioBackupFrequency ? `${option.label} ✓` : option.label,
          variant: 'primary' as const,
          onPress: async () => {
            if (option.value !== 'off') {
              const folder = await ensureAudioBackupFolder();
              if (!folder) {
                return;
              }
              if (!(await validateDownloadLocationAccess(folder))) {
                showAppDialog({
                  title: 'Backup folder unavailable',
                  message:
                    'TANVI cannot access the selected backup folder. Choose a shared subfolder inside Downloads or USB storage again.',
                  actions: [{label: 'OK', variant: 'primary'}],
                });
                return;
              }
            }

            try {
              await setAudioCacheBackupFrequency(option.value);
              setAudioBackupFrequencyState(option.value);
              setAudioBackupStatus(await getAudioCacheBackupStatus());
              Toast.show(
                option.value === 'off'
                  ? 'Automatic audio cache backup turned off'
                  : `Audio cache backup set to ${option.label.toLowerCase()}`,
                Toast.SHORT,
              );
            } catch (error) {
              showAppDialog({
                title: 'Could not set up backup',
                message:
                  error instanceof Error
                    ? error.message
                    : 'TANVI could not save the audio cache backup.',
                variant: 'error',
                actions: [{label: 'OK'}],
              });
            }
          },
        })),
      ],
    });
  }, [audioBackupFrequency]);

  const handleAudioCacheBackupNow = useCallback(async () => {
    const folder = await ensureAudioBackupFolder();
    if (!folder) {
      return;
    }
    try {
      if (!(await validateDownloadLocationAccess(folder))) {
        throw new Error('TANVI cannot access the selected backup folder.');
      }
      await backupAudioCacheNow(folder.uri);
      setAudioBackupStatus(await getAudioCacheBackupStatus());
      Toast.show('Audio cache backup saved', Toast.SHORT);
    } catch (error) {
      showAppDialog({
        title: 'Could not save audio cache backup',
        message:
          error instanceof Error ? error.message : 'The selected folder is unavailable.',
        variant: 'error',
        actions: [{label: 'OK'}],
      });
    }
  }, [ensureAudioBackupFolder]);

  const handleAudioCacheExport = useCallback(async () => {
    try {
      if (await exportAudioCacheBackup()) {
        Toast.show('Audio cache backup exported', Toast.SHORT);
      }
    } catch (error) {
      showAppDialog({
        title: 'Could not export audio cache',
        message: error instanceof Error ? error.message : 'Export failed.',
        variant: 'error',
        actions: [{label: 'OK'}],
      });
    }
  }, []);

  const confirmImportAudioCache = useCallback((backup: AudioCacheBackupFile) => {
    const itemCount = Object.keys(backup.cache.formatsByContent).length;
    showAppDialog({
      title: 'Import audio cache backup?',
      message: `This replaces the current audio-format cache with ${itemCount} cached movie or show entries.`,
      actions: [
        {label: 'Cancel'},
        {
          label: 'Import',
          variant: 'primary',
          onPress: async () => {
            restoreAudioCacheBackup(backup);
            await refreshAudioCacheBackupSchedule().catch(error =>
              console.warn('[AudioCacheBackup] Snapshot refresh failed:', error),
            );
            Toast.show('Audio cache backup imported', Toast.SHORT);
          },
        },
      ],
    });
  }, []);

  const handleAudioCacheImport = useCallback(async () => {
    if (isFireTVDevice()) {
      openOnDeviceImportChooser('audioCache');
      return;
    }
    try {
      const backup = await pickAudioCacheBackup();
      if (!backup) return;
      confirmImportAudioCache(backup);
    } catch (error) {
      showAppDialog({
        title: 'Could not import audio cache backup',
        message: error instanceof Error ? error.message : 'The file could not be read.',
        variant: 'error',
        actions: [{label: 'OK'}],
      });
    }
  }, [confirmImportAudioCache, openOnDeviceImportChooser]);

  const backupFrequencyLabel = {
    off: 'Off',
    daily: 'Daily',
    weekly: 'Weekly',
    monthly: 'Monthly',
  }[audioBackupFrequency];
  const backupLocationLabel = audioBackupFolder?.label
    ?? 'Choose a shared subfolder in Downloads or USB storage';
  const lastBackupLabel = audioBackupStatus?.lastBackupAt
    ? `Last backup: ${new Date(audioBackupStatus.lastBackupAt).toLocaleString()}`
    : 'No shared-folder backup yet';
  const audioBackupDescription = audioBackupStatus?.lastError
    ? `${backupFrequencyLabel} · ${backupLocationLabel} · Backup issue: ${audioBackupStatus.lastError.slice(0, 72)}`
    : `${backupFrequencyLabel} · ${backupLocationLabel} · ${lastBackupLabel}`;

  return (
    <TVFocusGuide
      autoFocus={true}
      trapFocusRight={true}
      trapFocusDown={true}
      style={{flex: 1}}>
      <SettingsPage>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            marginBottom: 12,
          }}>
          <TVFocusable
            hasTVPreferredFocus={isTV}
            accessibilityLabel="Go back"
            accessibilityRole="button"
            onPress={() => navigation.goBack()}
            borderRadius={22}
            style={{
              alignItems: 'center',
              height: 44,
              justifyContent: 'center',
              marginRight: 10,
              width: 44,
            }}>
            <MaterialCommunityIcons
              name="arrow-left"
              size={28}
              color={colors.onBackground}
            />
          </TVFocusable>
          <AppText
            role="headlineLargeEmphasized"
            className="text-m3-on-background">
            Data management
          </AppText>
        </View>
        <AppText
          role="bodyLarge"
          className="mb-7 mt-1 text-m3-on-surface-variant">
          Backups, cache, watch progress, and sync
        </AppText>

        <SettingsSection title="Sync">
          <SettingsSwitchRow
            title="Sync"
            description="Sync watch history, watchlist, and downloads across devices via the download folder"
            value={syncEnabled}
            divider={true}
            onValueChange={handleSyncToggle}
          />
          {cloudConfigured ? (
            <SettingsRow
              title="Cloud sync status"
              description={
                cloudSyncStatus.lastError
                  ? `Error: ${cloudSyncStatus.lastError}`
                  : cloudSyncStatus.lastSyncedAt
                    ? `Last synced ${new Date(
                        cloudSyncStatus.lastSyncedAt,
                      ).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: 'numeric',
                        minute: '2-digit',
                      })} — tap to sync now`
                    : 'Not synced yet — tap to sync now'
              }
              icon={
                cloudSyncStatus.lastError
                  ? 'cloud-alert-outline'
                  : 'cloud-check-outline'
              }
              divider={true}
              onPress={() => {
                syncCloudNow().catch(() => undefined);
              }}
            />
          ) : null}
          {!cloudConfigured ? (
            <SettingsRow
              title="Cloud sync local"
              description="Sync via this device only; QR pairing creates a shared space on another device"
              icon="cloud-download-outline"
              divider={false}
            />
          ) : cloudUserEmail && !cloudPairingCode && !cloudPairingStarting ? (
            <>
              <SettingsRow
                title="Cloud sync connected"
                description={cloudUserEmail}
                icon="cloud-check-outline"
                onPress={handleCloudSignOut}
              />
              <SettingsRow
                title="Sign out of cloud sync"
                description="Stops cloud sync on this device; local data stays untouched"
                icon="logout"
                divider={true}
                onPress={handleCloudSignOut}
              />
              <SettingsRow
                title="Delete cloud data"
                description="Permanently deletes synced data for this account from the cloud"
                icon="cloud-off-outline"
                divider={false}
                onPress={handleCloudDeleteData}
              />
            </>
          ) : isTV ? (
            cloudPairingCode ? (
              <>
                <View style={{alignItems: 'center', gap: 10, paddingVertical: 12}}>
                  <View style={{backgroundColor: '#FFFFFF', padding: 12, borderRadius: 12}}>
                    <QRCode
                      value={buildCloudPairingQr(cloudPairingCode)}
                      size={220}
                      backgroundColor="#FFFFFF"
                      color="#000000"
                    />
                  </View>
                  <AppText role="headlineMediumEmphasized" style={{color: colors.onSurface}}>
                    Code {cloudPairingCode}
                  </AppText>
                  {cloudPairingSecondsLeft != null ? (
                    <AppText
                      role="bodyMedium"
                      style={{color: colors.onSurfaceVariant}}>
                      Code expires in{' '}
                      {Math.floor(cloudPairingSecondsLeft / 60)}:
                      {String(cloudPairingSecondsLeft % 60).padStart(2, '0')}
                      {'\n'}A new code appears automatically after expiry.
                    </AppText>
                  ) : null}
                  <AppText
                    role="bodyMedium"
                    style={{color: colors.onSurfaceVariant, textAlign: 'center'}}>
                    Scan this with TANVI on your phone to connect cloud sync.
                  </AppText>
                </View>
                <SettingsRow
                  title="Cancel pairing"
                  description="Stop waiting for the phone"
                  icon="close"
                  divider={false}
                  onPress={handleCloudCancelPairing}
                />
              </>
            ) : cloudPairingStarting ? (
              <View style={{alignItems: 'center', paddingVertical: 16}}>
                <AppText
                  role="bodyLarge"
                  style={{color: colors.onSurfaceVariant, textAlign: 'center'}}>
                  Getting pairing code…
                </AppText>
              </View>
            ) : cloudIsAnonymous && cloudTvLinked ? (
              <>
                <SettingsRow
                  title="Cloud sync connected"
                  description="Linked device"
                  icon="cloud-check-outline"
                  onPress={handleCloudSignOut}
                />
                <SettingsRow
                  title="Sign out of cloud sync"
                  description="Stops cloud sync on this device; local data stays untouched"
                  icon="logout"
                  divider={true}
                  onPress={handleCloudSignOut}
                />
                <SettingsRow
                  title="Delete cloud data"
                  description="Permanently deletes synced data from the cloud"
                  icon="cloud-off-outline"
                  divider={false}
                  onPress={handleCloudDeleteData}
                />
              </>
            ) : (
              <SettingsRow
                title="Scan TV code"
                description="Connect a TV showing a cloud code"
                icon="qrcode-scan"
                divider={false}
                onPress={() => setCloudScanOpen(true)}
              />
            )
          ) : (
            <>
              <View style={{gap: 8, paddingHorizontal: 16, paddingVertical: 8}}>
                <TextInput
                  style={{
                    borderWidth: 1,
                    borderColor: colors.outlineVariant,
                    borderRadius: 12,
                    paddingHorizontal: 12,
                    paddingVertical: 10,
                    color: colors.onSurface,
                    backgroundColor: colors.surfaceContainerHigh,
                  }}
                  value={cloudEmail}
                  onChangeText={setCloudEmail}
                  placeholder="Email"
                  placeholderTextColor={colors.onSurfaceVariant}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="email-address"
                />
                <TextInput
                  style={{
                    borderWidth: 1,
                    borderColor: colors.outlineVariant,
                    borderRadius: 12,
                    paddingHorizontal: 12,
                    paddingVertical: 10,
                    color: colors.onSurface,
                    backgroundColor: colors.surfaceContainerHigh,
                  }}
                  value={cloudPassword}
                  onChangeText={setCloudPassword}
                  placeholder="Password"
                  placeholderTextColor={colors.onSurfaceVariant}
                  secureTextEntry={true}
                />
              </View>
              <SettingsRow
                title="Sign in to cloud"
                description="Use the same account on every device"
                icon="login"
                onPress={() => handleCloudEmailAuth('signin')}
              />
              <SettingsRow
                title="Create cloud account"
                description="New email and password for cloud sync"
                icon="account-plus-outline"
                onPress={() => handleCloudEmailAuth('signup')}
              />
              <SettingsRow
                title="Scan TV code"
                description="Connect a TV showing a cloud code"
                icon="qrcode-scan"
                onPress={() => setCloudScanOpen(true)}
              />
              <View style={{flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingVertical: 8}}>
                <TextInput
                  style={{
                    flex: 1,
                    borderWidth: 1,
                    borderColor: colors.outlineVariant,
                    borderRadius: 12,
                    paddingHorizontal: 12,
                    paddingVertical: 10,
                    color: colors.onSurface,
                    backgroundColor: colors.surfaceContainerHigh,
                  }}
                  value={cloudManualCode}
                  onChangeText={setCloudManualCode}
                  placeholder="TV 6-digit code"
                  placeholderTextColor={colors.onSurfaceVariant}
                  keyboardType="number-pad"
                  maxLength={6}
                />
              </View>
              <SettingsRow
                title="Connect with TV code"
                description="Approve the TV showing this code"
                icon="cloud-outline"
                divider={false}
                onPress={() => handleCloudApproveCode(cloudManualCode)}
              />
            </>
          )}
        </SettingsSection>

        <SettingsSection title="Watch Progress">
          <SettingsRow
            title="Clear watch progress"
            description="Reset playback progress for all episodes and videos"
            icon="history"
            divider={false}
            onPress={confirmClearWatchProgress}
          />
        </SettingsSection>

        {Platform.OS === 'android' && (
          <SettingsSection title="Audio Format Cache">
            <SettingsRow
              title="Backup folder"
              description={backupLocationLabel}
              icon="folder-open-outline"
              onPress={() => {
                pickAudioBackupFolder();
              }}
            />
            <SettingsRow
              title="Automatic cache backup"
              description={audioBackupDescription}
              icon="calendar-clock"
              onPress={chooseAudioCacheBackupFrequency}
            />
            <SettingsRow
              title="Back up audio cache now"
              description="Save the latest scan results to the selected shared backup folder"
              icon="cloud-upload-outline"
              onPress={handleAudioCacheBackupNow}
            />
            <SettingsRow
              title="Export audio cache backup"
              description="Choose a file location to keep a copy outside the app"
              icon="content-save-outline"
              onPress={handleAudioCacheExport}
            />
            <SettingsRow
              title="Import audio cache backup"
              description="Restore previously scanned audio formats from a backup file"
              icon="backup-restore"
              divider={false}
              onPress={handleAudioCacheImport}
            />
            <SettingsSwitchRow
              title="Background audio scan while playing"
              description="Scan for audio providers in the background while a movie or episode is playing. Toggle off if you experience buffering or want to conserve bandwidth."
              onValueChange={handleBackgroundScanToggle}
              value={backgroundScanWhilePlaying}
            />
          </SettingsSection>
        )}

        <SettingsSection title="Backup & Cache">
          <SettingsRow
            title="Clear Cache"
            description="Clear temporary cache and images"
            icon="delete-outline"
            onPress={clearCacheHandler}
          />
          <SettingsRow
            title="Clear WebView data"
            description="Clear WebView cache, cookies, and site storage"
            icon="web-remove"
            onPress={confirmClearWebViewData}
          />
          <SettingsRow
            title="Export backup"
            description="Save settings, providers, library and audio cache to a file"
            icon="content-save-outline"
            onPress={() => setBackupOptionsVisible(true)}
          />
          <SettingsRow
            title="Import backup"
            description="Restore settings, providers, library and audio cache from a file"
            icon="backup-restore"
            onPress={importBackupHandler}
          />
          <SettingsRow
            title="Erase all local data"
            description="Erase all local data"
            icon="delete-alert-outline"
            divider={false}
            onPress={confirmEraseAllLocalData}
          />
        </SettingsSection>
      </SettingsPage>
      {backupOptionsVisible && (
        <BackupExportDialog
          onClose={() => setBackupOptionsVisible(false)}
          onExport={exportBackupHandler}
        />
      )}
      {onDeviceImportFor && (
        <BackupImportDialog
          title={
            onDeviceImportFor === 'main'
              ? 'Import backup'
              : 'Import audio cache backup'
          }
          files={onDeviceBackupFiles}
          onClose={() => setOnDeviceImportFor(null)}
          onSelect={async file => {
            const kind = onDeviceImportFor;
            setOnDeviceImportFor(null);
            try {
              const text = await readOnDeviceBackupFile(file.path);
              if (kind === 'main') {
                confirmRestoreMainBackup(parseBackup(text));
              } else {
                confirmImportAudioCache(parseAudioCacheBackup(text));
              }
            } catch (error) {
              showAppDialog({
                title:
                  kind === 'main'
                    ? 'Could not restore backup'
                    : 'Could not import audio cache backup',
                message:
                  error instanceof Error
                    ? error.message
                    : 'The file could not be read.',
                variant: 'error',
                actions: [{label: 'OK'}],
              });
            }
          }}
        />
      )}
      {cloudScanOpen && (
        <VegaCastScanner
          urlPattern={/^tanvi-cloud:\/\//i}
          onClose={() => setCloudScanOpen(false)}
          onScan={raw => {
            setCloudScanOpen(false);
            const code = parseCloudPairingQr(raw);
            if (code) {
              handleCloudApproveCode(code);
            } else {
              Toast.show('That QR code is not a TANVI cloud code', Toast.LONG);
            }
          }}
        />
      )}
    </TVFocusGuide>
  );
}
