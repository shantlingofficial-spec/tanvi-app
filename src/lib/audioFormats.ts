const DOLBY_51_PATTERN =
  /(?:\bdolby\b[^,;\n]{0,32}\b5(?:[ .]?1)\b|\b5(?:[ .]?1)\b[^,;\n]{0,48}\b(?:dolby|dd\+?|ddp|e-?ac-?3|ac-?3)\b|\bdd\+?\s*5(?:[ .]?1)\b|\bddp\s*5(?:[ .]?1)\b|\be-?ac-?3\s*5(?:[ .]?1)\b|\bac-?3\s*5(?:[ .]?1)\b)/i;
const DOLBY_71_PATTERN =
  /(?:\bdolby\b[^,;\n]{0,32}\b7(?:[ .]?1)\b|\b7(?:[ .]?1)\b[^,;\n]{0,48}\b(?:dolby|dd\+?|ddp|e-?ac-?3|ac-?3)\b|\bdd\+?\s*7(?:[ .]?1)\b|\bddp\s*7(?:[ .]?1)\b|\be-?ac-?3\s*7(?:[ .]?1)\b|\bac-?3\s*7(?:[ .]?1)\b)/i;
const DDP_PATTERN = /\b(?:ddp|dd\+|e-?ac-?3|dolby\s+digital\s+plus)\b/i;
const AC3_PATTERN = /\b(?:ac-?3|dolby\s+digital)\b/i;
const SURROUND_51_PATTERN = /\b5(?:[ .]?1)\b[^,;\n]{0,28}\bsurround\b|\bsurround\b[^,;\n]{0,28}\b5(?:[ .]?1)\b/i;
const SURROUND_71_PATTERN = /\b7(?:[ .]?1)\b[^,;\n]{0,28}\bsurround\b|\bsurround\b[^,;\n]{0,28}\b7(?:[ .]?1)\b/i;
const ATMOS_PATTERN = /\b(?:dolby\s+)?atmos\b|\be-?ac-?3[-_\s]?joc\b/i;
const DTS_X_PATTERN = /\bdts\s*[-:]\s*x\b/i;
const DTS_HD_PATTERN = /\bdts[-\s]?hd(?:[-\s]?ma)?\b/i;
const DTS_PATTERN = /\bdts\b/i;

const DDP_51_LABEL = 'Dolby Digital Plus 5.1 (DDP 5.1)';
const DDP_71_LABEL = 'Dolby Digital Plus 7.1 (DDP 7.1)';
const AC3_51_LABEL = 'Dolby Digital 5.1 (AC-3 5.1)';
const AC3_71_LABEL = 'Dolby Digital 7.1 (AC-3 7.1)';

/** Returns audio formats explicitly named in provider or stream metadata. */
export const getAudioFormatBadges = (
  values: Array<string | undefined>,
): string[] => {
  const metadata = values.filter(Boolean).join('\n');
  const badges: string[] = [];
  const hasDdp = DDP_PATTERN.test(metadata);
  const hasAc3 = !hasDdp && AC3_PATTERN.test(metadata);

  if (ATMOS_PATTERN.test(metadata)) {
    badges.push('Dolby Atmos');
  }
  if (hasDdp) {
    if (DOLBY_71_PATTERN.test(metadata)) badges.push(DDP_71_LABEL);
    else if (DOLBY_51_PATTERN.test(metadata)) badges.push(DDP_51_LABEL);
    else badges.push('Dolby Digital Plus (DDP)');
  } else if (hasAc3) {
    if (DOLBY_71_PATTERN.test(metadata)) badges.push(AC3_71_LABEL);
    else if (DOLBY_51_PATTERN.test(metadata)) badges.push(AC3_51_LABEL);
    else badges.push('Dolby Digital (AC-3)');
  } else if (DOLBY_71_PATTERN.test(metadata)) {
    badges.push('Dolby 7.1');
  } else if (SURROUND_71_PATTERN.test(metadata)) {
    badges.push('7.1 Surround');
  }

  if (!hasDdp && !hasAc3 && !DOLBY_71_PATTERN.test(metadata)) {
    if (DOLBY_51_PATTERN.test(metadata)) badges.push('Dolby 5.1');
    else if (SURROUND_51_PATTERN.test(metadata)) badges.push('5.1 Surround');
  }

  if (DTS_X_PATTERN.test(metadata)) {
    badges.push('DTS:X');
  } else if (DTS_HD_PATTERN.test(metadata)) {
    badges.push('DTS-HD');
  } else if (DTS_PATTERN.test(metadata)) {
    badges.push('DTS');
  }

  return [...new Set(badges)];
};

export const isAudioFormatTag = (value: string): boolean =>
  getAudioFormatBadges([value]).length > 0;

/** Summary badges are reserved for multichannel or Atmos tracks. */
export const isSurroundAudioFormat = (value: string): boolean => {
  if (/\b(?:stereo|2[ .]?0)\b/i.test(value)) return false;
  return (
    /\batmos\b|\b5(?:[ .]?1)\b|\b7(?:[ .]?1)\b|\bdts(?:\s*[-:]?\s*(?:x|hd(?:[- ]?ma)?))?\b/i.test(
      value,
    )
  );
};

export interface AudioTrackFormatMetadata {
  title?: string;
  codec?: string;
  type?: string;
  channels?: number | string;
}

const getTrackChannelLayout = (
  metadata: string,
  channels?: number | string,
): '5.1' | '7.1' | '2.0' | undefined => {
  const count = Number(channels);
  if (count >= 7.5) return '7.1';
  if (count >= 5.5) return '5.1';
  if (count >= 1.5 && count <= 2.5) return '2.0';
  if (/\b7(?:[ .]?1)\b/.test(metadata)) return '7.1';
  if (/\b5(?:[ .]?1)\b/.test(metadata)) return '5.1';
  if (/\b(?:stereo|2[ .]?0)\b/i.test(metadata)) return '2.0';
  return undefined;
};

const getAudioCodecLabel = (metadata: string): string | undefined => {
  if (/\baac\b/i.test(metadata)) return 'AAC';
  if (/\bflac\b/i.test(metadata)) return 'FLAC';
  if (/\bopus\b/i.test(metadata)) return 'Opus';
  if (/\bvorbis\b/i.test(metadata)) return 'Vorbis';
  if (/\bpcm\b/i.test(metadata)) return 'PCM';
  if (/\b(?:mp3|mpeg)\b/i.test(metadata)) return 'MP3';
  return undefined;
};

/** Extracts detailed formats and channel layouts exposed by inspected tracks. */
export const getAudioFormatBadgesFromTracks = (
  tracks: AudioTrackFormatMetadata[],
): string[] => {
  const badges = tracks.flatMap(track => {
    const metadata = [track.title, track.codec, track.type]
      .filter(Boolean)
      .join(' ');
    const layout = getTrackChannelLayout(metadata, track.channels);
    const hasDdp = DDP_PATTERN.test(metadata);
    const hasAc3 = !hasDdp && AC3_PATTERN.test(metadata);
    const labels: string[] = [];

    if (ATMOS_PATTERN.test(metadata)) labels.push('Dolby Atmos');
    if (hasDdp) {
      labels.push(
        layout === '7.1' ? DDP_71_LABEL :
          layout === '5.1' ? DDP_51_LABEL : 'Dolby Digital Plus (DDP)',
      );
    } else if (hasAc3) {
      labels.push(
        layout === '7.1' ? AC3_71_LABEL :
          layout === '5.1' ? AC3_51_LABEL : 'Dolby Digital (AC-3)',
      );
    } else if (DTS_X_PATTERN.test(metadata)) {
      labels.push(
        layout === '2.0'
          ? 'DTS:X Stereo'
          : layout
            ? `DTS:X ${layout}`
            : 'DTS:X',
      );
    } else if (DTS_HD_PATTERN.test(metadata)) {
      labels.push(
        layout === '2.0'
          ? 'DTS-HD Stereo'
          : layout
            ? `DTS-HD ${layout}`
            : 'DTS-HD',
      );
    } else if (DTS_PATTERN.test(metadata)) {
      labels.push(
        layout === '2.0'
          ? 'DTS Stereo'
          : layout
            ? `DTS ${layout}`
            : 'DTS',
      );
    } else if (DOLBY_71_PATTERN.test(metadata)) {
      labels.push('Dolby 7.1');
    } else if (DOLBY_51_PATTERN.test(metadata)) {
      labels.push('Dolby 5.1');
    } else if (layout === '7.1') {
      labels.push('7.1 Surround');
    } else if (layout === '5.1') {
      labels.push('5.1 Surround');
    } else if (layout === '2.0') {
      const codec = getAudioCodecLabel(metadata);
      if (codec) labels.push(`${codec} Stereo`);
    } else {
      labels.push(...getAudioFormatBadges([metadata]));
    }

    return labels;
  });

  return [...new Set(badges)];
};

/**
 * Stable 1080p-first ordering for audio-scan candidates: entries whose
 * quality label/title explicitly says 1080p are scanned first so the most
 * commonly played quality's badges are discovered and cached earliest
 * (matters when a scan yields or is paused). Every other candidate keeps
 * its provider order, and the final scanned set is unchanged — only the
 * discovery order changes.
 */
export const prioritize1080pCandidates = <T>(
  candidates: T[],
  getLabel: (candidate: T) => string,
): T[] =>
  candidates
    .map((candidate, index) => ({
      candidate,
      index,
      priority: /\b1080p\b/i.test(getLabel(candidate)) ? 0 : 1,
    }))
    .sort((a, b) => a.priority - b.priority || a.index - b.index)
    .map(({candidate}) => candidate);
