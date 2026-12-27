export type ExternalVideoProvider = 'youtube' | 'google_drive' | 'vimeo';

export type VideoLinkValidationResult =
  | {
      ok: true;
      url: string;
      provider: ExternalVideoProvider;
      providerLabel: string;
    }
  | {
      ok: false;
      error: string;
    };

export const EXTERNAL_VIDEO_PERMISSION_HINT =
  'Please set sharing permissions on your video platform so your teacher or studio administrator can view it (YouTube: Unlisted or Public · Vimeo: Anyone with the link · Google Drive: "Anyone with the link can view", no password required).';

export function getVideoProviderLabel(provider?: string): string {
  if (provider === 'youtube') return 'YouTube';
  if (provider === 'google_drive') return 'Google Drive';
  if (provider === 'vimeo') return 'Vimeo';
  return 'External Video';
}

export function detectVideoProviderFromUrl(rawUrl: string): ExternalVideoProvider | undefined {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return undefined;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'youtube.com' ||
      host === 'www.youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'youtu.be' ||
      host === 'www.youtube-nocookie.com'
    ) {
      return 'youtube';
    }
    if (host === 'drive.google.com' || host === 'docs.google.com') {
      return 'google_drive';
    }
    if (host === 'vimeo.com' || host === 'www.vimeo.com' || host === 'player.vimeo.com') {
      return 'vimeo';
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function isSafeExternalHttpsUrl(rawUrl?: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function parseAndValidateVideoUrl(rawUrl: unknown): VideoLinkValidationResult {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return {
      ok: false,
      error: 'Please paste a shareable YouTube (including Unlisted), Vimeo, or Google Drive link.',
    };
  }
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      error:
        'Please enter a complete valid link starting with https:// (for example: https://youtu.be/..., https://vimeo.com/..., or https://drive.google.com/file/d/...).',
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      error: 'For security, video links must start with https:// (YouTube, Vimeo, or Google Drive).',
    };
  }

  const provider = detectVideoProviderFromUrl(parsed.toString());
  if (!provider) {
    return {
      ok: false,
      error:
        'Only YouTube (including Unlisted), Vimeo, and Google Drive links are supported. Direct video uploads are disabled — please upload your video to one of those platforms and paste the shareable link.',
    };
  }

  return {
    ok: true,
    url: parsed.toString(),
    provider,
    providerLabel: getVideoProviderLabel(provider),
  };
}
