// Pick which repositories of a Git organization are
// scanned. The selection is stored as GIT_ORG `settings.includeRepos` (full
// names, e.g. "team99/api"); an empty list means every repository. The API
// side (repository-sync.plan.js) disables non-matching repositories at sync.
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import {
  integrationsControllerListRepositories,
  type SourceRepositoryDto,
} from '@/services/apis/gen/queries';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

const PAGE_SIZE = 100;
const MAX_PAGES = 50;

/** All repositories of one owner, paged through the integration API. */
async function fetchOwnerRepositories(
  integrationId: string,
  owner: string,
): Promise<SourceRepositoryDto[]> {
  const all: SourceRepositoryDto[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const res = await integrationsControllerListRepositories(integrationId, {
      page,
      limit: PAGE_SIZE,
      // `owner` is a local API patch, absent from the generated params type.
      ...({ owner } as Record<string, string>),
    });
    all.push(...res.data);
    if (!res.hasNextPage) break;
  }
  const prefix = `${owner.toLowerCase()}/`;
  return all
    .filter((r) => r.fullName.toLowerCase().startsWith(prefix))
    .sort((a, b) => a.fullName.localeCompare(b.fullName));
}

/** "github.com/team99" -> "team99" */
export function ownerFromTargetValue(targetValue: string): string {
  const base = targetValue.split('#')[0]; // "github.com/team99#frontend"
  const slash = base.indexOf('/');
  return slash === -1 ? '' : base.slice(slash + 1);
}

/** Target name -> "#suffix" slug accepted by the API ([a-z0-9_.-], max 64). */
export function targetNameSlug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

interface RepoSelectorProps {
  integrationId: string;
  /** Org/user login (GitHub) or group path (GitLab). */
  owner: string;
  /** Selected full names; empty = all repositories. */
  value: string[];
  onChange: (value: string[]) => void;
  includeArchived?: boolean;
  includeForks?: boolean;
  disabled?: boolean;
}

export function RepoSelector({
  integrationId,
  owner,
  value,
  onChange,
  includeArchived = false,
  includeForks = false,
  disabled = false,
}: RepoSelectorProps) {
  const [onlySelected, setOnlySelected] = useState(value.length > 0);
  const [search, setSearch] = useState('');

  const { data, isLoading, isError } = useQuery({
    queryKey: ['local-repo-selector', integrationId, owner],
    queryFn: () => fetchOwnerRepositories(integrationId, owner),
    enabled: !!integrationId && !!owner && onlySelected,
    staleTime: 5 * 60_000,
    retry: false,
  });

  const selected = useMemo(
    () => new Set(value.map((v) => v.toLowerCase())),
    [value],
  );

  const repos = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data ?? []).filter(
      (r) =>
        (includeArchived ||
          !r.archived ||
          selected.has(r.fullName.toLowerCase())) &&
        (includeForks || !r.fork || selected.has(r.fullName.toLowerCase())) &&
        (!q || r.fullName.toLowerCase().includes(q)),
    );
  }, [data, search, includeArchived, includeForks, selected]);

  const eligibleCount = useMemo(
    () =>
      (data ?? []).filter(
        (r) => (includeArchived || !r.archived) && (includeForks || !r.fork),
      ).length,
    [data, includeArchived, includeForks],
  );

  const toggle = (fullName: string, checked: boolean) => {
    const key = fullName.toLowerCase();
    const next = value.filter((v) => v.toLowerCase() !== key);
    onChange(checked ? [...next, fullName] : next);
  };

  const selectShown = () => {
    const keys = new Set(value.map((v) => v.toLowerCase()));
    const added = repos
      .map((r) => r.fullName)
      .filter((n) => !keys.has(n.toLowerCase()));
    onChange([...value, ...added]);
  };

  const setMode = (only: boolean) => {
    setOnlySelected(only);
    if (!only) onChange([]);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-4">
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input
            type="radio"
            className="accent-purple-500"
            checked={!onlySelected}
            disabled={disabled}
            onChange={() => setMode(false)}
          />
          All repositories
        </label>
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input
            type="radio"
            className="accent-purple-500"
            checked={onlySelected}
            disabled={disabled}
            onChange={() => setMode(true)}
          />
          Only selected repositories
        </label>
      </div>

      {onlySelected && (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Input
              placeholder="Search repositories…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              disabled={disabled}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled || repos.length === 0}
              onClick={selectShown}
            >
              Select shown
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled || value.length === 0}
              onClick={() => onChange([])}
            >
              Clear
            </Button>
          </div>

          {isLoading && (
            <div className="space-y-2">
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
              <Skeleton className="h-8 w-full" />
            </div>
          )}
          {isError && (
            <p className="text-sm text-destructive">
              Could not load repositories from the integration.
            </p>
          )}
          {!isLoading && !isError && (
            <ul className="max-h-72 divide-y overflow-y-auto rounded-md border">
              {repos.map((repo) => {
                const id = `repo-${repo.id}`;
                return (
                  <li key={repo.id} className="flex items-center gap-3 p-2">
                    <Checkbox
                      id={id}
                      disabled={disabled}
                      checked={selected.has(repo.fullName.toLowerCase())}
                      onCheckedChange={(checked) =>
                        toggle(repo.fullName, checked === true)
                      }
                    />
                    <Label
                      htmlFor={id}
                      className="min-w-0 flex-1 cursor-pointer truncate font-normal"
                    >
                      {repo.name}
                    </Label>
                    {repo.archived && <Badge variant="outline">archived</Badge>}
                    {repo.fork && <Badge variant="outline">fork</Badge>}
                    {repo.private && <Badge variant="secondary">private</Badge>}
                  </li>
                );
              })}
              {repos.length === 0 && (
                <li className="p-3 text-sm text-muted-foreground">
                  No repositories found.
                </li>
              )}
            </ul>
          )}
          <p className="text-xs text-muted-foreground">
            {value.length === 0
              ? 'Nothing selected yet: every repository will be scanned until you pick some.'
              : `${value.length} of ${data ? eligibleCount : '…'} repositories selected. The others are listed but not scanned.`}
          </p>
        </div>
      )}
    </div>
  );
}
