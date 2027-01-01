import { describe, expect, it, vi } from 'vitest';
import app from '../api';
import apiRouter from './route';

describe('API health route', () => {
  it('returns a JSON ping response through the Worker entry point', async () => {
    const response = await app.request('/api/ping');

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('application/json');
    expect(await response.json()).toMatchObject({
      message: 'pong',
      timestamp: expect.any(String)
    });
  });
});

describe('retired GitHub query routes', () => {
  it.each(['/repos/owner/repo/releases', '/download/github.com/owner/repo'])(
    'does not expose %s',
    async (path) => {
      const response = await apiRouter.request(path);

      expect(response.status).toBe(404);
    }
  );
});

describe('cross-origin downloads', () => {
  it('handles supported download preflight locally', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    try {
      const response = await app.request(
        '/api/ghproxy/https://github.com/owner/repo/releases/download/v1/asset.zip',
        {
          method: 'OPTIONS',
          headers: {
            Origin: 'https://frontend.example',
            'Access-Control-Request-Method': 'GET',
            'Access-Control-Request-Headers': 'range,if-range'
          }
        }
      );

      expect(response.status).toBe(204);
      expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
      expect(response.headers.get('Access-Control-Allow-Methods')).toBe(
        'GET,POST,HEAD,OPTIONS'
      );
      expect(response.headers.get('Access-Control-Allow-Headers')).toContain(
        'If-Range'
      );
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
