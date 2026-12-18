import {DeviceEventEmitter, NativeModules, Platform} from 'react-native';

export interface SetupPairingInfo {
  ip: string;
  port: number;
}

export interface SetupPairingTarget {
  host: string;
  port: number;
  code: string;
}

export interface SetupReceivedPayload {
  json: string;
  deviceName?: string;
}

type SetupPairingNativeModule = {
  startPairing?: (code: string) => Promise<{ip: string; port: number}>;
  stopPairing?: () => Promise<boolean>;
  respondToPairing?: (approved: boolean) => Promise<boolean>;
};

const getNativeModule = (): SetupPairingNativeModule | undefined =>
  NativeModules.SetupPairing as SetupPairingNativeModule | undefined;

/** Start the on-device pairing server; resolves with LAN address + port. */
export const startSetupPairing = async (
  code: string,
): Promise<SetupPairingInfo> => {
  const native = getNativeModule();
  if (Platform.OS !== 'android' || !native?.startPairing) {
    throw new Error('Setup pairing is available on Android devices.');
  }
  const result = await native.startPairing(code);
  return {ip: String(result.ip), port: Number(result.port)};
};

export const stopSetupPairing = async (): Promise<void> => {
  try {
    await getNativeModule()?.stopPairing?.();
  } catch {
    // Server may already be stopped (screen closed) — nothing to clean up.
  }
};

export const respondToSetupPairing = async (
  approved: boolean,
): Promise<void> => {
  try {
    await getNativeModule()?.respondToPairing?.(approved);
  } catch {
    // The receiving screen may already be gone; the phone-side request
    // will simply time out and report it.
  }
};

export const onSetupReceived = (
  callback: (payload: SetupReceivedPayload) => void,
): {remove: () => void} =>
  DeviceEventEmitter.addListener('TanviSetupReceived', callback);

export const buildSetupQrPayload = (
  info: SetupPairingInfo,
  code: string,
): string =>
  `tanvi-setup://receive?host=${encodeURIComponent(info.ip)}&port=${info.port}&code=${code}`;

export const parseSetupQrPayload = (raw: string): SetupPairingTarget | null => {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'tanvi-setup:' || url.hostname !== 'receive') {
      return null;
    }
    const host = url.searchParams.get('host') ?? '';
    const port = Number(url.searchParams.get('port'));
    const code = url.searchParams.get('code') ?? '';
    if (!host || !Number.isInteger(port) || port <= 0 || !/^\d{6}$/.test(code)) {
      return null;
    }
    return {host, port, code};
  } catch {
    return null;
  }
};

/** Parse a manually typed "192.168.1.20:54321" + 6-digit code pair. */
export const parseManualSetupTarget = (
  hostPort: string,
  code: string,
): SetupPairingTarget | null => {
  const trimmedCode = code.trim();
  if (!/^\d{6}$/.test(trimmedCode)) {
    return null;
  }
  const [host, portText, ...rest] = hostPort.trim().split(':');
  const port = Number(portText);
  if (!host || rest.length > 0 || !Number.isInteger(port) || port <= 0) {
    return null;
  }
  return {host, port, code: trimmedCode};
};

/**
 * Send the backup JSON to a TV's pairing server. Resolves only after the
 * TV user accepts; throws Error with a user-ready message otherwise.
 */
export const sendSetupToTV = async (
  target: SetupPairingTarget,
  payloadJson: string,
  deviceName: string,
): Promise<void> => {
  let response: Response;
  try {
    response = await fetch(`http://${target.host}:${target.port}/setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-pair-code': target.code,
        'x-device-name': encodeURIComponent(deviceName),
      },
      body: payloadJson,
    });
  } catch {
    throw new Error(
      'Could not reach the TV. Check both devices are on the same Wi-Fi.',
    );
  }
  if (response.ok) {
    return;
  }
  if (response.status === 401) {
    throw new Error('Code invalid or expired — start again on the TV.');
  }
  if (response.status === 403) {
    throw new Error('Declined on the TV.');
  }
  if (response.status === 409) {
    throw new Error('This code was already used — start again on the TV.');
  }
  if (response.status === 408) {
    throw new Error('Timed out waiting for confirmation on the TV.');
  }
  throw new Error('The TV could not receive the setup.');
};
