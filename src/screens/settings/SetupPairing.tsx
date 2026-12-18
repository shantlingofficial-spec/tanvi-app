import React, {useCallback, useEffect, useState} from 'react';
import {ActivityIndicator, DevSettings, TextInput, View} from 'react-native';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import QRCode from 'react-native-qrcode-svg';
import * as Updates from 'expo-updates';
import Constants from 'expo-constants';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import type {SettingsStackParamList} from '../../App';
import {useM3Colors} from '../../theme/M3PaletteContext';
import {TVFocusable, TVFocusGuide} from '../../components/tv';
import SettingsPage from '../../components/ui/SettingsPage';
import SettingsSection from '../../components/ui/SettingsSection';
import SettingsRow from '../../components/ui/SettingsRow';
import SettingsSwitchRow from '../../components/ui/SettingsSwitchRow';
import AppText from '../../components/ui/Text';
import {VegaCastScanner} from '../../components/remote-player/VegaCastScanner';
import {isTV} from '../../lib/tv';
import {showAppDialog} from '../../lib/zustand/appDialogStore';
import {Toast} from '../../platform/feedback';
import {
  createBackup,
  parseBackup,
  restoreBackup,
  type BackupSelection,
} from '../../lib/backup';
import {
  buildSetupQrPayload,
  onSetupReceived,
  parseManualSetupTarget,
  parseSetupQrPayload,
  respondToSetupPairing,
  sendSetupToTV,
  startSetupPairing,
  stopSetupPairing,
  type SetupPairingInfo,
  type SetupPairingTarget,
} from '../../lib/setupPairing';

type Props = NativeStackScreenProps<SettingsStackParamList, 'SetupPairing'>;

const SETUP_SECTIONS: Array<{
  key: keyof BackupSelection;
  title: string;
  description: string;
}> = [
  {key: 'settings', title: 'Settings', description: 'Preferences, appearance and player settings'},
  {key: 'library', title: 'Library', description: 'Saved titles, categories and assignments'},
  {key: 'providers', title: 'Providers', description: 'Installed providers, sources and provider code'},
  {key: 'history', title: 'Watch history', description: 'Continue watching titles and resume positions'},
  {key: 'progress', title: 'Watch progress', description: 'Watched and partly watched episodes'},
  {key: 'audioCache', title: 'Audio cache', description: 'Scanned audio formats, quality and server cache'},
];

export default function SetupPairing({navigation}: Props) {
  const colors = useM3Colors();
  const receiveMode = isTV;

  // Receive (TV) state
  const [code] = useState(() =>
    String(Math.floor(100000 + Math.random() * 900000)),
  );
  const [pairingInfo, setPairingInfo] = useState<SetupPairingInfo | null>(null);
  const [pairingError, setPairingError] = useState<string | null>(null);

  // Send (phone) state
  const [selection, setSelection] = useState<BackupSelection>({
    settings: true,
    library: true,
    providers: true,
    history: true,
    progress: true,
    audioCache: true,
  });
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannedTarget, setScannedTarget] = useState<SetupPairingTarget | null>(null);
  const [manualHostPort, setManualHostPort] = useState('');
  const [manualCode, setManualCode] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!receiveMode) {
      return;
    }
    let cancelled = false;
    startSetupPairing(code)
      .then(info => {
        if (!cancelled) setPairingInfo(info);
      })
      .catch(error => {
        if (!cancelled) {
          setPairingError(
            error instanceof Error
              ? error.message
              : 'Could not start pairing on this device.',
          );
        }
      });
    const subscription = onSetupReceived(payload => {
      let backup;
      try {
        backup = parseBackup(payload.json);
      } catch (error) {
        respondToSetupPairing(false).catch(() => undefined);
        showAppDialog({
          title: 'Invalid setup',
          message:
            error instanceof Error
              ? error.message
              : 'That file is not a TANVI backup.',
          variant: 'error',
          actions: [{label: 'OK'}],
        });
        return;
      }
      const fromName = payload.deviceName?.trim();
      showAppDialog({
        title: 'Receive setup?',
        message: `${
          fromName ? `${fromName} wants` : 'A nearby phone wants'
        } to send TANVI settings, providers and library to this device. Nothing changes until you tap Import.`,
        actions: [
          {
            label: 'Cancel',
            onPress: () => {
              respondToSetupPairing(false).catch(() => undefined);
            },
          },
          {
            label: 'Import',
            variant: 'primary',
            onPress: async () => {
              try {
                restoreBackup(backup);
              } catch (error) {
                respondToSetupPairing(false).catch(() => undefined);
                showAppDialog({
                  title: 'Could not import setup',
                  message:
                    error instanceof Error
                      ? error.message
                      : 'The setup data could not be applied.',
                  variant: 'error',
                  actions: [{label: 'OK'}],
                });
                return;
              }
              await respondToSetupPairing(true);
              if (Updates.isEnabled) {
                await Updates.reloadAsync();
              } else {
                DevSettings.reload('Setup received');
              }
            },
          },
        ],
      });
    });
    return () => {
      cancelled = true;
      subscription.remove();
      stopSetupPairing().catch(() => undefined);
    };
  }, [receiveMode, code]);

  const handleSend = useCallback(async () => {
    const target =
      scannedTarget ?? parseManualSetupTarget(manualHostPort, manualCode);
    if (!target) {
      Toast.show(
        'Scan the TV QR code or enter its address and 6-digit code',
        Toast.LONG,
      );
      return;
    }
    if (!Object.values(selection).some(Boolean)) {
      Toast.show('Select at least one section', Toast.LONG);
      return;
    }
    setSending(true);
    try {
      const payloadJson = JSON.stringify(createBackup(selection));
      const deviceName = Constants.deviceName?.trim() || 'TANVI phone';
      await sendSetupToTV(target, payloadJson, deviceName);
      Toast.show('Setup sent — accepted on the TV', Toast.SHORT);
    } catch (error) {
      Toast.show(
        error instanceof Error ? error.message : 'Could not send setup to TV',
        Toast.LONG,
      );
    } finally {
      setSending(false);
    }
  }, [scannedTarget, manualHostPort, manualCode, selection]);

  const canSend = Object.values(selection).some(Boolean) && !sending;
  const inputStyle = {
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: colors.onSurface,
    backgroundColor: colors.surfaceContainerHigh,
  };

  return (
    <TVFocusGuide autoFocus={true} trapFocusRight={true} trapFocusDown={true} style={{flex: 1}}>
      <SettingsPage>
        <View style={{flexDirection: 'row', alignItems: 'center', marginBottom: 12}}>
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
          <AppText role="headlineLargeEmphasized" className="text-m3-on-background">
            Device pairing
          </AppText>
        </View>
        <AppText role="bodyLarge" className="mb-7 mt-1 text-m3-on-surface-variant">
          {receiveMode
            ? 'Show this code to your phone to copy your mobile setup to this TV'
            : 'Scan the QR code shown on your TV to copy this phone’s setup there'}
        </AppText>

        {receiveMode ? (
          <View style={{alignItems: 'center', gap: 16, paddingTop: 8}}>
            {pairingError ? (
              <AppText role="bodyLarge" style={{color: colors.error, textAlign: 'center'}}>
                {pairingError}
              </AppText>
            ) : !pairingInfo ? (
              <>
                <ActivityIndicator size="large" color={colors.primary} />
                <AppText role="bodyMedium" style={{color: colors.onSurfaceVariant}}>
                  Starting pairing…
                </AppText>
              </>
            ) : (
              <>
                <View
                  style={{
                    backgroundColor: '#FFFFFF',
                    padding: 16,
                    borderRadius: 16,
                  }}>
                  <QRCode
                    value={buildSetupQrPayload(pairingInfo, code)}
                    size={280}
                    backgroundColor="#FFFFFF"
                    color="#000000"
                  />
                </View>
                <AppText role="headlineMediumEmphasized" style={{color: colors.onSurface}}>
                  Code {code}
                </AppText>
                <AppText
                  role="bodyMedium"
                  style={{color: colors.onSurfaceVariant, textAlign: 'center'}}>
                  On your phone open TANVI → Send setup to TV, then scan this QR code.
                  {'\n'}Or enter {pairingInfo.ip}:{pairingInfo.port} and the code manually.
                </AppText>
                <AppText role="bodySmall" style={{color: colors.onSurfaceVariant}}>
                  Expires in 5 minutes · Leave this screen to cancel
                </AppText>
              </>
            )}
          </View>
        ) : (
          <>
            <SettingsSection title="TV connection">
              <SettingsRow
                title="Scan TV QR code"
                description={
                  scannedTarget
                    ? `TV found at ${scannedTarget.host}:${scannedTarget.port}`
                    : 'Scan the QR code shown on the TV'
                }
                icon="qrcode-scan"
                onPress={() => setScannerOpen(true)}
              />
              <View style={{flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingVertical: 8}}>
                <TextInput
                  style={{...inputStyle, flex: 2}}
                  value={manualHostPort}
                  onChangeText={setManualHostPort}
                  placeholder="TV address (192.168.1.20:54321)"
                  placeholderTextColor={colors.onSurfaceVariant}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <TextInput
                  style={{...inputStyle, flex: 1}}
                  value={manualCode}
                  onChangeText={setManualCode}
                  placeholder="Code"
                  placeholderTextColor={colors.onSurfaceVariant}
                  keyboardType="number-pad"
                  maxLength={6}
                />
              </View>
            </SettingsSection>

            <SettingsSection title="Setup to send">
              {SETUP_SECTIONS.map((section, index) => (
                <SettingsSwitchRow
                  key={section.key}
                  title={section.title}
                  description={section.description}
                  value={selection[section.key]}
                  divider={index < SETUP_SECTIONS.length - 1}
                  onValueChange={checked =>
                    setSelection(previous => ({...previous, [section.key]: checked}))
                  }
                />
              ))}
            </SettingsSection>

            <TVFocusable
              registerScreenFocus={false}
              accessibilityRole="button"
              accessibilityLabel="Send setup to TV"
              accessibilityState={{disabled: !canSend}}
              disabled={!canSend}
              onPress={handleSend}
              borderRadius={24}
              style={{
                marginTop: 8,
                padding: 14,
                borderRadius: 24,
                alignItems: 'center',
                backgroundColor: canSend ? colors.primary : colors.surfaceContainerHighest,
              }}>
              <AppText
                role="labelLarge"
                style={{color: canSend ? colors.onPrimary : colors.onSurfaceVariant}}>
                {sending ? 'Sending…' : 'Send setup to TV'}
              </AppText>
            </TVFocusable>
            <AppText
              role="bodySmall"
              style={{color: colors.onSurfaceVariant, marginTop: 12, textAlign: 'center'}}>
              Both devices must be on the same Wi-Fi. The TV asks you to confirm before importing.
            </AppText>
          </>
        )}
      </SettingsPage>
      {scannerOpen && (
        <VegaCastScanner
          urlPattern={/^tanvi-setup:\/\//i}
          onClose={() => setScannerOpen(false)}
          onScan={raw => {
            setScannerOpen(false);
            const parsed = parseSetupQrPayload(raw);
            if (parsed) {
              setScannedTarget(parsed);
              Toast.show('TV found — tap Send setup to TV', Toast.SHORT);
            } else {
              Toast.show('That QR code is not a TANVI setup code', Toast.LONG);
            }
          }}
        />
      )}
    </TVFocusGuide>
  );
}
