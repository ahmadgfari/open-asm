import type { EntityManager } from 'typeorm';
import { materializeSeedUrls } from './seed-urls.materialize';

describe('materializeSeedUrls', () => {
  const build = (assets: unknown[], services: unknown[]) => {
    const insert = {
      insert: jest.fn().mockReturnThis(),
      into: jest.fn().mockReturnThis(),
      values: jest.fn().mockReturnThis(),
      orIgnore: jest.fn().mockReturnThis(),
      execute: jest.fn().mockResolvedValue({}),
    };
    const manager = {
      query: jest.fn().mockResolvedValueOnce(assets).mockResolvedValueOnce(services),
      createQueryBuilder: jest.fn().mockReturnValue(insert),
    };
    return { manager: manager as unknown as EntityManager & typeof manager, insert };
  };

  it('attaches every seed to the service of its port', async () => {
    const { manager, insert } = build(
      [
        {
          id: 'a1',
          value: 'api.example.com',
          seeds: ['https://api.example.com/fetch?url=', 'http://api.example.com/x?id=1'],
        },
      ],
      [
        { id: 's443', port: 443, assetId: 'a1' },
        { id: 's80', port: 80, assetId: 'a1' },
      ],
    );

    const n = await materializeSeedUrls(manager, ['a1']);

    expect(n).toBe(2);
    expect(insert.values).toHaveBeenCalledWith([
      { url: 'https://api.example.com/fetch?url=', assetServiceId: 's443' },
      { url: 'http://api.example.com/x?id=1', assetServiceId: 's80' },
    ]);
    // Re-running (every later probe) must not duplicate rows
    expect(insert.orIgnore).toHaveBeenCalled();
  });

  it('does nothing until the host has a service', async () => {
    const { manager, insert } = build(
      [{ id: 'a1', value: 'api.example.com', seeds: ['https://api.example.com/x'] }],
      [],
    );
    expect(await materializeSeedUrls(manager, ['a1'])).toBe(0);
    expect(insert.execute).not.toHaveBeenCalled();
  });

  it('skips the service query when no asset has seeds', async () => {
    const { manager } = build([], []);
    expect(await materializeSeedUrls(manager, ['a1'])).toBe(0);
    expect(manager.query).toHaveBeenCalledTimes(1);
  });

  it('ignores an empty id list', async () => {
    const { manager } = build([], []);
    expect(await materializeSeedUrls(manager, [])).toBe(0);
    expect(manager.query).not.toHaveBeenCalled();
  });
});
