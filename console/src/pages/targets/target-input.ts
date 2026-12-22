/**
 * Parses the "Start discovery" box for DOMAIN and IP targets. Each entry is
 * either a host or a full http(s) URL on a host. OASM scans hosts, so URLs
 * are grouped into one target per host and sent as that target's
 * `seedUrls`: the API keeps them and URL steps (Arjun, nuclei DAST) test
 * exactly those URLs once the host has been probed.
 */

export interface ParsedTarget {
  /** The host, lower-cased: the target value. */
  value: string;
  /** Exact URLs on that host, as typed. Absent for a bare host. */
  seedUrls?: string[];
}

/**
 * Splits the input into entries: one per line, and a line that is not a URL
 * may also hold several hosts separated by commas or spaces (a URL keeps the
 * commas of its query).
 */
export function splitTargetEntries(input: string): string[] {
  const entries: string[] = [];
  for (const line of input.split(/\r?\n/)) {
    for (const token of line.split(/\s+/)) {
      const value = token.trim();
      if (!value) continue;
      if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
        // A trailing comma separates entries ("https://a/x, b.com").
        entries.push(value.replace(/,+$/, ''));
      } else {
        entries.push(...value.split(',').map((v) => v.trim()).filter(Boolean));
      }
    }
  }
  return entries;
}

/**
 * Groups the entries of `input` into targets of `type`. `hostPattern` is the
 * validator of a bare host of that type (domain or IP regex). Returns the
 * targets in first-seen order and the entries that are neither.
 */
export function parseTargetInput(
  input: string,
  type: 'DOMAIN' | 'IP',
  hostPattern: RegExp,
): { targets: ParsedTarget[]; invalid: string[] } {
  const byHost = new Map<string, ParsedTarget>();
  const invalid: string[] = [];
  const add = (host: string, url?: string) => {
    const value = host.toLowerCase();
    const target = byHost.get(value) ?? { value };
    if (url) {
      const seeds = target.seedUrls ?? [];
      if (!seeds.includes(url)) seeds.push(url);
      target.seedUrls = seeds;
    }
    byHost.set(value, target);
  };

  for (const entry of splitTargetEntries(input)) {
    if (!entry.includes('://')) {
      if (hostPattern.test(entry)) add(entry);
      else invalid.push(entry);
      continue;
    }
    let url: URL;
    try {
      url = new URL(entry);
    } catch {
      invalid.push(entry);
      continue;
    }
    const host = url.hostname;
    const isWeb = url.protocol === 'http:' || url.protocol === 'https:';
    const hostOk =
      hostPattern.test(host) &&
      // An IP is not a domain name even when the domain regex would allow it
      (type === 'IP' || !/^(\d{1,3}\.){3}\d{1,3}$/.test(host));
    if (!isWeb || !hostOk || url.username || url.password) {
      invalid.push(entry);
      continue;
    }
    const bare = (url.pathname === '/' || url.pathname === '') && !url.search;
    add(host, bare ? undefined : entry);
  }
  return { targets: [...byHost.values()], invalid };
}
