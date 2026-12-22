import { describe, expect, it } from 'vitest';
import { parseTargetInput } from './target-input';

const domain = /^(?!:\/\/)([a-zA-Z0-9-_]+\.)+[a-zA-Z]{2,}$/;

describe('parseTargetInput', () => {
  it('groups URLs by host and keeps bare hosts', () => {
    const { targets, invalid } = parseTargetInput(
      'https://api.example.com/v1/fetch?url=\nhttps://API.example.com/v1/go?next=/home, shop.example.com\nshop.example.com',
      'DOMAIN',
      domain,
    );
    expect(invalid).toEqual([]);
    expect(targets).toEqual([
      {
        value: 'api.example.com',
        seedUrls: [
          'https://api.example.com/v1/fetch?url=',
          'https://API.example.com/v1/go?next=/home',
        ],
      },
      { value: 'shop.example.com' },
    ]);
  });

  it('splits a comma-separated line of URLs and hosts', () => {
    const { targets, invalid } = parseTargetInput(
      'https://www.99.co/id/panduan/,www.capitalproperti.co,www.investasicerdasbri.com,https://www.rumah123.com/panduan-properti/,https://artikel.rumah123.com/',
      'DOMAIN',
      domain,
    );
    expect(invalid).toEqual([]);
    expect(targets).toEqual([
      { value: 'www.99.co', seedUrls: ['https://www.99.co/id/panduan/'] },
      { value: 'www.capitalproperti.co' },
      { value: 'www.investasicerdasbri.com' },
      { value: 'www.rumah123.com', seedUrls: ['https://www.rumah123.com/panduan-properti/'] },
      { value: 'artikel.rumah123.com' },
    ]);
  });

  it('does not split a URL on the commas of its query', () => {
    const { targets } = parseTargetInput(
      'https://a.example.com/s?ids=1,2,3&v=1,2.5',
      'DOMAIN',
      domain,
    );
    expect(targets).toEqual([
      { value: 'a.example.com', seedUrls: ['https://a.example.com/s?ids=1,2,3&v=1,2.5'] },
    ]);
  });

  it('treats a URL without path or query as its bare host', () => {
    const { targets } = parseTargetInput('https://a.example.com/', 'DOMAIN', domain);
    expect(targets).toEqual([{ value: 'a.example.com' }]);
  });

  it('reports what is neither a host nor an http(s) URL of one', () => {
    const { invalid } = parseTargetInput(
      'ftp://a.example.com/x\nhttps://10.0.0.1/admin\nnot_a_domain',
      'DOMAIN',
      domain,
    );
    expect(invalid).toEqual(['ftp://a.example.com/x', 'https://10.0.0.1/admin', 'not_a_domain']);
  });

  it('accepts URLs of an IP target', () => {
    const { targets, invalid } = parseTargetInput(
      'http://203.0.113.7:8080/admin?id=1',
      'IP',
      /^(\d{1,3}\.){3}\d{1,3}$/,
    );
    expect(invalid).toEqual([]);
    expect(targets).toEqual([
      { value: '203.0.113.7', seedUrls: ['http://203.0.113.7:8080/admin?id=1'] },
    ]);
  });
});

describe('parseUrlTargets', () => {
  it('turns URLs into domain and IP targets, one per host', async () => {
    const { parseUrlTargets } = await import('./target-input');
    const { targets, invalid } = parseUrlTargets(
      'https://www.99.co/id/panduan/\nhttps://artikel.rumah123.com/\nhttp://203.0.113.7:8080/admin?id=1\nhttps://www.99.co/id/jual?q=',
    );
    expect(invalid).toEqual([]);
    expect(targets).toEqual([
      {
        value: 'www.99.co',
        type: 'DOMAIN',
        seedUrls: ['https://www.99.co/id/panduan/', 'https://www.99.co/id/jual?q='],
      },
      // A site root is still a URL to scan in the URLs box
      { value: 'artikel.rumah123.com', type: 'DOMAIN', seedUrls: ['https://artikel.rumah123.com/'] },
      { value: '203.0.113.7', type: 'IP', seedUrls: ['http://203.0.113.7:8080/admin?id=1'] },
    ]);
  });

  it('rejects entries that are not http(s) URLs', async () => {
    const { parseUrlTargets } = await import('./target-input');
    expect(parseUrlTargets('www.capitalproperti.co\nftp://a.test/x').invalid).toEqual([
      'www.capitalproperti.co',
      'ftp://a.test/x',
    ]);
  });
});

describe('toScanName', () => {
  it('turns a label into a scan name', async () => {
    const { toScanName } = await import('./target-input');
    expect(toScanName('  Panduan Pages Q4! ')).toBe('panduan-pages-q4');
    expect(toScanName('a__b..c')).toBe('a__b..c');
    expect(toScanName('!!!')).toBe('');
    expect(toScanName('x'.repeat(80))).toHaveLength(64);
  });
});
