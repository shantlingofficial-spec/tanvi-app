import {getAudioFormatBadgesFromTracks, prioritize1080pCandidates} from '../audioFormats';
import type {ProviderExtension} from '../storage/extensionStorage';
import {remoteDeliveryService} from '../remote/remoteDeliveryService';
import {providerManager} from './ProviderManager';
import type {EpisodeLink, Info, Link, Post, Stream} from '../providers/types';
import useAudioFormatCacheStore, {
  audioFormatCacheKey,
} from '../zustand/audioFormatCacheStore';

export interface AudioScanResumePoint {
  candidateIndex: number;
  streamIndex: number;
}

export interface AudioScanCheckpoint {
  point: AudioScanResumePoint;
  serversInspected: number;
  formatsFound: number;
}

export interface ScanContentAudioOptions {
  provider: ProviderExtension;
  post: Post;
  signal: AbortSignal;
  resumePoint?: AudioScanResumePoint;
  shouldYield?: () => boolean;
  yieldAfterServers?: number;
  onCheckpoint?: (checkpoint: AudioScanCheckpoint) => void;
}

export interface ScanContentAudioResult {
  status: 'complete' | 'partial' | 'yielded';
  checkpoint: AudioScanCheckpoint;
  failedChecks: number;
}

interface Candidate {
  link: EpisodeLink;
  qualityLabel: string;
  seasonIndex: number;
  seasonTitle?: string;
}

interface CandidateResolution {
  candidates: Candidate[];
  failedChecks: number;
}

const isSeriesContent = (type?: string): boolean =>
  !/\b(movie|film)\b/i.test(type || 'series');

const makeQualityLabel = (
  seasonTitle: string,
  seasonIndex: number,
  isSeries: boolean,
): string =>
  isSeries && !/\bseason\s*\d+\b/i.test(seasonTitle)
    ? [`Season ${seasonIndex + 1}`, seasonTitle].filter(Boolean).join(' · ')
    : seasonTitle;

const resolveCandidates = async (
  providerValue: string,
  info: Info,
  isSeries: boolean,
  signal: AbortSignal,
): Promise<CandidateResolution> => {
  const candidates: Candidate[] = [];
  let failedChecks = 0;
  const links: Link[] = Array.isArray(info.linkList) ? info.linkList : [];

  for (const [seasonIndex, season] of links.entries()) {
    if (signal.aborted) break;
    const seasonTitle = String(season.title || '').trim();
    const qualityLabel = makeQualityLabel(seasonTitle, seasonIndex, isSeries);

    if (season.directLinks?.length && (!isSeries || !season.episodesLink)) {
      candidates.push(
        ...season.directLinks.map(directLink => ({
          link: {
            title: directLink.title || seasonTitle,
            link: directLink.link,
          },
          qualityLabel: /\b(?:2160p|1440p|1080p|720p|576p|480p|360p|4k)\b/i.test(
            directLink.title || '',
          )
            ? directLink.title
            : qualityLabel,
          seasonIndex,
          seasonTitle,
        })),
      );
      continue;
    }

    if (!season.episodesLink) continue;
    try {
      const episodes = await providerManager.getEpisodes({
        url: season.episodesLink,
        providerValue,
        signal,
        silent: true,
      });
      candidates.push(
        ...episodes.map(link => ({
          link,
          qualityLabel,
          seasonIndex,
          seasonTitle,
        })),
      );
    } catch {
      if (signal.aborted) throw new Error('Audio scan cancelled');
      failedChecks += 1;
    }
  }

  if (signal.aborted) throw new Error('Audio scan cancelled');
  return {
    candidates: prioritize1080pCandidates(
      candidates,
      candidate => `${candidate.qualityLabel} ${candidate.link.title}`,
    ),
    failedChecks,
  };
};

/** Inspect one title serially so background work can yield at every server. */
export const scanContentAudio = async ({
  provider,
  post,
  signal,
  resumePoint,
  shouldYield,
  yieldAfterServers,
  onCheckpoint,
}: ScanContentAudioOptions): Promise<ScanContentAudioResult> => {
  const cacheKey = audioFormatCacheKey(provider.value, post.link);
  const initial: AudioScanCheckpoint = {
    point: {
      candidateIndex: Math.max(0, resumePoint?.candidateIndex || 0),
      streamIndex: Math.max(0, resumePoint?.streamIndex || 0),
    },
    serversInspected: 0,
    formatsFound: 0,
  };
  let checkpoint = initial;
  let failedChecks = 0;
  let hadFailures = false;
  let firstFailurePoint: AudioScanResumePoint | undefined;
  if (!resumePoint) {
    useAudioFormatCacheStore.getState().beginSourcesScan(cacheKey);
  }

  const saveCheckpoint = (point: AudioScanResumePoint) => {
    checkpoint = {...checkpoint, point};
    onCheckpoint?.(checkpoint);
  };
  const yieldIfNeeded = (): boolean => {
    if (signal.aborted) throw new Error('Audio scan cancelled');
    return Boolean(shouldYield?.());
  };

  if (yieldIfNeeded()) {
    return {status: 'yielded', checkpoint, failedChecks};
  }

  const info = await providerManager.getMetaData({
    link: post.link,
    provider: provider.value,
    signal,
  });
  const isSeries = isSeriesContent(info.type || post.type);
  let resolution: CandidateResolution;
  try {
    resolution = await resolveCandidates(
      provider.value,
      info,
      isSeries,
      signal,
    );
  } catch {
    if (signal.aborted) throw new Error('Audio scan cancelled');
    return {
      status: 'partial',
      checkpoint,
      failedChecks: failedChecks + 1,
    };
  }

  if (yieldIfNeeded()) {
    return {status: 'yielded', checkpoint, failedChecks};
  }

  const candidates = resolution.candidates;
  if (resolution.failedChecks > 0) {
    hadFailures = true;
    failedChecks += resolution.failedChecks;
    firstFailurePoint = {candidateIndex: 0, streamIndex: 0};
  }

  for (
    let candidateIndex = checkpoint.point.candidateIndex;
    candidateIndex < candidates.length;
    candidateIndex += 1
  ) {
    if (yieldIfNeeded()) {
      saveCheckpoint({candidateIndex, streamIndex: 0});
      return {status: 'yielded', checkpoint, failedChecks};
    }

    const candidate = candidates[candidateIndex];
    let streams: Stream[];
    try {
      streams = await providerManager.getStream({
        link: candidate.link.link,
        type: info.type || post.type || 'series',
        signal,
        providerValue: provider.value,
      });
    } catch {
      if (signal.aborted) throw new Error('Audio scan cancelled');
      hadFailures = true;
      failedChecks += 1;
      firstFailurePoint ??= {candidateIndex, streamIndex: 0};
      saveCheckpoint({candidateIndex: candidateIndex + 1, streamIndex: 0});
      continue;
    }

    const startStreamIndex =
      candidateIndex === checkpoint.point.candidateIndex
        ? checkpoint.point.streamIndex
        : 0;
    for (let streamIndex = startStreamIndex; streamIndex < streams.length; streamIndex += 1) {
      if (yieldIfNeeded()) {
        saveCheckpoint({candidateIndex, streamIndex});
        return {status: 'yielded', checkpoint, failedChecks};
      }

      const stream = streams[streamIndex];
      if (
        !stream?.link ||
        stream.type?.toLowerCase() === 'torrent' ||
        stream.link.toLowerCase().startsWith('magnet:')
      ) {
        saveCheckpoint({candidateIndex, streamIndex: streamIndex + 1});
        continue;
      }

      try {
        const inspected = await remoteDeliveryService.inspectTracks(
          stream.link,
          false,
          stream.headers,
          stream.type,
        );
        if (signal.aborted) throw new Error('Audio scan cancelled');
        const formats = getAudioFormatBadgesFromTracks(
          inspected.audioTracks || [],
        );
        if (formats.length > 0) {
          const sources = formats.map(format => ({
            format,
            label: stream.server?.trim() || `Server ${streamIndex + 1}`,
            qualityLabel: candidate.qualityLabel || candidate.link.title,
            seasonIndex: candidate.seasonIndex,
            seasonTitle: candidate.seasonTitle,
            ...(!isSeries ? {episodeLink: candidate.link.link} : {}),
            server: stream.server,
            streamQuality: String(stream.quality || '').trim(),
            streamType: stream.type,
            streamIndex,
          }));
          useAudioFormatCacheStore.getState().addScanSources(cacheKey, sources);
          checkpoint = {
            ...checkpoint,
            formatsFound: checkpoint.formatsFound + formats.length,
          };
        }
      } catch {
        if (signal.aborted) throw new Error('Audio scan cancelled');
        hadFailures = true;
        failedChecks += 1;
        firstFailurePoint ??= {candidateIndex, streamIndex};
      }

      checkpoint = {
        ...checkpoint,
        serversInspected: checkpoint.serversInspected + 1,
      };
      saveCheckpoint({candidateIndex, streamIndex: streamIndex + 1});
      if (yieldIfNeeded()) {
        return {status: 'yielded', checkpoint, failedChecks};
      }
      if (
        yieldAfterServers != null &&
        checkpoint.serversInspected >= yieldAfterServers
      ) {
        return {status: 'yielded', checkpoint, failedChecks};
      }
    }
    saveCheckpoint({candidateIndex: candidateIndex + 1, streamIndex: 0});
  }

  if (!hadFailures) {
    const cache = useAudioFormatCacheStore.getState();
    cache.finishSourcesScan(cacheKey);
    cache.markScanComplete(cacheKey);
  } else if (firstFailurePoint) {
    saveCheckpoint(firstFailurePoint);
  }

  return {
    status: hadFailures ? 'partial' : 'complete',
    checkpoint,
    failedChecks,
  };
};
