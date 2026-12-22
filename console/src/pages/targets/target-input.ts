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
        // A comma followed by a new URL or a hostname separates entries
        // ("https://a/x,b.com,https://c/y"); any other comma belongs to the
        // URL ("?ids=1,2,3"). A trailing comma is a separator too.
        entries.push(
          ...value
            .split(/,(?=[a-z][a-z0-9+.-]*:\/\/|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?:[/:?#]|,|$))/i)
            .map((part) => part.replace(/,+$/, ''))
            .filter(Boolean),
        );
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

const DOMAIN_PATTERN = /^(?!:\/\/)([a-zA-Z0-9-_]+\.)+[a-zA-Z]{2,}$/;
const IP_PATTERN = /^(\d{1,3}\.){3}\d{1,3}$/;

/**
 * Parses the "URLs" box: every entry must be an http(s) URL. Each host
 * becomes a DOMAIN or IP target (by its form) carrying its URLs as
 * `seedUrls`; the API adds them to the target when it already exists.
 */
export function parseUrlTargets(input: string): {
  targets: Array<ParsedTarget & { type: 'DOMAIN' | 'IP' }>;
  invalid: string[];
} {
  const entries = splitTargetEntries(input);
  const invalid = entries.filter((entry) => !/^https?:\/\//i.test(entry));
  const urls = entries.filter((entry) => /^https?:\/\//i.test(entry)).join('\n');
  const domains = parseTargetInput(urls, 'DOMAIN', DOMAIN_PATTERN);
  const ips = parseTargetInput(urls, 'IP', IP_PATTERN);
  // An entry is invalid only when neither a domain nor an IP host fits it.
  const ipEntries = new Set(
    ips.targets.flatMap((t) => [t.value, ...(t.seedUrls ?? [])]),
  );
  for (const entry of domains.invalid) {
    const host = (() => {
      try {
        return new URL(entry).hostname;
      } catch {
        return '';
      }
    })();
    if (!ipEntries.has(entry) && !ipEntries.has(host)) invalid.push(entry);
  }
  const byHost = new Map<string, ParsedTarget & { type: 'DOMAIN' | 'IP' }>();
  // Keep the input order of hosts.
  for (const entry of entries) {
    let host: string;
    try {
      host = new URL(entry).hostname.toLowerCase();
    } catch {
      continue;
    }
    if (byHost.has(host)) continue;
    const domain = domains.targets.find((t) => t.value === host);
    const ip = ips.targets.find((t) => t.value === host);
    if (domain) byHost.set(host, { ...domain, type: 'DOMAIN' });
    else if (ip) byHost.set(host, { ...ip, type: 'IP' });
  }
  // In the URLs box every line is a URL to scan, a site root included
  // (the domain box treats `https://host/` as just the host).
  const rootUrls = new Map<string, string>();
  for (const entry of entries) {
    try {
      const host = new URL(entry).hostname.toLowerCase();
      if (!rootUrls.has(host)) rootUrls.set(host, entry);
    } catch {
      // invalid entries are reported above
    }
  }
  return {
    targets: [...byHost.values()].map(({ value, type, seedUrls }) => {
      const seeds = seedUrls ?? (rootUrls.has(value) ? [rootUrls.get(value)!] : []);
      return { value, type, ...(seeds.length > 0 ? { seedUrls: seeds } : {}) };
    }),
    invalid,
  };
}

/**
 * Scan name of an isolated URL target (`<host>#<name>`): lower-case letters,
 * digits, dot, dash and underscore, at most 64 (the API's SCAN_NAME_REGEX).
 * Spaces and other characters become dashes.
 */
export function toScanName(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}
