import { Router } from 'express';
import { z } from 'zod';
import {
  annotateConflicts,
  ProposedChangeSchema,
  validateBatchDependencies
} from '@rubi/shared';
import { type TaskRepository } from '../db/repository.js';

const ScheduleCheckSchema = z.object({
  changes: z.array(ProposedChangeSchema)
});

export function createScheduleRouter(taskRepo: TaskRepository): Router {
  const router = Router();

  router.post('/schedule/check', async (req, res) => {
    const parsed = ScheduleCheckSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid schedule check payload' });
      return;
    }

    const existingTasks = await taskRepo.listTasks({ filter: 'all' });
    const annotated = annotateConflicts(parsed.data.changes, existingTasks, new Date());
    const cycleCheck = validateBatchDependencies(existingTasks, annotated.changes);
    const nonDelete = annotated.changes.filter((c) => c.action !== 'delete');
    const totalMinutes = nonDelete.reduce((sum, c) => sum + (c.effortMinutes ?? 0), 0);

    res.json({
      changes: annotated.changes,
      summary: {
        totalTasks: annotated.changes.length,
        totalMinutes,
        conflictCount: annotated.conflictCount
      },
      cycleCheck
    });
  });

  return router;
}
