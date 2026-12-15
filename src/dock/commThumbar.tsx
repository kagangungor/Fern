import { Video, Mic, Headphones, PhoneOff } from 'lucide-react';
import type {
  AppInfo,
  CommActionKind,
  CommThumbarProfile,
  PrivacyStatusPayload,
} from './types';

export const COMM_THUMBAR_PROFILES: CommThumbarProfile[] = [
  {
    matchTokens: ['discord', 'vesktop'],
    actions: [
      { index: 0, kind: 'camera', labelKey: 'dockpreview.camera' },
      { index: 1, kind: 'mic', labelKey: 'dockpreview.mic' },
      { index: 2, kind: 'deafen', labelKey: 'dockpreview.deafen' },
      { index: 3, kind: 'disconnect', labelKey: 'dockpreview.disconnect', danger: true },
    ],
  },
];

export function commProfileForApp(app: AppInfo): CommThumbarProfile | null {
  const haystack = `${app.executable ?? ''} ${app.path ?? ''} ${app.name ?? ''}`.toLowerCase();
  return (
    COMM_THUMBAR_PROFILES.find((profile) =>
      profile.matchTokens.some((token) => haystack.includes(token))
    ) ?? null
  );
}

export function isCommProfileActive(
  profile: CommThumbarProfile | null,
  privacy: PrivacyStatusPayload | null
): boolean {
  if (!profile || !privacy) return false;
  if (!privacy.mic_active && !privacy.cam_active) return false;
  return privacy.active_apps.some((name) => {
    const lower = name.toLowerCase();
    return profile.matchTokens.some((tok) => lower.includes(tok));
  });
}

export function CommActionIcon({ kind }: { kind: CommActionKind }) {
  switch (kind) {
    case 'camera':
      return <Video size={14} />;
    case 'mic':
      return <Mic size={14} />;
    case 'deafen':
      return <Headphones size={14} />;
    case 'disconnect':
      return <PhoneOff size={14} />;
  }
}
