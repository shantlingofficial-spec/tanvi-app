import {create} from 'zustand';
import {createJSONStorage, persist} from 'zustand/middleware';
import {createZustandStorage} from '../storage/StorageService';

export const audioFormatCacheKey = (provider: string, contentLink: string) =>
  JSON.stringify([provider, contentLink]);

// Keep discovery results available immediately on repeat visits, but refresh
// them after a week so changed provider links do not leave stale badges forever.
export const AUDIO_FORMAT_SCAN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_PENDING_SCAN_SESSIONS = 20;

export interface CachedAudioFormatSource {
  format: string;
  /** Display name of the resolved provider server (for example CF Storage). */
  label: string;
  /** Full season/quality or movie-link title shown below the audio format. */
  qualityLabel: string;
  /** Index of the matching provider LinkList entry. */
  seasonIndex: number;
  /** Stable provider LinkList title used to restore a TV quality selection. */
  seasonTitle?: string;
  /** Movie/direct candidate URL, re-resolved when the entry is tapped. */
  episodeLink?: string;
  /** Exact provider server value used to re-resolve this source. */
  server?: string;
  streamQuality?: string;
  streamType?: string;
  streamIndex?: number;
}

interface AudioFormatCacheState {
  formatsByContent: Record<string, string[]>;
  sourcesByContent: Record<string, CachedAudioFormatSource[]>;
  scanSourcesByContent: Record<string, CachedAudioFormatSource[]>;
  completedScans: Record<string, true>;
  completedAtByScanKey: Record<string, number>;
  addSources: (key: string, sources: CachedAudioFormatSource[]) => void;
  beginSourcesScan: (key: string) => void;
  addScanSources: (key: string, sources: CachedAudioFormatSource[]) => void;
  finishSourcesScan: (key: string) => void;
  replaceSources: (key: string, sources: CachedAudioFormatSource[]) => void;
  invalidateScan: (scanKey: string) => void;
  markScanComplete: (scanKey: string) => void;
}

const sourceIdentity = (source: CachedAudioFormatSource) =>
  JSON.stringify([
    source.format,
    source.qualityLabel,
    source.label,
    source.seasonIndex,
    source.seasonTitle,
    source.episodeLink,
    source.server,
    source.streamQuality,
    source.streamType,
  ]);

const useAudioFormatCacheStore = create<AudioFormatCacheState>()(
  persist(
    set => ({
      formatsByContent: {},
      sourcesByContent: {},
      scanSourcesByContent: {},
      completedScans: {},
      completedAtByScanKey: {},
      addSources: (key, sources) =>
        set(state => {
          const currentFormats = state.formatsByContent[key] || [];
          const formats = [
            ...new Set([
              ...currentFormats,
              ...sources.map(source => source.format),
            ]),
          ];
          const current = state.sourcesByContent[key] || [];
          const merged = [...current];
          const seen = new Set(current.map(sourceIdentity));
          for (const source of sources) {
            const identity = sourceIdentity(source);
            if (seen.has(identity)) continue;
            seen.add(identity);
            merged.push(source);
          }
          if (
            merged.length === current.length &&
            formats.length === currentFormats.length
          ) {
            return state;
          }
          return {
            formatsByContent: {
              ...state.formatsByContent,
              [key]: formats,
            },
            sourcesByContent: {
              ...state.sourcesByContent,
              [key]: merged,
            },
          };
        }),
      beginSourcesScan: key =>
        set(state => {
          const scanSourcesByContent = {...state.scanSourcesByContent};
          delete scanSourcesByContent[key];
          const existingKeys = Object.keys(scanSourcesByContent);
          while (existingKeys.length >= MAX_PENDING_SCAN_SESSIONS) {
            const oldestKey = existingKeys.shift();
            if (oldestKey) delete scanSourcesByContent[oldestKey];
          }
          scanSourcesByContent[key] = [];
          return {scanSourcesByContent};
        }),
      addScanSources: (key, sources) =>
        set(state => {
          const scanCurrent = state.scanSourcesByContent[key] || [];
          const scanMerged = [...scanCurrent];
          const scanSeen = new Set(scanCurrent.map(sourceIdentity));
          for (const source of sources) {
            const identity = sourceIdentity(source);
            if (scanSeen.has(identity)) continue;
            scanSeen.add(identity);
            scanMerged.push(source);
          }

          const currentFormats = state.formatsByContent[key] || [];
          const formats = [
            ...new Set([
              ...currentFormats,
              ...sources.map(source => source.format),
            ]),
          ];
          const current = state.sourcesByContent[key] || [];
          const merged = [...current];
          const seen = new Set(current.map(sourceIdentity));
          for (const source of sources) {
            const identity = sourceIdentity(source);
            if (seen.has(identity)) continue;
            seen.add(identity);
            merged.push(source);
          }
          return {
            scanSourcesByContent: {
              ...state.scanSourcesByContent,
              [key]: scanMerged,
            },
            formatsByContent: {...state.formatsByContent, [key]: formats},
            sourcesByContent: {...state.sourcesByContent, [key]: merged},
          };
        }),
      finishSourcesScan: key =>
        set(state => {
          const sources = state.scanSourcesByContent[key] || [];
          const byIdentity = new Map<string, CachedAudioFormatSource>();
          for (const source of sources) byIdentity.set(sourceIdentity(source), source);
          const uniqueSources = [...byIdentity.values()];
          const formats = [...new Set(uniqueSources.map(source => source.format))];
          const sourcesByContent = {...state.sourcesByContent};
          const formatsByContent = {...state.formatsByContent};
          const scanSourcesByContent = {...state.scanSourcesByContent};
          if (uniqueSources.length > 0) {
            sourcesByContent[key] = uniqueSources;
            formatsByContent[key] = formats;
          } else {
            delete sourcesByContent[key];
            delete formatsByContent[key];
          }
          delete scanSourcesByContent[key];
          return {sourcesByContent, formatsByContent, scanSourcesByContent};
        }),
      replaceSources: (key, sources) =>
        set(state => {
          const sourcesByIdentity = new Map<string, CachedAudioFormatSource>();
          for (const source of sources) {
            sourcesByIdentity.set(sourceIdentity(source), source);
          }
          const uniqueSources = [...sourcesByIdentity.values()];
          const formats = [...new Set(uniqueSources.map(source => source.format))];
          const sourcesByContent = {...state.sourcesByContent};
          const formatsByContent = {...state.formatsByContent};
          const scanSourcesByContent = {...state.scanSourcesByContent};
          delete scanSourcesByContent[key];
          if (uniqueSources.length > 0) {
            sourcesByContent[key] = uniqueSources;
            formatsByContent[key] = formats;
          } else {
            delete sourcesByContent[key];
            delete formatsByContent[key];
          }
          return {sourcesByContent, formatsByContent, scanSourcesByContent};
        }),
      invalidateScan: scanKey =>
        set(state => {
          if (
            !state.completedScans[scanKey] &&
            state.completedAtByScanKey[scanKey] == null
          ) {
            return state;
          }
          const completedScans = {...state.completedScans};
          const completedAtByScanKey = {...state.completedAtByScanKey};
          delete completedScans[scanKey];
          delete completedAtByScanKey[scanKey];
          return {completedScans, completedAtByScanKey};
        }),
      markScanComplete: scanKey =>
        set(state => ({
          completedScans: {...state.completedScans, [scanKey]: true},
          completedAtByScanKey: {
            ...state.completedAtByScanKey,
            [scanKey]: Date.now(),
          },
        })),
    }),
    {
      // v3 stores the quality and server actions, not just aggregate badges.
      name: 'audio-format-cache-v3',
      storage: createJSONStorage(() => createZustandStorage()),
    },
  ),
);

export default useAudioFormatCacheStore;
