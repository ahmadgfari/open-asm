import type { DataKind, TargetType } from '@/common/enums/enum';
import type { DataSource } from 'typeorm';
import { AssetService } from '../assets/entities/asset-services.entity';
import { Asset } from '../assets/entities/assets.entity';
import {
  kindsToLoad,
  type ScopeData,
  type ScopeService,
  type ScopeUrl,
  type ScopeWebService,
} from './step-inputs';

/**
 * Most URLs one host hands a step that takes `url`. A first URL discovery
 * stores thousands per host; a tool run once per URL has to stop somewhere.
 */
export const URL_INPUTS_PER_HOST = 50;

/**
 * Paths of static files (case-insensitive, query/fragment already removed).
 * A URL tool (Arjun, nuclei DAST) finds nothing to inject into an image or a
 * script, so they never take a slot of the cap.
 */
export const STATIC_URL_PATTERN =
  '\\.(png|jpe?g|gif|svg|ico|webp|bmp|css|js|mjs|map|woff2?|ttf|eot|otf|mp4|webm|mp3|wav|pdf|zip|gz)$';

/** Which assets a step runs on. Empty lists mean "no filter". */
export interface StepScopeFilter {
  targetIds?: string[];
  assetIds?: string[];
  /** Narrows services (and their URLs) to these, e.g. to re-run one service. */
  assetServiceIds?: string[];
  workspaceId?: string;
  /** Target types the tool's category may scan. */
  targetTypes: TargetType[];
}

/** The scope of a step, plus the entities the new jobs point at. */
export interface LoadedStepScope {
  scope: ScopeData;
  assets: Map<string, Asset>;
  services: Map<string, AssetService>;
}

/**
 * Loads the rows `planStepInputs` needs for one step: the enabled assets in
 * scope, and only for the kinds the step takes, their services, web services
 * and URLs.
 */
export class StepScopeLoader {
  constructor(private readonly dataSource: DataSource) {}

  async load(
    inputs: readonly DataKind[],
    filter: StepScopeFilter,
  ): Promise<LoadedStepScope> {
    const assets = await this.loadAssets(filter);
    const assetIds = assets.map((asset) => asset.id);
    const need = kindsToLoad(inputs);
    const services = new Map<string, AssetService>();
    const scope: ScopeData = {
      assets: assets.map((asset) => ({
        id: asset.id,
        value: asset.value,
        isPrimary: asset.isPrimary ?? false,
        targetType: asset.target.type,
      })),
    };

    if (assetIds.length > 0 && (need.services || need.web)) {
      const rows = await this.loadServices(assetIds, filter.assetServiceIds);
      rows.forEach((row) => services.set(row.id, row));
      if (need.services) {
        scope.services = groupByAsset(rows.map(toScopeService));
      }
      if (need.web) {
        const schemes = await this.loadWebSchemes(rows.map((row) => row.id));
        scope.web = groupByAsset(
          rows
            .filter((row) => schemes.has(row.id))
            .map(
              (row): ScopeWebService => ({
                ...toScopeService(row),
                scheme: schemes.get(row.id)!,
              }),
            ),
        );
      }
    }

    if (assetIds.length > 0 && need.urls) {
      const urls = await this.loadUrls(assetIds, filter.assetServiceIds);
      scope.urls = groupByAsset(urls);
      const missing = urls
        .map((url) => url.serviceId)
        .filter((id) => !services.has(id));
      if (missing.length > 0) {
        const rows = await this.dataSource
          .getRepository(AssetService)
          .createQueryBuilder('service')
          .where('service.id IN (:...ids)', { ids: [...new Set(missing)] })
          .getMany();
        rows.forEach((row) => services.set(row.id, row));
      }
    }

    return {
      scope,
      assets: new Map(assets.map((asset) => [asset.id, asset])),
      services,
    };
  }

  private async loadAssets(filter: StepScopeFilter): Promise<Asset[]> {
    const query = this.dataSource
      .getRepository(Asset)
      .createQueryBuilder('assets')
      .innerJoinAndSelect('assets.target', 'target')
      .where('assets.isEnabled = true')
      .andWhere('target.type IN (:...targetTypes)', {
        targetTypes: filter.targetTypes,
      });
    if (filter.targetIds?.length) {
      query.andWhere('assets.targetId IN (:...targetIds)', {
        targetIds: filter.targetIds,
      });
    }
    if (filter.assetIds?.length) {
      query.andWhere('assets.id IN (:...assetIds)', {
        assetIds: filter.assetIds,
      });
    }
    if (filter.workspaceId) {
      query.andWhere('target.workspaceId = :workspaceId', {
        workspaceId: filter.workspaceId,
      });
    }
    return query.getMany();
  }

  private async loadServices(
    assetIds: string[],
    assetServiceIds: string[] | undefined,
  ): Promise<AssetService[]> {
    const query = this.dataSource
      .getRepository(AssetService)
      .createQueryBuilder('service')
      .where('service.assetId IN (:...assetIds)', { assetIds });
    if (assetServiceIds?.length) {
      query.andWhere('service.id IN (:...assetServiceIds)', { assetServiceIds });
    }
    return query.getMany();
  }

  /**
   * Scheme of every service an HTTP probe got a good answer from, taken from
   * its latest such response. A service missing from the map is not web.
   */
  private async loadWebSchemes(
    serviceIds: string[],
  ): Promise<Map<string, 'http' | 'https'>> {
    if (serviceIds.length === 0) return new Map();
    const rows: Array<{ id: string; scheme: string | null }> =
      await this.dataSource.query(
        `SELECT DISTINCT ON (hr."assetServiceId") hr."assetServiceId" AS id, hr.scheme
           FROM http_responses hr
          WHERE hr."assetServiceId"::text = ANY($1::text[])
            AND hr.failed = false
          ORDER BY hr."assetServiceId", hr."createdAt" DESC`,
        [serviceIds],
      );
    return new Map(
      rows.map((row) => [
        row.id,
        row.scheme?.toLowerCase() === 'http' ? 'http' : 'https',
      ]),
    );
  }

  /**
   * The URLs a `url` step takes, per host: static files dropped, one URL per
   * endpoint (same path, same parameter names), the user's seed URLs first
   * (`assets.metadata.seedUrls`, see targets/seed-urls.ts), then endpoints
   * with query parameters, then newest, capped at URL_INPUTS_PER_HOST. Fifty
   * thumbnails of one gallery used to fill the cap; now the cap holds what a
   * fuzzer or parameter finder can actually work on.
   */
  private async loadUrls(
    assetIds: string[],
    assetServiceIds: string[] | undefined,
  ): Promise<ScopeUrl[]> {
    return this.dataSource.query(
      `WITH e AS (
         SELECT du.url, du."createdAt", du."assetServiceId",
                lower(split_part(split_part(du.url, '#', 1), '?', 1)) AS path,
                split_part(split_part(du.url, '#', 1), '?', 2) AS query
           FROM discovered_urls du
       ),
       keyed AS (
         SELECT e.*,
                e.query <> '' AS has_params,
                e.path || '?' || COALESCE((
                  SELECT string_agg(DISTINCT split_part(p, '=', 1), '&')
                    FROM unnest(string_to_array(e.query, '&')) AS p
                ), '') AS endpoint
           FROM e
          WHERE e.path !~* '${STATIC_URL_PATTERN}'
       ),
       one_per_endpoint AS (
         SELECT DISTINCT ON (s."assetId", e.endpoint)
                e.url, e.has_params, e."createdAt", s."assetId", s.id AS "serviceId",
                COALESCE(a.metadata->'seedUrls' ? e.url, false) AS is_seed
           FROM keyed e
           JOIN asset_services s ON s.id = e."assetServiceId"
           JOIN assets a ON a.id = s."assetId"
          WHERE s."assetId"::text = ANY($1::text[])
            AND (cardinality($2::text[]) = 0 OR s.id::text = ANY($2::text[]))
          ORDER BY s."assetId", e.endpoint, is_seed DESC, e."createdAt" DESC
       )
       SELECT url, "assetId", "serviceId"
         FROM (SELECT e.url, e."assetId", e."serviceId",
                      ROW_NUMBER() OVER (PARTITION BY e."assetId"
                                         ORDER BY e.is_seed DESC, e.has_params DESC, e."createdAt" DESC, e.url) AS n
                 FROM one_per_endpoint e) ranked
        WHERE n <= $3`,
      [assetIds, assetServiceIds ?? [], URL_INPUTS_PER_HOST],
    );
  }
}

function toScopeService(row: AssetService): ScopeService {
  return {
    id: row.id,
    assetId: row.assetId,
    value: row.value,
    port: row.port,
  };
}

function groupByAsset<T extends { assetId: string }>(
  rows: readonly T[],
): Map<string, T[]> {
  const byAsset = new Map<string, T[]>();
  for (const row of rows) {
    byAsset.set(row.assetId, [...(byAsset.get(row.assetId) ?? []), row]);
  }
  return byAsset;
}
