import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';

describe('@rubi/server health endpoint', () => {
  it('starts app instance and responds on /api/health', async () => {
    const app = createApp();
    const server = app.listen(0);
    try {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const response = await fetch(`http://127.0.0.1:${port}/api/health`);
      expect(response.status).toBe(200);
      const body = (await response.json()) as { status: string; service: string; timezone: string };
      expect(body.status).toBe('ok');
      expect(body.service).toBe('rubi-3.0');
      expect(body.timezone).toBe('Asia/Kolkata');
    } finally {
      server.close();
    }
  });
});
