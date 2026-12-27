import { create } from 'zustand';
import { recommendAsset } from '@/lib/asset-matcher';
import {
  fetchRepository,
  fetchRepositoryReleasePage,
  RepositoryApiError
} from '@/lib/repository-api';
import { parseRepositoryInput } from './repository-download-schema';
import type {
  AssetRecommendation,
  RepositoryAsset,
  RepositoryDataSource,
  RepositoryError,
  RepositoryErrorCode,
  RepositoryIdentifier,
  RepositoryRelease,
  RepositoryResponse,
  RepositorySummary
} from './repository-download-types';

export type RepositoryDownloadStatus =
  | 'idle'
  | 'validating'
  | 'loading'
  | 'ready'
  | 'empty'
  | 'error';

interface ResolveRepositoryOptions {
  releaseId?: string | null;
  assetId?: string | null;
  userAgent?: string;
  token?: string;
}

type RepositoryFetcher = typeof fetchRepository;

export interface RepositoryDownloadModel {
  status: RepositoryDownloadStatus;
  input: string;
  dataSource: RepositoryDataSource | null;
  repository: RepositorySummary | null;
  releases: RepositoryRelease[];
  selectedReleaseId: string | null;
  selectedAssetId: string | null;
  recommendation: AssetRecommendation | null;
  error: RepositoryError | null;
  notice: string | null;
  userAgent: string;
  nextReleasePage: number | null;
  isLoadingReleasePage: boolean;
  releasePageError: RepositoryError | null;
  requestedSelection: {
    releaseId: string | null;
    assetId: string | null;
  } | null;
  loadMoreReleases: () => Promise<void>;
  resolveRepository: (
    input: string,
    options?: ResolveRepositoryOptions
  ) => Promise<void>;
  selectRelease: (releaseId: string) => void;
  selectAsset: (assetId: string) => void;
  reset: () => void;
}

const initialState = {
  status: 'idle' as const,
  input: '',
  dataSource: null as RepositoryDataSource | null,
  repository: null,
  releases: [],
  selectedReleaseId: null,
  selectedAssetId: null,
  recommendation: null,
  error: null,
  notice: null,
  userAgent: '',
  nextReleasePage: null as number | null,
  isLoadingReleasePage: false,
  releasePageError: null as RepositoryError | null,
  requestedSelection: null as RepositoryDownloadModel['requestedSelection']
};

const releasePageWarning =
  'GitHub API was rate-limited, so the latest release was parsed from its GitHub page.';

function logRepositoryDataSource(dataSource: RepositoryDataSource) {
  if (dataSource === 'release-page') {
    console.warn(releasePageWarning);
  }
}

function normalizeError(error: unknown): RepositoryError {
  if (error instanceof RepositoryApiError) {
    const supportedCodes: RepositoryErrorCode[] = [
      'invalid-token',
      'not-found',
      'rate-limit',
      'network',
      'server'
    ];
    return {
      code: supportedCodes.includes(error.code as RepositoryErrorCode)
        ? (error.code as RepositoryErrorCode)
        : 'server',
      message: error.message
    };
  }

  return {
    code: 'server',
    message: 'The repository could not be loaded.'
  };
}

function findRelease(releases: RepositoryRelease[], releaseId: string) {
  return (
    releases.find((release) => release.tagName === releaseId) ??
    releases.find((release) => release.id === releaseId)
  );
}

function restoreAsset(
  release: RepositoryRelease,
  assetId: string,
  versionSpecified: boolean
) {
  const exact = release.assets.find(
    (asset) => asset.id === assetId || asset.legacyId === assetId
  );
  if (exact) return exact;

  const legacyId = /^(\d+):\d+:(.+)$/.exec(assetId);
  if (
    !versionSpecified ||
    !legacyId ||
    (legacyId[1] === '0') === (release.id === '0')
  ) {
    return undefined;
  }

  const matches = release.assets.filter((asset) => asset.name === legacyId[2]);
  return matches.length === 1 ? matches[0] : undefined;
}

export function createRepositoryDownloadModel(
  repositoryFetcher: RepositoryFetcher = fetchRepository,
  releasePageFetcher = fetchRepositoryReleasePage
) {
  let requestId = 0;
  let abortController: AbortController | null = null;

  return create<RepositoryDownloadModel>((set, get) => ({
    ...initialState,

    resolveRepository: async (input, options = {}) => {
      const userAgent = options.userAgent ?? get().userAgent;
      const currentRequestId = ++requestId;
      abortController?.abort();
      abortController = new AbortController();

      set({ ...initialState, status: 'validating', input });

      let identifier: RepositoryIdentifier;
      try {
        identifier = parseRepositoryInput(input);
      } catch (error) {
        set({
          status: 'error',
          error: {
            code: 'invalid',
            message:
              error instanceof Error
                ? error.message
                : 'Enter a valid GitHub repository.'
          }
        });
        return;
      }

      set({ status: 'loading', input: identifier.fullName, userAgent });

      try {
        const response: RepositoryResponse = await repositoryFetcher(
          identifier.owner,
          identifier.repo,
          {
            signal: abortController.signal,
            token: options.token,
            releaseId: options.releaseId
          }
        );

        if (currentRequestId !== requestId) return;

        logRepositoryDataSource(response.dataSource);

        if (response.releases.length === 0) {
          set({
            status: 'empty',
            dataSource: response.dataSource,
            repository: response.repository,
            error: {
              code: 'empty-release',
              message: 'This repository has no releases or downloadable branch.'
            },
            notice: null
          });
          return;
        }

        const requestedRelease = options.releaseId
          ? findRelease(response.releases, options.releaseId)
          : response.releases[0];
        const selectedRelease = requestedRelease ?? response.releases[0];

        if (!selectedRelease || selectedRelease.assets.length === 0) {
          set({
            status: 'empty',
            repository: response.repository,
            dataSource: response.dataSource,
            releases: response.releases,
            nextReleasePage: response.nextPage ?? null,
            selectedReleaseId: selectedRelease?.id ?? null,
            notice: null,
            error: {
              code: 'empty-asset',
              message: 'The selected release has no downloadable assets.'
            }
          });
          return;
        }

        const recommendation = recommendAsset(
          selectedRelease.assets,
          userAgent
        );
        const restoredAsset =
          options.assetId && requestedRelease
            ? restoreAsset(
                selectedRelease,
                options.assetId,
                Boolean(options.releaseId)
              )
            : undefined;
        const selectionNotice = !requestedRelease
          ? `Release “${options.releaseId}” is unavailable. The latest release was selected.`
          : options.assetId && !restoredAsset
            ? 'The shared asset is unavailable. Choose a file to continue.'
            : null;

        set({
          status: 'ready',
          dataSource: response.dataSource,
          repository: response.repository,
          releases: response.releases,
          nextReleasePage: response.nextPage ?? null,
          selectedReleaseId: selectedRelease.id,
          selectedAssetId: options.assetId
            ? (restoredAsset?.id ?? null)
            : recommendation.assetId,
          recommendation,
          error: null,
          notice: selectionNotice,
          requestedSelection: {
            releaseId: options.releaseId ?? null,
            assetId: options.assetId ?? null
          }
        });
      } catch (error) {
        if (
          currentRequestId !== requestId ||
          (error instanceof DOMException && error.name === 'AbortError')
        ) {
          return;
        }

        set({ status: 'error', error: normalizeError(error) });
      }
    },

    loadMoreReleases: async () => {
      const { repository, nextReleasePage, isLoadingReleasePage } = get();
      if (!repository || nextReleasePage === null || isLoadingReleasePage)
        return;

      const currentRequestId = requestId;
      set({ isLoadingReleasePage: true, releasePageError: null });

      try {
        const result = await releasePageFetcher(
          repository.owner,
          repository.name,
          nextReleasePage,
          abortController?.signal
        );
        if (currentRequestId !== requestId) return;

        set((state) => {
          const knownTags = new Set(
            state.releases.map(({ tagName }) => tagName)
          );
          const releases = [...state.releases];
          for (const release of result.releases) {
            if (knownTags.has(release.tagName)) continue;
            knownTags.add(release.tagName);
            releases.push(release);
          }
          return {
            releases,
            nextReleasePage: result.nextPage,
            isLoadingReleasePage: false
          };
        });
      } catch (error) {
        if (currentRequestId !== requestId) return;
        set({
          isLoadingReleasePage: false,
          releasePageError: normalizeError(error)
        });
      }
    },

    selectRelease: (releaseId) => {
      const state = get();
      const release = state.releases.find((item) => item.id === releaseId);
      if (!release) return;

      const recommendation = recommendAsset(release.assets, state.userAgent);
      set({
        status: release.assets.length === 0 ? 'empty' : 'ready',
        selectedReleaseId: release.id,
        selectedAssetId: recommendation.assetId,
        recommendation,
        notice: null,
        error:
          release.assets.length === 0
            ? {
                code: 'empty-asset',
                message: 'The selected release has no downloadable assets.'
              }
            : null
      });
    },

    selectAsset: (assetId) => {
      const state = get();
      const release = selectCurrentRelease(state);
      if (!release?.assets.some((asset) => asset.id === assetId)) return;
      set({
        status: 'ready',
        selectedAssetId: assetId,
        error: null,
        notice: null
      });
    },

    reset: () => {
      requestId += 1;
      abortController?.abort();
      abortController = null;
      set(initialState);
    }
  }));
}

export function selectCurrentRelease(
  state: RepositoryDownloadModel
): RepositoryRelease | null {
  return (
    state.releases.find((release) => release.id === state.selectedReleaseId) ??
    null
  );
}

export function selectCurrentAsset(
  state: RepositoryDownloadModel
): RepositoryAsset | null {
  return (
    selectCurrentRelease(state)?.assets.find(
      (asset) => asset.id === state.selectedAssetId
    ) ?? null
  );
}

export function selectProxyPath(state: RepositoryDownloadModel): string | null {
  const asset = selectCurrentAsset(state);
  return asset ? `/api/ghproxy/${asset.downloadUrl}` : null;
}

export const useRepositoryDownloadModel = createRepositoryDownloadModel();
