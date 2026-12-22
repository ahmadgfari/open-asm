import { MAX_SEED_URLS_PER_TARGET, normalizeSeedUrls } from './seed-urls';

describe('normalizeSeedUrls', () => {
  it('keeps http(s) URLs of the target host, trimmed and de-duplicated', () => {
    const { valid, invalid } = normalizeSeedUrls(
      [
        ' https://api.example.com/v1/fetch?url= ',
        'https://API.example.com/v1/fetch?url=',
        'http://api.example.com:8080/a?b=1',
      ],
      'api.example.com',
    );
    expect(valid).toEqual([
      'https://api.example.com/v1/fetch?url=',
      'http://api.example.com:8080/a?b=1',
    ]);
    expect(invalid).toEqual([]);
  });

  it('rejects other hosts, other schemes, credentials and junk', () => {
    const { valid, invalid } = normalizeSeedUrls(
      [
        'https://evil.test/x',
        'ftp://api.example.com/x',
        'https://user:pw@api.example.com/x',
        'not a url',
        `https://api.example.com/${'a'.repeat(2100)}`,
      ],
      'api.example.com',
    );
    expect(valid).toEqual([]);
    expect(invalid).toHaveLength(5);
  });

  it('rejects several URLs glued together with commas', () => {
    const { valid, invalid } = normalizeSeedUrls(
      ['https://www.99.co/id/panduan/,www.capitalproperti.co,https://www.rumah123.com/x'],
      'www.99.co',
    );
    expect(valid).toEqual([]);
    expect(invalid).toHaveLength(1);
  });

  it('matches an IP target by its address', () => {
    expect(normalizeSeedUrls(['http://203.0.113.7/admin?id=1'], '203.0.113.7').valid).toEqual([
      'http://203.0.113.7/admin?id=1',
    ]);
  });

  it('caps the seeds of one target', () => {
    const urls = Array.from({ length: MAX_SEED_URLS_PER_TARGET + 5 }, (_, i) => `https://a.test/p${i}`);
    expect(normalizeSeedUrls(urls, 'a.test').valid).toHaveLength(MAX_SEED_URLS_PER_TARGET);
  });
});
