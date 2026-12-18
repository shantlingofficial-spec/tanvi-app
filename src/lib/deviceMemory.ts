import {NativeModules} from 'react-native';

// Used when the native module is missing: a low-end phone.
const FALLBACK_HEAP_LIMIT_MB = 192;
const FALLBACK_TOTAL_RAM_MB = 2048;

const readNative = (name: 'heapLimitMB' | 'totalRamMB', fallback: number) => {
  const module = NativeModules.VegaDeviceMemory;
  const getter = name === 'heapLimitMB' ? 'getHeapLimitMB' : 'getTotalRamMB';
  let value: unknown;
  try {
    // Bridgeless interop exposes module constants through getConstants();
    // the sync method covers builds where constants are not forwarded.
    value =
      module?.[name] ?? module?.getConstants?.()?.[name] ?? module?.[getter]?.();
  } catch {}
  return typeof value === 'number' && value > 0 ? value : fallback;
};

/** The app's Java heap limit in MB (includes largeHeap). */
export const getHeapLimitMB = () =>
  readNative('heapLimitMB', FALLBACK_HEAP_LIMIT_MB);

/** Total device RAM in MB. */
export const getTotalRamMB = () =>
  readNative('totalRamMB', FALLBACK_TOTAL_RAM_MB);

export interface DeviceCompatibilityInfo {
  supportedAbis: string[];
  appProcess64Bit: boolean | null;
}

/** Android ABI details used by the device compatibility report. */
export const getDeviceCompatibilityInfo = (): DeviceCompatibilityInfo => {
  const module = NativeModules.VegaDeviceMemory;
  let values: Record<string, unknown> = module ?? {};
  try {
    values = {...(module?.getConstants?.() ?? {}), ...(module ?? {})};
  } catch {}

  const rawAbis = values.supportedAbis;
  const supportedAbis = Array.isArray(rawAbis)
    ? rawAbis.filter((abi): abi is string => typeof abi === 'string')
    : typeof rawAbis === 'string'
      ? rawAbis.split(',').map(abi => abi.trim()).filter(Boolean)
      : [];
  const appProcess64Bit =
    typeof values.appProcess64Bit === 'boolean' ? values.appProcess64Bit : null;

  return {supportedAbis, appProcess64Bit};
};

