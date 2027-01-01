import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRepositoryDownloadModel } from '@/models/repository-download-model';
import type {
  RepositoryAsset,
  RepositoryRelease,
  RepositoryResponse
} from '@/models/repository-download-types';
import DownloadPage from './download-page';
import HomePage from './home-page';

function createAsset(
  id: string,
  name: string,
  kind: RepositoryAsset['kind'] = 'binary'
): RepositoryAsset {
  return {
    id,
    name,
    downloadUrl: `https://github.com/owner/repo/releases/download/v1/${name}`,
    size: 1024,
    downloadCount: 4,
    contentType: 'application/octet-stream',
    kind,
    format: 'zip',
    platform: kind === 'binary' ? 'windows' : null,
    architecture: kind === 'binary' ? 'x64' : null
  };
}

function createRelease(
  id: string,
  tagName: string,
  assets: RepositoryAsset[]
): RepositoryRelease {
  return {
    id,
    name: `Release ${tagName}`,
    tagName,
    publishedAt: '2026-01-01T00:00:00Z',
    prerelease: false,
    assets
  };
}

function createResponse(releases: RepositoryRelease[]): RepositoryResponse {
  return {
    dataSource: 'github-api',
    repository: {
      owner: 'owner',
      name: 'repo',
      fullName: 'owner/repo',
      description: 'A test repository',
      url: 'https://github.com/owner/repo',
      defaultBranch: 'main'
    },
    releases
  };
}

function mockRepositoryResponse(response: RepositoryResponse) {
  const repository = {
    name: response.repository.name,
    full_name: response.repository.fullName,
    owner: { login: response.repository.owner, avatar_url: '' },
    default_branch: response.repository.defaultBranch,
    description: response.repository.description,
    html_url: response.repository.url
  };
  const releases = response.releases.map((release) => ({
    id: release.id,
    name: release.name,
    tag_name: release.tagName,
    published_at: release.publishedAt,
    prerelease: release.prerelease,
    assets: release.assets.map((asset) => ({
      id: asset.id,
      name: asset.name,
      browser_download_url: asset.downloadUrl,
      size: asset.size,
      download_count: asset.downloadCount,
      content_type: asset.contentType
    }))
  }));

  vi.stubGlobal(
    'fetch',
    vi.fn((input: string | URL | Request) =>
      Promise.resolve(
        Response.json(
          String(input).endsWith('/releases?per_page=20')
            ? releases
            : repository
        )
      )
    )
  );
}

function mockGitHubError(status: number, message: string) {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        Response.json({ message }, { status, statusText: 'GitHub error' })
      )
  );
}

async function submitRepository() {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('GitHub repository'), 'owner/repo');
  await user.click(screen.getByRole('button', { name: 'Find assets' }));
  return user;
}

function CurrentLocation() {
  const location = useLocation();

  return (
    <output data-testid="location">
      {location.pathname}
      {location.search}
    </output>
  );
}

function renderApp(initialEntry = '/') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/download" element={<DownloadPage />} />
      </Routes>
      <CurrentLocation />
    </MemoryRouter>
  );
}

beforeEach(() => {
  useRepositoryDownloadModel.getState().reset();
  Object.defineProperty(navigator, 'userAgent', {
    configurable: true,
    value: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('HomePage release states', () => {
  it('fills the Semifold repository from the idle example', async () => {
    renderApp();
    const user = userEvent.setup();

    await user.click(
      screen.getByRole('button', { name: 'noctisynth/semifold' })
    );

    expect(screen.getByLabelText('GitHub repository')).toHaveValue(
      'noctisynth/semifold'
    );
  });

  it('reveals and masks the optional GitHub token on demand', async () => {
    renderApp();
    const user = userEvent.setup();

    await user.click(
      screen.getByRole('button', { name: /Use a GitHub token/ })
    );
    const tokenInput = screen.getByLabelText('GitHub token');
    await user.type(tokenInput, 'github_pat_test-token');

    expect(tokenInput).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Show token' }));
    expect(tokenInput).toHaveAttribute('type', 'text');
    expect(tokenInput).toHaveValue('github_pat_test-token');
    await user.click(screen.getByRole('button', { name: 'Hide token' }));
    expect(tokenInput).toHaveAttribute('type', 'password');
  });

  it('keeps one release actionable', async () => {
    mockRepositoryResponse(
      createResponse([
        createRelease('release-1', 'v1.0.0', [
          createAsset('asset-1', 'tool-windows-x64.zip')
        ])
      ])
    );
    renderApp();

    await submitRepository();

    expect(await screen.findByText('tool-windows-x64.zip')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download' })).toBeEnabled();
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/download?repo=owner%2Frepo&release=v1.0.0&asset=asset%3Av1.0.0%3Aupload%3Atool-windows-x64.zip'
    );
  });

  it('automatically restores a legacy shared search URL', async () => {
    mockRepositoryResponse(
      createResponse([
        createRelease('release-1', 'v1.0.0', [
          createAsset('asset-1', 'tool-windows-x64.zip')
        ])
      ])
    );
    renderApp('/?repo=owner%2Frepo&release=v1.0.0');
    expect(await screen.findByText('tool-windows-x64.zip')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/download?repo=owner%2Frepo&release=v1.0.0'
    );
  });

  it('shows a dedicated state when no releases exist', async () => {
    useRepositoryDownloadModel.setState({
      status: 'empty',
      error: {
        code: 'empty-release',
        message: 'This repository has no releases or downloadable branch.'
      }
    });
    renderApp();

    expect(screen.getByRole('alert')).toHaveTextContent('No releases found');
  });

  it('makes every release available in advanced selection', async () => {
    mockRepositoryResponse(
      createResponse([
        createRelease('release-2', 'v2.0.0', [
          createAsset('asset-2', 'tool-windows-x64.zip')
        ]),
        createRelease('release-1', 'v1.0.0', [
          createAsset('asset-1', 'tool-windows-x64.zip')
        ])
      ])
    );
    renderApp();

    await submitRepository();
    await screen.findByRole('button', { name: 'Download' });

    expect(
      await screen.findByText(/All 2 releases are available/)
    ).toBeInTheDocument();
  });

  it('explains source-only releases without auto-selecting a file', async () => {
    mockRepositoryResponse(
      createResponse([
        createRelease('release-1', 'main', [
          createAsset('source-1', 'SourceCode-main.zip', 'source')
        ])
      ])
    );
    renderApp();

    await submitRepository();

    expect(
      await screen.findByText('Only source code is available')
    ).toBeInTheDocument();
    expect(screen.getByText('No automatic match')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Download' })
    ).not.toBeInTheDocument();
  });

  it('shows a dedicated empty-asset state', async () => {
    useRepositoryDownloadModel.setState({
      status: 'empty',
      error: {
        code: 'empty-asset',
        message: 'The selected release has no downloadable assets.'
      }
    });
    renderApp();

    expect(screen.getByRole('alert')).toHaveTextContent(
      'No assets in this release'
    );
  });

  it('keeps authentication optional until GitHub rate limits a query', async () => {
    mockGitHubError(429, 'GitHub rate limit reached. Add a token and retry.');
    renderApp();

    expect(screen.queryByLabelText('GitHub token')).not.toBeInTheDocument();
    await submitRepository();

    expect(await screen.findByLabelText('GitHub token')).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'GitHub rate limit reached'
    );
  });
});
