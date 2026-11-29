import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { InMemoryTaskRepository } from './db/repository.js';

describe('@rubi/server API (M0 + M2)', () => {
  it('responds on /api/health and serves tasks CRUD + summary', async () => {
    const taskRepo = new InMemoryTaskRepository();
    await taskRepo.init();
    const app = createApp({ taskRepo });
    const server = app.listen(0);
    try {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      const base = `http://127.0.0.1:${port}`;

      const health = await fetch(`${base}/api/health`).then((r) => r.json() as Promise<{ status: string; service: string }>);
      expect(health.status).toBe('ok');
      expect(health.service).toBe('rubi-3.0');

      const seeded = await fetch(`${base}/api/tasks`).then((r) => r.json() as Promise<{ tasks: Array<{ title: string }> }>);
      expect(seeded.tasks.length).toBe(4);
      expect(seeded.tasks.some((t) => t.title === 'Maths for ML assignment')).toBe(true);

      const createdRes = await fetch(`${base}/api/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Lab record final review',
          priority: 'high',
          effortMinutes: 45,
          timeSlot: 'Evening'
        })
      });
      expect(createdRes.status).toBe(201);
      const created = (await createdRes.json()) as { task: { id: string; title: string } };
      expect(created.task.title).toBe('Lab record final review');

      const summary = await fetch(`${base}/api/tasks/summary`).then(
        (r) => r.json() as Promise<{ totalTasks: number; totalMinutes: number }>
      );
      expect(summary.totalTasks).toBe(5);
      expect(summary.totalMinutes).toBeGreaterThan(300);

      const delRes = await fetch(`${base}/api/tasks/${created.task.id}`, { method: 'DELETE' });
      expect(delRes.status).toBe(200);
    } finally {
      server.close();
    }
  });
});
