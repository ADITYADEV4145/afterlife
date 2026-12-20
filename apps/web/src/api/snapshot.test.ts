import { afterEach, describe, expect, it, vi } from 'vitest';
import { installSnapshotFetch, type SnapshotManifest } from './snapshot';

const origin = 'http://snapshot.test';

function makeManifest(responses: SnapshotManifest['responses']): SnapshotManifest {
  return {
    capture: {
      runId: 'run-id',
      campaignId: 'campaign-id',
      receiptId: 'receipt-id',
      evidenceSha256: 'evidence-sha',
      sourceCommit: '40e1f6e',
      combinedBranchCommit: 'combined-sha',
      capturedAt: '2026-12-20T12:00:00.000Z',
    },
    responses,
  };
}

function installTestWindow() {
  const originalFetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : input.toString();
    if (url === '/snapshot/body-hash') {
      return new Response('stored response body');
    }
    return new Response(`passed through: ${url}`);
  });
  const testWindow = {
    location: { href: `${origin}/`, origin },
    fetch: originalFetch,
  } as unknown as Window;
  vi.stubGlobal('window', testWindow);
  return { originalFetch, testWindow };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('installSnapshotFetch', () => {
  it('returns the stored status, content type and body for a GET hit', async () => {
    const { originalFetch, testWindow } = installTestWindow();
    installSnapshotFetch(
      makeManifest({
        '/api/v1/runs?cursor=next': {
          status: 206,
          contentType: 'application/json; charset=utf-8',
          bodyFile: 'body-hash',
        },
      })
    );

    const response = await testWindow.fetch('/api/v1/runs?cursor=next');

    expect(response.status).toBe(206);
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(await response.text()).toBe('stored response body');
    expect(originalFetch).toHaveBeenCalledWith('/snapshot/body-hash');
  });

  it('returns a JSON 404 for a GET miss', async () => {
    const { originalFetch, testWindow } = installTestWindow();
    installSnapshotFetch(makeManifest({}));

    const response = await testWindow.fetch('/api/v1/missing');

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: 'not_in_snapshot' });
    expect(originalFetch).not.toHaveBeenCalled();
  });

  it('returns a JSON 405 for every non-GET API request', async () => {
    const { originalFetch, testWindow } = installTestWindow();
    installSnapshotFetch(makeManifest({}));

    const response = await testWindow.fetch('/api/v1/runs', { method: 'POST' });

    expect(response.status).toBe(405);
    expect(await response.json()).toEqual({ error: 'read_only_snapshot' });
    expect(originalFetch).not.toHaveBeenCalled();
  });

  it('passes non-API and cross-origin requests through unchanged', async () => {
    const { originalFetch, testWindow } = installTestWindow();
    installSnapshotFetch(makeManifest({}));

    await testWindow.fetch('/assets/app.js');
    await testWindow.fetch('https://api.example.test/api/v1/runs');

    expect(originalFetch).toHaveBeenNthCalledWith(1, '/assets/app.js', undefined);
    expect(originalFetch).toHaveBeenNthCalledWith(
      2,
      'https://api.example.test/api/v1/runs',
      undefined
    );
  });
});
