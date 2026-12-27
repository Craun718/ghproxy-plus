import { describe, expect, it, vi } from 'vitest';
import { RepositoryApiError } from '@/lib/repository-api';
import {
  createRepositoryDownloadModel,
  selectCurrentAsset,
  selectCurrentRelease
} from './repository-download-model';
import type { RepositoryResponse } from './repository-download-types';

function createResponse(name = 'owner/repo'): RepositoryResponse {
  return {
    dataSource: 'github-api',
    repository: {
      owner: 'owner',
      name: 'repo',
      fullName: name,
      description: 'A test repository',
      url: 'https://github.com/owner/repo',
      defaultBranch: 'main'
    },
    releases: [
      {
        id: '1',
        name: 'Version 1',
        tagName: 'v1.0.0',
        publishedAt: '2026-01-01T00:00:00Z',
        prerelease: false,
        assets: [
          {
            id: 'asset-windows',
            name: 'tool-windows-x64.zip',
            downloadUrl: 'https://github.com/owner/repo/tool-windows-x64.zip',
            size: 1024,
            downloadCount: 5,
            contentType: 'application/zip',
            kind: 'binary',
            format: 'zip',
            platform: 'windows',
            architecture: 'x64'
          }
        ]
      }
    ]
  };
}

describe('repository download model', () => {
  it('keeps a single release fully actionable', async () => {
    const fetcher = vi.fn().mockResolvedValue(createResponse());
    const model = createRepositoryDownloadModel(fetcher);

    await model.getState().resolveRepository('owner/repo', {
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
    });

    expect(model.getState().status).toBe('ready');
    expect(selectCurrentRelease(model.getState())?.tagName).toBe('v1.0.0');
    expect(selectCurrentAsset(model.getState())?.id).toBe('asset-windows');
  });

  it('logs a warning without UI notice when assets came from the release page', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const response = createResponse();
    response.dataSource = 'release-page';
    const fetcher = vi.fn().mockResolvedValue(response);
    const model = createRepositoryDownloadModel(fetcher);

    await model.getState().resolveRepository('owner/repo');
    model.getState().selectAsset('asset-windows');

    expect(model.getState().dataSource).toBe('release-page');
    expect(warnSpy).toHaveBeenCalledWith(
      'GitHub API was rate-limited, so the latest release was parsed from its GitHub page.'
    );
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(model.getState().notice).toBeNull();
    warnSpy.mockRestore();
  });

  it('restores release and asset selections from URL state', async () => {
    const fetcher = vi.fn().mockResolvedValue(createResponse());
    const model = createRepositoryDownloadModel(fetcher);

    await model.getState().resolveRepository('owner/repo', {
      releaseId: 'v1.0.0',
      assetId: 'asset-windows'
    });

    expect(model.getState().selectedReleaseId).toBe('1');
    expect(model.getState().selectedAssetId).toBe('asset-windows');
  });

  it('migrates a unique legacy asset across sources within the requested tag', async () => {
    const api = createResponse();
    const [release] = api.releases;
    const [asset] = release.assets;
    asset.legacyId = '1:11:tool-windows-x64.zip';
    const fallbackAsset = { ...asset, legacyId: '0:0:tool-windows-x64.zip' };
    const fallback = {
      ...api,
      dataSource: 'release-page' as const,
      releases: [{ ...release, id: '0', assets: [fallbackAsset] }]
    };
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(fallback)
      .mockResolvedValue(api);
    const model = createRepositoryDownloadModel(fetcher);
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    for (const assetId of [asset.legacyId, fallbackAsset.legacyId, asset.id]) {
      await model.getState().resolveRepository('owner/repo', {
        releaseId: release.tagName,
        assetId
      });
      expect(model.getState().selectedAssetId).toBe(asset.id);
      expect(model.getState().notice).toBeNull();
    }

    await model.getState().resolveRepository('owner/repo', {
      releaseId: 'missing-tag',
      assetId: fallbackAsset.legacyId
    });
    expect(model.getState().selectedAssetId).toBeNull();
    expect(model.getState().notice).toContain('missing-tag');
  });

  it('leaves the recommendation visible and unselected for an ambiguous shared asset', async () => {
    const response = createResponse();
    const [release] = response.releases;
    const [asset] = release.assets;
    release.assets.push({ ...asset, id: 'another-asset' });
    const model = createRepositoryDownloadModel(
      vi.fn().mockResolvedValue(response)
    );

    await model.getState().resolveRepository('owner/repo', {
      releaseId: release.tagName,
      assetId: '0:0:tool-windows-x64.zip',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
    });

    expect(model.getState().selectedAssetId).toBeNull();
    expect(model.getState().recommendation?.assetId).toBe(asset.id);
    expect(model.getState().notice).toContain('Choose a file');
    model.getState().selectAsset(asset.id);
    expect(model.getState().selectedAssetId).toBe(asset.id);
  });

  it('retries a failed page and deduplicates tags without changing the selection', async () => {
    const response = { ...createResponse(), nextPage: 2 };
    const release = response.releases[0];
    const next = { ...release, id: '101', tagName: 'v101' };
    const fetchPage = vi
      .fn()
      .mockRejectedValueOnce(
        new RepositoryApiError('rate-limit', 'Rate limited', 429)
      )
      .mockResolvedValueOnce({
        releases: [release, next, next],
        nextPage: null
      });
    const model = createRepositoryDownloadModel(
      vi.fn().mockResolvedValue(response),
      fetchPage
    );
    await model
      .getState()
      .resolveRepository('owner/repo', { token: 'test-token' });
    model.getState().selectAsset('asset-windows');

    await model.getState().loadMoreReleases();
    expect(model.getState().releasePageError?.code).toBe('rate-limit');
    expect(model.getState().releases).toEqual([release]);
    expect(model.getState().selectedAssetId).toBe('asset-windows');

    await model.getState().loadMoreReleases();
    expect(fetchPage).toHaveBeenLastCalledWith(
      'owner',
      'repo',
      2,
      expect.any(AbortSignal)
    );
    expect(model.getState().releases).toEqual([release, next]);
    expect(model.getState().selectedAssetId).toBe('asset-windows');
    expect(model.getState().nextReleasePage).toBeNull();
    expect(model.getState().releasePageError).toBeNull();
  });

  it('aborts an in-flight page on a new query and ignores a late response', async () => {
    const first = { ...createResponse(), nextPage: 2 };
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(createResponse('owner/newer'));
    let finishPage: (result: {
      releases: typeof first.releases;
      nextPage: null;
    }) => void = () => {};
    const fetchPage = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          finishPage = resolve;
        })
    );
    const model = createRepositoryDownloadModel(fetcher, fetchPage);

    await model.getState().resolveRepository('owner/repo');
    const loading = model.getState().loadMoreReleases();
    await model.getState().loadMoreReleases();
    expect(fetchPage).toHaveBeenCalledOnce();
    await model.getState().resolveRepository('owner/newer');
    expect(fetchPage.mock.calls[0][3].aborted).toBe(true);
    finishPage({
      releases: [{ ...first.releases[0], tagName: 'stale' }],
      nextPage: null
    });
    await loading;
    expect(model.getState().releases.map(({ tagName }) => tagName)).toEqual([
      'v1.0.0'
    ]);
  });

  it('does not call the API for invalid input', async () => {
    const fetcher = vi.fn().mockResolvedValue(createResponse());
    const model = createRepositoryDownloadModel(fetcher);

    await model.getState().resolveRepository('https://example.com/owner/repo');

    expect(fetcher).not.toHaveBeenCalled();
    expect(model.getState().error?.code).toBe('invalid');
  });

  it('passes a token to one request without storing it in model state', async () => {
    const fetcher = vi.fn().mockResolvedValue(createResponse());
    const model = createRepositoryDownloadModel(fetcher);

    await model.getState().resolveRepository('owner/repo', {
      token: 'github_pat_ephemeral-token'
    });

    expect(fetcher.mock.calls[0]?.[2]).toMatchObject({
      token: 'github_pat_ephemeral-token'
    });
    expect(model.getState()).not.toHaveProperty('token');
  });

  it('keeps invalid-token distinct from generic service errors', async () => {
    const fetcher = vi
      .fn()
      .mockRejectedValue(
        new RepositoryApiError(
          'invalid-token',
          'The GitHub token is invalid or no longer active.',
          401
        )
      );
    const model = createRepositoryDownloadModel(fetcher);

    await model.getState().resolveRepository('owner/repo', {
      token: 'github_pat_rejected-token'
    });

    expect(model.getState().error).toEqual({
      code: 'invalid-token',
      message: 'The GitHub token is invalid or no longer active.'
    });
    expect(model.getState()).not.toHaveProperty('token');
  });

  it('clears stale repository data before reporting invalid input', async () => {
    const fetcher = vi.fn().mockResolvedValue(createResponse());
    const model = createRepositoryDownloadModel(fetcher);
    await model.getState().resolveRepository('owner/repo');

    await model.getState().resolveRepository('not-a-repository');

    expect(model.getState().repository).toBeNull();
    expect(model.getState().releases).toEqual([]);
    expect(model.getState().error?.code).toBe('invalid');
  });

  it('ignores an older request that resolves after a newer request', async () => {
    let resolveFirst: ((value: RepositoryResponse) => void) | undefined;
    const first = new Promise<RepositoryResponse>((resolve) => {
      resolveFirst = resolve;
    });
    const fetcher = vi
      .fn()
      .mockReturnValueOnce(first)
      .mockResolvedValueOnce(createResponse('owner/newer'));
    const model = createRepositoryDownloadModel(fetcher);

    const olderRequest = model.getState().resolveRepository('owner/older');
    await model.getState().resolveRepository('owner/newer');
    resolveFirst?.(createResponse('owner/older'));
    await olderRequest;

    expect(model.getState().repository?.fullName).toBe('owner/newer');
  });
});
