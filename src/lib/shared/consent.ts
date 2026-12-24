export const consentKey = 'enterxera_cookie_consent_v1';

export interface Consent {
  essential: true;
  analytics: boolean;
  marketing: boolean;
  consentGiven: true;
  timestamp: number;
}

export function parseConsent(raw: string | null): Consent | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    if (data?.essential !== true || data.consentGiven !== true ||
        typeof data.analytics !== 'boolean' || typeof data.marketing !== 'boolean' ||
        !Number.isSafeInteger(data.timestamp) || data.timestamp <= 0) return null;
    return {essential:true, consentGiven:true, analytics:data.analytics,
      marketing:data.marketing, timestamp:data.timestamp};
  } catch {
    return null;
  }
}

export function readConsent(): Consent | null {
  try { return parseConsent(localStorage.getItem(consentKey)); }
  catch { return null; }
}
