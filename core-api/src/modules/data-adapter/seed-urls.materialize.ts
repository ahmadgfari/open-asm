import type { EntityManager } from 'typeorm';
import { DiscoveredUrl } from '../assets/entities/discovered-url.entity';
import { serviceForUrl } from './url-owner';

/**
 * Turns the seed URLs of `assetIds` (`assets.metadata.seedUrls`, added with
 * the target, see targets/seed-urls.ts) into discovered URLs of the host's
 * services, so URL steps pick them up. A seed goes to the service of its port
 * (else the host's main web port, as URL discovery does). Idempotent: rows
 * that exist are left alone, so it runs after every HTTP probe of the host.
 * A host without services yet gets nothing; the next probe retries.
 *
 * @returns the number of seed rows offered (existing ones included).
 */
export async function materializeSeedUrls(
  manager: EntityManager,
  assetIds: readonly string[],
): Promise<number> {
  if (assetIds.length === 0) return 0;
  const assets: Array<{ id: string; value: string; seeds: unknown }> =
    await manager.query(
      `SELECT a.id, a.value, a.metadata->'seedUrls' AS seeds
         FROM assets a
        WHERE a.id::text = ANY($1::text[])
          AND jsonb_typeof(a.metadata->'seedUrls') = 'array'`,
      [assetIds],
    );
  if (assets.length === 0) return 0;

  const services: Array<{ id: string; port: number; assetId: string }> =
    await manager.query(
      `SELECT id, port, "assetId" FROM asset_services
        WHERE "assetId"::text = ANY($1::text[])`,
      [assets.map((asset) => asset.id)],
    );

  const rows: Array<{ url: string; assetServiceId: string }> = [];
  for (const asset of assets) {
    const own = services
      .filter((service) => service.assetId === asset.id)
      .map((service) => ({ id: service.id, port: Number(service.port) }));
    if (own.length === 0 || !Array.isArray(asset.seeds)) continue;
    for (const seed of asset.seeds) {
      if (typeof seed !== 'string' || seed === '') continue;
      const assetServiceId = serviceForUrl(seed, asset.value, own);
      if (assetServiceId) rows.push({ url: seed, assetServiceId });
    }
  }
  if (rows.length === 0) return 0;

  await manager
    .createQueryBuilder()
    .insert()
    .into(DiscoveredUrl)
    .values(rows)
    .orIgnore()
    .execute();
  return rows.length;
}
