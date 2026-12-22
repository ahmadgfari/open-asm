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

  it('does not split a URL on the commas of its query', () => {
    const { targets } = parseTargetInput(
      'https://a.example.com/s?ids=1,2,3',
      'DOMAIN',
      domain,
    );
    expect(targets).toEqual([
      { value: 'a.example.com', seedUrls: ['https://a.example.com/s?ids=1,2,3'] },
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
