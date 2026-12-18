import {
  mergeSyncManifests,
  type VegaSyncManifest,
} from '../manifest';
import {
  clampTimelineSeek,
  playbackTimeline,
} from '../../player/liveTimeline';

const manifest = (
  overrides: Partial<VegaSyncManifest> = {},
): VegaSyncManifest =>
  ({
    schemaVersion: 1,
    deviceId: 'device',
    revision: 1,
    generatedAt: 0,
    downloads: {},
    tombstones: {},
    ...overrides,
  }) as VegaSyncManifest;

const source = (
  format: string,
): NonNullable<VegaSyncManifest['audioCache']>[string]['sources'][number] =>
  ({
    format,
    label: `Server ${format}`,
    qualityLabel: `${format} 1080p`,
    seasonIndex: 0,
  }) as NonNullable<
    VegaSyncManifest['audioCache']
  >[string]['sources'][number];

describe('mergeSyncManifests audio cache', () => {
  it('unions sources/formats a device is missing', () => {
    const merged = mergeSyncManifests([
      manifest({
        audioCache: {
          K: {key: 'K', formats: ['Hindi'], sources: [source('Hindi')], updatedAt: 100},
        },
        audioScanCompletedAt: {K: 100},
      }),
      manifest({
        audioCache: {
          K: {key: 'K', formats: ['English'], sources: [source('English')], updatedAt: 200},
        },
        audioScanCompletedAt: {K: 200, K2: 50},
      }),
    ]);

    expect(merged.audioCache.K.sources).toHaveLength(2);
    expect(merged.audioCache.K.formats).toEqual(
      expect.arrayContaining(['Hindi', 'English']),
    );
    expect(merged.audioCache.K.updatedAt).toBe(200);
    expect(merged.audioScanCompletedAt).toEqual({K: 200, K2: 50});
  });

  it('applies audio tombstones only when newer than the entry', () => {
    const newer = mergeSyncManifests([
      manifest({
        audioCache: {
          K: {key: 'K', formats: ['Hindi'], sources: [source('Hindi')], updatedAt: 100},
        },
        tombstones: {
          'audioCache:K': {kind: 'audioCache', id: 'K', deletedAt: 150},
        },
      }),
    ]);
    expect(mergedAudio(newer)).toBeUndefined();

    const older = mergeSyncManifests([
      manifest({
        audioCache: {
          K: {key: 'K', formats: ['Hindi'], sources: [source('Hindi')], updatedAt: 100},
        },
        tombstones: {
          'audioCache:K': {kind: 'audioCache', id: 'K', deletedAt: 50},
        },
      }),
    ]);
    expect(mergedAudio(older)).toBeDefined();
  });

  it('skips invalid audio cache entries', () => {
    const merged = mergeSyncManifests([
      manifest({
        audioCache: {
          BAD: {key: 'BAD', formats: 'nope', sources: []} as never,
        },
      }),
    ]);
    expect(merged.audioCache.BAD).toBeUndefined();
  });
});

const mergedAudio = (merged: ReturnType<typeof mergeSyncManifests>) =>
  merged.audioCache.K;

describe('mergeSyncManifests settings/providers', () => {
  it('picks the newest settings blob', () => {
    const merged = mergeSyncManifests([
      manifest({settings: {values: {theme: 'dark'}, updatedAt: 300}}),
      manifest({settings: {values: {theme: 'light'}, updatedAt: 200}}),
    ]);
    expect(merged.settings).toEqual({
      values: {theme: 'dark'},
      updatedAt: 300,
    });
  });

  it('lets the later (local) blob win ties', () => {
    const merged = mergeSyncManifests([
      manifest({settings: {values: {theme: 'dark'}, updatedAt: 0}}),
      manifest({settings: {values: {theme: 'light'}, updatedAt: 0}}),
    ]);
    expect(merged.settings.values.theme).toBe('light');
  });

  it('picks the newest providers blob', () => {
    const provider = (value: string) =>
      ({
        value,
        display_name: value,
        type: 'tv',
        version: '1',
        source: {author: 'a', url: 'https://example.com'},
      }) as never;
    const merged = mergeSyncManifests([
      manifest({
        providers: {
          installed: [provider('old')],
          sources: [],
          modules: [],
          updatedAt: 100,
        },
      }),
      manifest({
        providers: {
          installed: [provider('new')],
          sources: [],
          modules: [],
          updatedAt: 200,
        },
      }),
    ]);
    expect(merged.providers.installed[0]?.value).toBe('new');
  });
});

describe('clampTimelineSeek', () => {
  const vod100 = playbackTimeline({}, 100);

  it('keeps seeks off the exact end', () => {
    expect(clampTimelineSeek(9999, vod100)).toBe(98);
    expect(clampTimelineSeek(100, vod100)).toBe(98);
    expect(clampTimelineSeek(50, vod100)).toBe(50);
  });

  it('allows the exact end only for very short media', () => {
    const vod3 = playbackTimeline({}, 3);
    expect(clampTimelineSeek(9999, vod3)).toBe(3);
  });

  it('clamps negative seeks to zero and rejects unseekable timelines', () => {
    expect(clampTimelineSeek(-10, vod100)).toBe(0);
    expect(clampTimelineSeek(10, playbackTimeline({}))).toBeUndefined();
  });
});
