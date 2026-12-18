import {create} from 'zustand';
import {createJSONStorage, persist} from 'zustand/middleware';
import type {Catalog, Post} from '../providers/types';
import type {AudioScanResumePoint} from '../services/audioFormatScanner';
import {createZustandStorage} from '../storage/StorageService';

export interface AudioCatalogRetry {
  post: Post;
  attempts: number;
  nextRetryAt: number;
  resumePoint?: AudioScanResumePoint;
}

export interface AudioProviderCatalogCursor {
  providerValue: string;
  providerAuthor: string;
  providerUrl: string;
  providerVersion: string;
  catalogs: Catalog[] | null;
  catalogIndex: number;
  page: number;
  posts: Post[];
  postIndex: number;
  seenPageFingerprints: string[];
  nextRefreshAt: number;
  catalogRetryAt: number;
  catalogFailureCount: number;
  retries: AudioCatalogRetry[];
  activePostLink?: string;
  resumePoint?: AudioScanResumePoint;
}

export type AudioCatalogScanStatus =
  | 'idle'
  | 'starting'
  | 'scanning'
  | 'paused'
  | 'waiting-network'
  | 'waiting-playback'
  | 'waiting-title'
  | 'up-to-date'
  | 'error';

interface AudioCatalogScanRuntime {
  status: AudioCatalogScanStatus;
  currentProviderName?: string;
  currentTitle?: string;
  scannedCount: number;
  foundFormatCount: number;
  providerCount: number;
  lastError?: string;
}

interface AudioCatalogScanState extends AudioCatalogScanRuntime {
  paused: boolean;
  wifiOnly: boolean;
  roundRobinIndex: number;
  cursors: Record<string, AudioProviderCatalogCursor>;
  setPaused: (paused: boolean) => void;
  setWifiOnly: (wifiOnly: boolean) => void;
  setRoundRobinIndex: (index: number) => void;
  setCursor: (key: string, cursor: AudioProviderCatalogCursor) => void;
  setCursors: (cursors: Record<string, AudioProviderCatalogCursor>) => void;
  setRuntime: (runtime: Partial<AudioCatalogScanRuntime>) => void;
}

const useAudioCatalogScanStore = create<AudioCatalogScanState>()(
  persist(
    set => ({
      paused: false,
      wifiOnly: false,
      roundRobinIndex: 0,
      cursors: {},
      status: 'idle',
      scannedCount: 0,
      foundFormatCount: 0,
      providerCount: 0,
      setPaused: paused => set({paused}),
      setWifiOnly: wifiOnly => set({wifiOnly}),
      setRoundRobinIndex: roundRobinIndex => set({roundRobinIndex}),
      setCursor: (key, cursor) =>
        set(state => ({cursors: {...state.cursors, [key]: cursor}})),
      setCursors: cursors => set({cursors}),
      setRuntime: runtime => set(state => ({...runtime, status: runtime.status ?? state.status})),
    }),
    {
      name: 'audio-catalog-scan-v1',
      storage: createJSONStorage(() => createZustandStorage()),
      partialize: state => ({
        paused: state.paused,
        wifiOnly: state.wifiOnly,
        roundRobinIndex: state.roundRobinIndex,
        cursors: state.cursors,
      }),
    },
  ),
);

export default useAudioCatalogScanStore;
