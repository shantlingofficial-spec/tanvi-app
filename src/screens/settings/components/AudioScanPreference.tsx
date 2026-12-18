import React from 'react';
import {Platform} from 'react-native';
import SettingsRow from '../../../components/ui/SettingsRow';
import SettingsSection from '../../../components/ui/SettingsSection';
import SettingsSwitchRow from '../../../components/ui/SettingsSwitchRow';
import useAudioCatalogScanStore from '../../../lib/zustand/audioCatalogScanStore';

const getStatusLabel = (status: string): string => {
  switch (status) {
    case 'starting':
      return 'Starting audio scan';
    case 'scanning':
      return 'Scanning provider catalogs';
    case 'paused':
      return 'Audio scan paused';
    case 'waiting-network':
      return 'Waiting for Wi-Fi';
    case 'waiting-playback':
      return 'Paused during playback';
    case 'waiting-title':
      return 'Prioritizing the open title';
    case 'up-to-date':
      return 'Catalog scan up to date';
    case 'error':
      return 'Some sources need a later retry';
    default:
      return 'Audio scan will start shortly';
  }
};

const AudioScanPreference = () => {
  const paused = useAudioCatalogScanStore(state => state.paused);
  const wifiOnly = useAudioCatalogScanStore(state => state.wifiOnly);
  const status = useAudioCatalogScanStore(state => state.status);
  const currentProviderName = useAudioCatalogScanStore(
    state => state.currentProviderName,
  );
  const currentTitle = useAudioCatalogScanStore(state => state.currentTitle);
  const scannedCount = useAudioCatalogScanStore(state => state.scannedCount);
  const providerCount = useAudioCatalogScanStore(state => state.providerCount);
  const lastError = useAudioCatalogScanStore(state => state.lastError);
  const setPaused = useAudioCatalogScanStore(state => state.setPaused);
  const setWifiOnly = useAudioCatalogScanStore(state => state.setWifiOnly);

  const progress = [currentProviderName, currentTitle]
    .filter(Boolean)
    .join(' · ');
  const progressDetails = [
    `${scannedCount} titles checked this session`,
    `${providerCount} providers`,
  ].join(' · ');
  const description = lastError || [progress, progressDetails].filter(Boolean).join(' · ');

  return (
    <SettingsSection title="Audio scanning">
      <SettingsSwitchRow
        title="Scan audio automatically"
        description="Scans installed provider catalogs while TANVI is active. It pauses during playback or when TANVI is in the background, and prioritizes open titles."
        value={!paused}
        onValueChange={enabled => setPaused(!enabled)}
      />
      {Platform.OS === 'android' ? (
        <SettingsSwitchRow
          title="Wi-Fi only"
          description="Waits for a Wi-Fi connection before continuing catalog scans."
          value={wifiOnly}
          divider={false}
          onValueChange={setWifiOnly}
        />
      ) : null}
      <SettingsRow
        title={getStatusLabel(status)}
        description={description}
        icon="surround-sound"
        divider={false}
      />
    </SettingsSection>
  );
};

export default AudioScanPreference;
