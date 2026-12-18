import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import {useFocusEffect} from '@react-navigation/native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback} from 'react';
import {BackHandler, View} from 'react-native';
import {TVFocusable} from '../../components/tv';
import AppText from '../../components/ui/Text';
import SettingsPage from '../../components/ui/SettingsPage';
import SettingsSection from '../../components/ui/SettingsSection';
import type {SettingsStackParamList} from '../../App';
import {isTV} from '../../lib/tv';
import {useM3Colors} from '../../theme/M3PaletteContext';

type Props = NativeStackScreenProps<SettingsStackParamList, 'CloudSyncHelp'>;

const Paragraph = ({children}: {children: React.ReactNode}) => (
  <View style={{paddingHorizontal: 16}}>
    <AppText role="bodyMedium" style={{marginBottom: 12, lineHeight: 21}}>
      {children}
    </AppText>
  </View>
);

export default function CloudSyncHelp({navigation}: Props) {
  const colors = useM3Colors();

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

  return (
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
          Cloud sync & pairing
        </AppText>
      </View>

      <SettingsSection title="Pairing a TV (QR-first)">
        <Paragraph>
          1. On the TV, open Settings → Data management → Sync → Connect
          cloud account. A QR code and 6-digit code appear with a countdown
          (10 minutes; a fresh code appears automatically after expiry).
        </Paragraph>
        <Paragraph>
          2. On your phone, sign in to cloud sync with your email/password
          (or create an account). Your email account owns the sync space.
        </Paragraph>
        <Paragraph>
          3. Scan the TV QR code (or type the 6-digit code) and approve.
          The TV joins your email account’s space and both devices sync
          under the same email account.
        </Paragraph>
        <Paragraph>
          The TV’s silent anonymous sign-in only creates the pairing
          request — it is not a separate account.
        </Paragraph>
      </SettingsSection>

      <SettingsSection title="Two different QR codes">
        <Paragraph>
          Cloud pairing QR (in Data management → Sync) links this device to
          your email cloud space over the internet.
        </Paragraph>
        <Paragraph>
          Cast/setup pairing QR (in Device pairing settings) copies setup
          between phone and TV over your local network only. They are
          unrelated — use the cloud QR for cloud sync.
        </Paragraph>
      </SettingsSection>

      <SettingsSection title="What syncs">
        <Paragraph>
          Continue watching and playback positions, My List and library
          collections, followed shows, completed-download entries (the video
          files themselves stay on each device), audio-format scan results
          (only items missing on the other device), settings, search
          history, and your installed providers.
        </Paragraph>
        <Paragraph>
          Deletions also sync. The sync on/off toggle itself is per-device
          and never syncs.
        </Paragraph>
      </SettingsSection>

      <SettingsSection title="Sync status and retry">
        <Paragraph>
          Data management shows “Cloud sync status” with the last synced
          time or the current error. Tap it to sync immediately. Failed
          syncs retry automatically with increasing delays; local use never
          requires sign-in.
        </Paragraph>
      </SettingsSection>

      <SettingsSection title="Deleting cloud data">
        <Paragraph>
          “Delete cloud data” (in Data management, when connected)
          permanently deletes the cloud space and all synced records, then
          signs this device out. Local data on this device stays. Other
          devices keep their local data and must sign in or pair again to
          start a fresh cloud space.
        </Paragraph>
      </SettingsSection>

      <SettingsSection title="TV and mobile modes">
        <Paragraph>
          The pill button next to search on Home switches between TV and
          mobile layouts and restarts the app to apply. On a TV you can
          preview the phone layout; on a phone you can preview the TV
          layout. “TV remote mode” and “Mobile layout on TV” switches are
          also in Appearance settings.
        </Paragraph>
        <Paragraph>
          When TV mode is forced on a mobile device, a transparent touch
          D-pad appears at the bottom-right so remote behaviour can be
          tested by touch. Turn it off anytime in Appearance settings —
          physical remotes are never affected by that switch.
        </Paragraph>
      </SettingsSection>
    </SettingsPage>
  );
}
