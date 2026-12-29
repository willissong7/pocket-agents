import type {
  ClientDisplayMode,
  ClientFormFactor,
  PairClientInfo,
} from '@pocket-agent/shared';

interface NavigatorWithExtras extends Navigator {
  standalone?: boolean;
  userAgentData?: {
    mobile?: boolean;
    platform?: string;
  };
}

function detectOs(ua: string, platform?: string): string {
  const iosMatch = ua.match(/(?:iPhone|iPad|iPod)[^;]*OS (\d+[_.\d]*)/i);
  if (iosMatch?.[1]) {
    const ver = iosMatch[1].replace(/_/g, '.').split('.').slice(0, 2).join('.');
    const family = /iPad/i.test(ua) ? 'iPadOS' : 'iOS';
    return `${family} ${ver}`;
  }
  const androidMatch = ua.match(/Android\s+(\d+(?:\.\d+)?)/i);
  if (androidMatch?.[1]) {
    return `Android ${androidMatch[1]}`;
  }
  const macMatch = ua.match(/Mac OS X\s+(\d+[_.\d]*)/i);
  if (macMatch?.[1]) {
    const ver = macMatch[1].replace(/_/g, '.').split('.').slice(0, 2).join('.');
    return `macOS ${ver}`;
  }
  if (/Windows NT 10\.0/i.test(ua)) return 'Windows 10/11';
  if (/Windows NT/i.test(ua)) return 'Windows';
  if (/HarmonyOS/i.test(ua)) return 'HarmonyOS';
  if (/Linux/i.test(ua)) return 'Linux';
  if (platform && platform.trim()) return platform.trim().slice(0, 32);
  return 'Unknown OS';
}

function detectBrowser(ua: string): string {
  const rules: Array<[RegExp, string]> = [
    [/EdgA?\/(\d+(?:\.\d+)?)/, 'Edge'],
    [/EdgiOS\/(\d+(?:\.\d+)?)/, 'Edge'],
    [/CriOS\/(\d+(?:\.\d+)?)/, 'Chrome'],
    [/FxiOS\/(\d+(?:\.\d+)?)/, 'Firefox'],
    [/OPR\/(\d+(?:\.\d+)?)/, 'Opera'],
    [/MicroMessenger\/(\d+(?:\.\d+)?)/, 'WeChat'],
    [/Chrome\/(\d+(?:\.\d+)?)/, 'Chrome'],
    [/Firefox\/(\d+(?:\.\d+)?)/, 'Firefox'],
    [/Version\/(\d+(?:\.\d+)?).*Safari/, 'Safari'],
  ];
  for (const [pattern, name] of rules) {
    const match = ua.match(pattern);
    if (match?.[1]) {
      return `${name} ${match[1]}`;
    }
  }
  if (/Safari/i.test(ua)) return 'Safari';
  return 'Web Browser';
}

function detectFormFactor(ua: string, nav?: NavigatorWithExtras): ClientFormFactor {
  if (/iPad|Tablet|PlayBook|Silk/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) {
    return 'tablet';
  }
  if (nav?.userAgentData?.mobile === true || /iPhone|iPod|Mobile|Android/i.test(ua)) {
    return 'mobile';
  }
  return 'desktop';
}

function detectDisplayMode(nav?: NavigatorWithExtras): ClientDisplayMode {
  if (nav?.standalone === true) return 'pwa';
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      if (window.matchMedia('(display-mode: standalone)').matches) {
        return 'pwa';
      }
    } catch {
      // ignore unsupported media query
    }
  }
  return 'browser';
}

function detectScreenSummary(): string | undefined {
  if (typeof window === 'undefined' || !window.screen) return undefined;
  const w = Math.round(window.screen.width || window.innerWidth || 0);
  const h = Math.round(window.screen.height || window.innerHeight || 0);
  if (w <= 0 || h <= 0) return undefined;
  const dpr = typeof window.devicePixelRatio === 'number' && window.devicePixelRatio > 0
    ? Number(window.devicePixelRatio.toFixed(1))
    : 1;
  return dpr > 1 ? `${w}×${h} (@${dpr}x)` : `${w}×${h}`;
}

export function collectClientInfo(uaOverride?: string): PairClientInfo {
  const nav: NavigatorWithExtras | undefined =
    typeof navigator !== 'undefined' ? (navigator as NavigatorWithExtras) : undefined;
  const ua = uaOverride ?? nav?.userAgent ?? '';
  const os = detectOs(ua, nav?.userAgentData?.platform);
  const browser = detectBrowser(ua);
  const formFactor = detectFormFactor(ua, nav);
  const displayMode = detectDisplayMode(nav);
  const screen = detectScreenSummary();
  const language = nav?.language?.trim() || undefined;
  let timezone: string | undefined;
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    timezone = undefined;
  }
  const origin =
    typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null'
      ? window.location.origin
      : undefined;

  return {
    os,
    browser,
    formFactor,
    displayMode,
    ...(screen ? { screen } : {}),
    ...(language ? { language } : {}),
    ...(timezone ? { timezone } : {}),
    ...(origin ? { origin } : {}),
  };
}

export function detectDefaultDeviceName(uaOverride?: string): string {
  const ua = uaOverride ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const info = collectClientInfo(ua);
  const browserShort = (info.browser ?? 'Web').split(' ')[0] ?? 'Web';

  if (/iPhone/i.test(ua)) return `iPhone (${browserShort})`;
  if (/iPad/i.test(ua)) return `iPad (${browserShort})`;
  if (/Android/i.test(ua)) {
    return info.formFactor === 'tablet' ? `Android Tablet (${browserShort})` : `Android (${browserShort})`;
  }
  if (/Macintosh|Mac OS X/i.test(ua)) return `Mac (${browserShort})`;
  if (/Windows/i.test(ua)) return `Windows (${browserShort})`;
  if (/Linux/i.test(ua)) return `Linux (${browserShort})`;
  return 'Pocket-Web';
}
