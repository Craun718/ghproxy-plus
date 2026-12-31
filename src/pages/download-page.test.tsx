import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppHeader } from '@/components/app-header';
import { useRepositoryDownloadModel } from '@/models/repository-download-model';
import DownloadPage from './download-page';
import HomePage from './home-page';

const repository = {
  name: 'repo',
  full_name: 'owner/repo',
  owner: { login: 'owner', avatar_url: '' },
  default_branch: 'main',
  description: 'A test repository',
  html_url: 'https://github.com/owner/repo'
};

function mockGitHubRepository(
  releases: Array<{
    id: string;
    name: string;
    tag_name: string;
    assets: Array<{
      id: string;
      name: string;
      browser_download_url: string;
      size: number;
      download_count: number;
      content_type: string;
    }>;
  }>
) {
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

function mockGitHubRateLimit() {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { message: 'GitHub rate limit reached.' },
          { status: 429, statusText: 'GitHub error' }
        )
      )
  );
}

function mockGitHubFallbackThenToken() {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/releases/latest')) {
        return Promise.resolve(
          new Response(
            '<include-fragment src="https://github.com/owner/repo/releases/expanded_assets/v1"></include-fragment>'
          )
        );
      }
      if (url.includes('/expanded_assets/')) {
        return Promise.resolve(
          new Response(
            '<a href="/owner/repo/releases/download/v1/app-windows-x64.zip">app</a>'
          )
        );
      }
      if (
        url.startsWith('https://api.github.com/') &&
        new Headers(init?.headers).get('Authorization') ===
          'Bearer github_pat_test'
      ) {
        return Promise.resolve(
          Response.json(
            url.endsWith('/releases?per_page=20')
              ? [
                  {
                    id: 'release-2',
                    name: 'Version 2',
                    tag_name: 'v2',
                    assets: [
                      {
                        id: 'asset-windows',
                        name: 'authenticated-windows-x64.zip',
                        browser_download_url:
                          'https://github.com/owner/repo/releases/download/v2/authenticated-windows-x64.zip',
                        size: 1024,
                        download_count: 10,
                        content_type: 'application/zip'
                      }
                    ]
                  }
                ]
              : repository
          )
        );
      }
      return Promise.resolve(Response.json({}, { status: 429 }));
    })
  );
}

function renderApp(initialEntry: string) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <AppHeader />
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/download" element={<DownloadPage />} />
      </Routes>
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

describe('DownloadPage', () => {
  it('loads a shared result URL directly', async () => {
    mockGitHubRepository([
      {
        id: 'release-1',
        name: 'Version 1',
        tag_name: 'v1.0.0',
        assets: [
          {
            id: 'asset-windows',
            name: 'app-windows-x64.zip',
            browser_download_url:
              'https://github.com/owner/repo/releases/download/v1.0.0/app-windows-x64.zip',
            size: 1024,
            download_count: 10,
            content_type: 'application/zip'
          }
        ]
      }
    ]);
    renderApp(
      '/download?repo=owner%2Frepo&release=v1.0.0&asset=release-1%3Aasset-windows%3Aapp-windows-x64.zip'
    );

    expect(await screen.findByText('app-windows-x64.zip')).toBeInTheDocument();
    const backLink = screen.getByRole('link', {
      name: 'Search another repository'
    });
    const heading = screen.getByRole('heading', { name: 'Release assets' });
    expect(
      backLink.compareDocumentPosition(heading) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(
      screen.getByRole('link', { name: 'owner/repo' })
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download' })).toBeEnabled();
    const releaseInput = screen.getByLabelText('Release');
    const assetInput = screen.getByLabelText('Asset');
    expect(releaseInput.closest('[data-slot="card"]')).not.toBeNull();
    expect(assetInput.closest('[data-slot="card"]')).not.toBeNull();
    expect(
      screen.queryByRole('button', {
        name: 'Choose another release or file'
      })
    ).not.toBeInTheDocument();
  });

  it('returns to the search page when the result URL has no repository', async () => {
    renderApp('/download');

    expect(
      await screen.findByRole('heading', {
        name: 'Find the right GitHub Release asset'
      })
    ).toBeInTheDocument();
  });

  it('explains source-only results without offering an automatic download', async () => {
    mockGitHubRepository([
      {
        id: 'release-1',
        name: 'Version 1',
        tag_name: 'v1.0.0',
        assets: []
      }
    ]);
    renderApp('/download?repo=owner%2Frepo');

    expect(
      await screen.findByText('Only source code is available')
    ).toBeInTheDocument();
    expect(screen.getByText('No automatic match')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Download' })
    ).not.toBeInTheDocument();
  });

  it('explains incomplete history after the latest-release page fallback', async () => {
    mockGitHubFallbackThenToken();
    renderApp('/download?repo=owner%2Frepo');

    expect(
      await screen.findByText(/Only the latest release is available/)
    ).toBeVisible();
    expect(
      screen.queryByText(/All 1 releases are available/)
    ).not.toBeInTheDocument();
    const fetchMock = vi.mocked(fetch);
    const requestCount = fetchMock.mock.calls.length;
    const user = userEvent.setup();
    await user.click(
      screen.getByRole('link', { name: 'Search another repository' })
    );
    expect(await screen.findByLabelText('GitHub repository')).toHaveValue(
      'owner/repo'
    );
    expect(await screen.findByLabelText('GitHub token')).toBeVisible();
    expect(useRepositoryDownloadModel.getState().status).toBe('idle');
    expect(fetchMock).toHaveBeenCalledTimes(requestCount);

    await user.type(screen.getByLabelText('GitHub token'), 'github_pat_test');
    await user.click(screen.getByRole('button', { name: 'Find assets' }));
    expect(
      await screen.findByText('authenticated-windows-x64.zip')
    ).toBeInTheDocument();
    expect(
      fetchMock.mock.calls
        .slice(requestCount)
        .some(
          ([input, init]) =>
            String(input).startsWith('https://api.github.com/') &&
            new Headers(init?.headers).get('Authorization') ===
              'Bearer github_pat_test'
        )
    ).toBe(true);
    expect(
      screen.queryByText(/Only the latest release is available/)
    ).not.toBeInTheDocument();
  });

  it('does not automatically query the old repository when leaving the retry form via the home logo', async () => {
    mockGitHubFallbackThenToken();
    renderApp('/download?repo=owner%2Frepo');
    const user = userEvent.setup();
    await screen.findByText(/Only the latest release is available/);
    const fetchMock = vi.mocked(fetch);
    const requestCount = fetchMock.mock.calls.length;
    await user.click(
      screen.getByRole('link', { name: 'Search another repository' })
    );
    expect(await screen.findByLabelText('GitHub token')).toBeVisible();

    await user.click(screen.getByRole('link', { name: 'ghproxy plus home' }));
    expect(fetchMock).toHaveBeenCalledTimes(requestCount);
    expect(useRepositoryDownloadModel.getState().status).toBe('idle');
    expect(screen.getByLabelText('GitHub repository')).toBeVisible();
  });

  it('returns a rate-limited result to a prefilled token retry form', async () => {
    mockGitHubRateLimit();
    renderApp('/download?repo=owner%2Frepo');
    const user = userEvent.setup();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'GitHub rate limit reached'
    );
    await user.click(
      screen.getByRole('link', { name: 'Try again from the search page' })
    );

    expect(screen.getByLabelText('GitHub repository')).toHaveValue(
      'owner/repo'
    );
    expect(await screen.findByLabelText('GitHub token')).toBeVisible();
  });
});
