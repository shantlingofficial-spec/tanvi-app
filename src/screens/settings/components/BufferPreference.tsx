import React, {useState} from 'react';
import SettingsSection from '../../../components/ui/SettingsSection';
import SettingsSliderRow from '../../../components/ui/SettingsSliderRow';
import SettingsSwitchRow from '../../../components/ui/SettingsSwitchRow';
import {syncParallelStreaming} from '../../../lib/parallelStreaming';
import {BUFFER_LIMITS, settingsStorage} from '../../../lib/storage';

const formatSize = (mb: number) => (mb === 0 ? 'Off' : `${mb} MB`);

/**
 * Player buffer preferences have the same selectable limits on every device.
 * The native player still guards actual allocation against available memory.
 */
const BufferPreference = () => {
  const [parallelStreaming, setParallelStreaming] = useState(() =>
    settingsStorage.getParallelStreaming(),
  );
  const [back, setBack] = useState(() => settingsStorage.getBackBufferMB());
  const [forward, setForward] = useState(() =>
    settingsStorage.getForwardBufferMB(),
  );

  return (
    <SettingsSection title="Buffering">
      <SettingsSliderRow
        title="Forward buffer"
        description="Configurable up to 150 MB on every device. Playback still respects available device memory."
        icon="fast-forward"
        value={forward}
        min={BUFFER_LIMITS.forwardMin}
        max={BUFFER_LIMITS.forwardMax}
        step={BUFFER_LIMITS.step}
        valueDisplay={formatSize(forward)}
        widestValue={formatSize(BUFFER_LIMITS.forwardMax)}
        onValueChange={next => {
          setForward(next);
        }}
        onValueChangeFinished={next => settingsStorage.setForwardBufferMB(next)}
      />
      <SettingsSliderRow
        title="Back buffer"
        description="Configurable up to 75 MB on every device. Playback still respects available device memory."
        icon="rewind"
        value={back}
        min={0}
        max={BUFFER_LIMITS.backMax}
        step={BUFFER_LIMITS.step}
        valueDisplay={formatSize(back)}
        widestValue={formatSize(BUFFER_LIMITS.backMax)}
        onValueChange={next => {
          setBack(next);
        }}
        onValueChangeFinished={next => settingsStorage.setBackBufferMB(next)}
      />
      <SettingsSwitchRow
        title="Faster playback on slow servers"
        description="When one connection is slower than 1.5 MB/s, loads the next part of the video over up to 4 connections. Direct video links only, not HLS"
        value={parallelStreaming}
        divider={false}
        onValueChange={enabled => {
          setParallelStreaming(enabled);
          settingsStorage.setParallelStreaming(enabled);
          syncParallelStreaming(enabled);
        }}
      />
    </SettingsSection>
  );
};

export default BufferPreference;
