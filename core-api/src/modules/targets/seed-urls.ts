/**
 * Seed URLs: exact URLs a user adds together with a target. The target is the
 * URL's host (OASM scans hosts); the URLs are kept on the target's primary
 * asset (`metadata.seedUrls`) and become discovered URLs of the host's
 * service once the HTTP probe found it (see `materializeSeedUrls`), so URL
 * steps (Arjun, nuclei DAST) test exactly what the user asked for.
 */

/** Most seed URLs one target keeps. */
export const MAX_SEED_URLS_PER_TARGET = 100;

/** Longest seed URL accepted (same bound as URL discovery ingest). */
export const MAX_SEED_URL_LENGTH = 2048;

/**
 * Splits `urls` into the ones usable as seeds of `host` and the rest. A seed
 * is an http(s) URL without credentials whose hostname is the target host
 * (case-insensitive). The user's spelling is kept (trimmed): fuzzers inject
 * into the query exactly as written. Duplicates (case-insensitive host) are
 * dropped and at most MAX_SEED_URLS_PER_TARGET are kept.
 */
export function normalizeSeedUrls(
  urls: readonly string[],
  host: string,
): { valid: string[]; invalid: string[] } {
  const valid: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  const wanted = host.trim().toLowerCase();
  for (const raw of urls) {
    const url = String(raw ?? '').trim();
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      invalid.push(url);
      continue;
    }
    if (
      (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
      parsed.username ||
      parsed.password ||
      parsed.hostname.toLowerCase() !== wanted ||
      url.length > MAX_SEED_URL_LENGTH ||
      // Several entries pasted as one ("https://a/x,b.com,https://c/y")
      /,\s*([a-z][a-z0-9+.-]*:\/\/|[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}([/:?#,]|$))/i.test(url)
    ) {
      invalid.push(url);
      continue;
    }
    // Host is case-insensitive, the rest (path, query) is not.
    const afterScheme = url.slice(url.indexOf('://') + 3);
    const authorityEnd = afterScheme.search(/[/?#]/);
    const rest = authorityEnd === -1 ? '' : afterScheme.slice(authorityEnd);
    const key = `${parsed.protocol}//${parsed.host}${rest}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (valid.length < MAX_SEED_URLS_PER_TARGET) valid.push(url);
  }
  return { valid, invalid };
}

/**
 * An isolated URL target: `<host>#<name>` (e.g. `www.99.co#panduan`). It
 * scans only that host for the user's URLs, under its own name, with the URL
 * scan workflow (`target.url.*` events) instead of domain discovery. Same
 * `#name` convention as named Git organization targets.
 */
export const SCAN_NAME_REGEX = /^[a-z0-9_.-]{1,64}$/;

/** `www.99.co#panduan` → { host: 'www.99.co', name: 'panduan' }. */
export function splitIsolatedTarget(value: string): {
  host: string;
  name: string | null;
} {
  const i = value.indexOf('#');
  return i < 0
    ? { host: value, name: null }
    : { host: value.slice(0, i), name: value.slice(i + 1) };
}

/** True for an isolated URL target value (`<host>#<name>`). */
export function isIsolatedUrlTarget(value: string): boolean {
  return value.includes('#');
}
