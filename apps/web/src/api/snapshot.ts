export interface SnapshotCapture {
  runId: string;
  campaignId: string;
  receiptId: string;
  evidenceSha256: string;
  sourceCommit: string;
  combinedBranchCommit: string;
  capturedAt: string;
}

export interface SnapshotResponse {
  status: number;
  contentType: string;
  bodyFile: string;
}

export interface SnapshotManifest {
  capture: SnapshotCapture;
  responses: Record<string, SnapshotResponse>;
}

export function installSnapshotFetch(manifest: SnapshotManifest): () => void {
  const originalFetch = window.fetch.bind(window);
  const fetchProperty = window.fetch;

  window.fetch = async (input, init) => {
    const inputUrl = input instanceof Request ? input.url : input.toString();
    const url = new URL(inputUrl, window.location.href);
    if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) {
      return originalFetch(input, init);
    }

    const method = (
      init?.method ?? (input instanceof Request ? input.method : 'GET')
    ).toUpperCase();
    if (method !== 'GET') {
      return new Response(JSON.stringify({ error: 'read_only_snapshot' }), {
        status: 405,
        headers: { 'content-type': 'application/json' },
      });
    }

    const response = manifest.responses[url.pathname + url.search];
    if (!response) {
      return new Response(JSON.stringify({ error: 'not_in_snapshot' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    }

    const storedBody = await originalFetch(`/snapshot/${response.bodyFile}`);
    if (!storedBody.ok) {
      throw new Error(`Snapshot body ${response.bodyFile} could not be loaded.`);
    }

    return new Response(
      [204, 205, 304].includes(response.status) ? null : await storedBody.arrayBuffer(),
      {
        status: response.status,
        headers: { 'content-type': response.contentType },
      }
    );
  };

  return () => {
    window.fetch = fetchProperty;
  };
}
