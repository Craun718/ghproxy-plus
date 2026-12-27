import type {
  RepositoryAsset,
  RepositoryRelease,
  RepositoryReleasePage,
  RepositoryResponse
} from '@/models/repository-download-types';
import {
  classifyAsset,
  inferAssetArchitecture,
  inferAssetFormat,
  inferAssetPlatform
} from './asset-matcher';
import type { GitHubRelease, GitHubRepository } from './github-types';
import { parseExpandedAssets, parseReleasePage } from './release-page-parser';

export class RepositoryApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = 'RepositoryApiError';
  }
}

interface FetchRepositoryOptions {
  signal?: AbortSignal;
  token?: string;
  releaseId?: string | null;
}

const githubApiBaseUrl = 'https://api.github.com';
const githubPageBaseUrl = 'https://github.com';
const releasePageSize = 20;

function getSourceCodeAssets(
  owner: string,
  repo: string,
  ref: string,
  refType: 'tags' | 'heads' = 'tags'
): GitHubRelease['assets'] {
  const encodedRef = ref.split('/').map(encodeURIComponent).join('/');
  return ['tar.gz', 'zip'].map((format) => ({
    archiveRefType: refType,
    name: `SourceCode-${ref}.${format}`,
    browser_download_url: `https://github.com/${owner}/${repo}/archive/refs/${refType}/${encodedRef}.${format}`
  }));
}

function getErrorDetails(status: number): {
  code: string;
  message: string;
} {
  if (status === 401) {
    return {
      code: 'invalid-token',
      message: 'The GitHub token is invalid or no longer active.'
    };
  }

  if (status === 403 || status === 429) {
    return {
      code: 'rate-limit',
      message:
        'GitHub rate limit reached. Wait and try again, or add a token under optional GitHub authentication.'
    };
  }

  if (status === 404) {
    return {
      code: 'not-found',
      message: 'The GitHub repository was not found.'
    };
  }

  return {
    code: 'server',
    message: `GitHub returned ${status}.`
  };
}

async function fetchGitHub<T>(
  url: string,
  requestInit: RequestInit
): Promise<T> {
  let response: Response;

  try {
    response = await fetch(url, requestInit);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error;
    }

    throw new RepositoryApiError(
      'network',
      'GitHub could not be reached from this browser.',
      503
    );
  }

  if (!response.ok) {
    const details = getErrorDetails(response.status);
    throw new RepositoryApiError(
      details.code,
      details.message,
      response.status
    );
  }

  try {
    return (await response.json()) as T;
  } catch {
    throw new RepositoryApiError(
      'server',
      'GitHub returned an unreadable response.',
      502
    );
  }
}

function normalizeAsset(
  release: GitHubRelease,
  asset: GitHubRelease['assets'][number],
  index: number
): RepositoryAsset {
  return {
    id: `asset:${encodeURIComponent(release.tag_name)}:${asset.archiveRefType ?? 'upload'}:${encodeURIComponent(asset.name)}`,
    legacyId: `${release.id}:${asset.id ?? index}:${asset.name}`,
    name: asset.name,
    downloadUrl: asset.browser_download_url,
    size: asset.size ?? null,
    downloadCount: asset.download_count ?? null,
    contentType: asset.content_type ?? null,
    kind: classifyAsset(asset.name),
    format: inferAssetFormat(asset.name),
    platform: inferAssetPlatform(asset.name),
    architecture: inferAssetArchitecture(asset.name)
  };
}

export function normalizeRepositoryResponse(
  repository: GitHubRepository,
  releases: GitHubRelease[]
): RepositoryResponse {
  const [owner = '', name = repository.name] = repository.full_name.split('/');

  return {
    dataSource: 'github-api',
    repository: {
      owner,
      name,
      fullName: repository.full_name,
      description: repository.description,
      url: repository.html_url,
      defaultBranch: repository.default_branch
    },
    releases: releases.map(normalizeRelease)
  };
}

function normalizeRelease(release: GitHubRelease): RepositoryRelease {
  return {
    id: String(release.id),
    name: release.name?.trim() || release.tag_name,
    tagName: release.tag_name,
    publishedAt: release.published_at ?? null,
    prerelease: release.prerelease ?? false,
    assets: release.assets.map((asset, index) =>
      normalizeAsset(release, asset, index)
    )
  };
}

function addSourceArchives(
  owner: string,
  repo: string,
  release: GitHubRelease
) {
  return {
    ...release,
    assets: [
      ...release.assets,
      ...getSourceCodeAssets(owner, repo, release.tag_name)
    ]
  };
}

async function fetchGitHubPage(url: string, signal?: AbortSignal) {
  const response = await fetch(`/api/ghproxy/${url}`, {
    signal,
    headers: { Accept: 'text/html' }
  });

  if (!response.ok) {
    throw new Error('The GitHub release page could not be loaded.');
  }

  return response.text();
}

async function fetchRepositoryFromReleasePage(
  owner: string,
  repo: string,
  signal?: AbortSignal
): Promise<RepositoryResponse> {
  const repositoryPath = `${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const page = parseReleasePage(
    await fetchGitHubPage(
      `${githubPageBaseUrl}/${repositoryPath}/releases/latest`,
      signal
    ),
    owner,
    repo
  );
  const expandedAssets = parseExpandedAssets(
    await fetchGitHubPage(page.expandedAssetsUrl, signal),
    owner,
    repo
  );

  return {
    ...normalizeRepositoryResponse(
      {
        name: repo,
        full_name: `${owner}/${repo}`,
        owner: { login: owner, avatar_url: '' },
        description: null,
        default_branch: '',
        html_url: `${githubPageBaseUrl}/${owner}/${repo}`
      },
      [
        {
          id: 0,
          name: page.tagName,
          tag_name: page.tagName,
          assets: [
            ...expandedAssets.assets,
            ...getSourceCodeAssets(owner, repo, page.tagName)
          ],
          prerelease: false,
          published_at: expandedAssets.publishedAt ?? undefined
        }
      ]
    ),
    dataSource: 'release-page'
  };
}

function createGitHubRequest(options: FetchRepositoryOptions): RequestInit {
  const token = options.token?.trim();
  return {
    signal: options.signal,
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    }
  };
}

function releaseApiUrl(owner: string, repo: string) {
  return `${githubApiBaseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases`;
}

async function fetchReleasePage(
  owner: string,
  repo: string,
  page: number,
  requestInit: RequestInit
) {
  const pageQuery = page === 1 ? '' : `&page=${page}`;
  return fetchGitHub<GitHubRelease[]>(
    `${releaseApiUrl(owner, repo)}?per_page=${releasePageSize}${pageQuery}`,
    requestInit
  );
}

export async function fetchRepositoryReleasePage(
  owner: string,
  repo: string,
  page: number,
  signal?: AbortSignal
): Promise<RepositoryReleasePage> {
  const releases = await fetchReleasePage(
    owner,
    repo,
    page,
    createGitHubRequest({ signal })
  );
  return {
    releases: releases.map((release) =>
      normalizeRelease(addSourceArchives(owner, repo, release))
    ),
    nextPage: releases.length === releasePageSize ? page + 1 : null
  };
}

async function fetchRequestedRelease(
  owner: string,
  repo: string,
  releaseId: string,
  releases: GitHubRelease[],
  requestInit: RequestInit
) {
  const baseUrl = releaseApiUrl(owner, repo);
  try {
    return await fetchGitHub<GitHubRelease>(
      `${baseUrl}/tags/${encodeURIComponent(releaseId)}`,
      requestInit
    );
  } catch (error) {
    if (!(error instanceof RepositoryApiError) || error.code !== 'not-found') {
      throw error;
    }
  }

  if (
    !/^\d+$/.test(releaseId) ||
    releases.some(({ id }) => String(id) === releaseId)
  ) {
    return null;
  }

  try {
    return await fetchGitHub<GitHubRelease>(
      `${baseUrl}/${releaseId}`,
      requestInit
    );
  } catch (error) {
    if (error instanceof RepositoryApiError && error.code === 'not-found') {
      return null;
    }
    throw error;
  }
}

export async function fetchRepository(
  owner: string,
  repo: string,
  options: FetchRepositoryOptions = {}
): Promise<RepositoryResponse> {
  const repositoryPath = `${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const requestInit = createGitHubRequest(options);
  const releaseId = options.releaseId;

  let repository: GitHubRepository;
  let githubReleases: GitHubRelease[];

  try {
    [repository, githubReleases] = await Promise.all([
      fetchGitHub<GitHubRepository>(
        `${githubApiBaseUrl}/repos/${repositoryPath}`,
        requestInit
      ),
      fetchReleasePage(owner, repo, 1, requestInit)
    ]);
  } catch (error) {
    if (error instanceof RepositoryApiError && error.code === 'rate-limit') {
      try {
        return await fetchRepositoryFromReleasePage(
          owner,
          repo,
          options.signal
        );
      } catch (fallbackError) {
        if (
          fallbackError instanceof DOMException &&
          fallbackError.name === 'AbortError'
        ) {
          throw fallbackError;
        }
      }
    }
    throw error;
  }

  const [canonicalOwner = owner, canonicalRepo = repo] =
    repository.full_name.split('/');
  const nextPage = githubReleases.length === releasePageSize ? 2 : null;

  if (
    releaseId &&
    !githubReleases.some((release) => release.tag_name === releaseId) &&
    (githubReleases.length > 0 || releaseId !== repository.default_branch)
  ) {
    const requestedRelease = await fetchRequestedRelease(
      canonicalOwner,
      canonicalRepo,
      releaseId,
      githubReleases,
      requestInit
    );
    if (requestedRelease)
      githubReleases = [...githubReleases, requestedRelease];
  }

  const releases = githubReleases.map((release) =>
    addSourceArchives(canonicalOwner, canonicalRepo, release)
  );

  if (releases.length === 0 && repository.default_branch) {
    const branch = repository.default_branch;
    releases.push({
      id: 0,
      name: `Default branch — ${branch}`,
      tag_name: branch,
      assets: getSourceCodeAssets(
        canonicalOwner,
        canonicalRepo,
        branch,
        'heads'
      ),
      prerelease: false
    });
  }

  return { ...normalizeRepositoryResponse(repository, releases), nextPage };
}
