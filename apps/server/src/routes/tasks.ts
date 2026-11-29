import { Router } from 'express';
import {
  CreateTaskInputSchema,
  TaskPrioritySchema,
  UpdateTaskInputSchema
} from '@rubi/shared';
import { type TaskRepository } from '../db/repository.js';

export function createTasksRouter(repo: TaskRepository): Router {
  const router = Router();

  router.get('/tasks', async (req, res) => {
    try {
      const filterParam = typeof req.query.filter === 'string' ? req.query.filter : 'all';
      const filter =
        filterParam === 'today' || filterParam === 'upcoming' || filterParam === 'completed'
          ? filterParam
          : 'all';
      const priorityResult =
        typeof req.query.priority === 'string' && req.query.priority
          ? TaskPrioritySchema.safeParse(req.query.priority)
          : null;
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;

      const tasks = await repo.listTasks({
        filter,
        priority: priorityResult?.success ? priorityResult.data : undefined,
        q
      });
      res.json({ tasks });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.get('/tasks/summary', async (_req, res) => {
    try {
      const summary = await repo.getSummary();
      res.json(summary);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/tasks', async (req, res) => {
    const parsed = CreateTaskInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid task input' });
      return;
    }

    try {
      const task = await repo.createTask(parsed.data);
      await repo.addActivity({
        type: 'task_create',
        summary: `Added task: ${task.title}`
      });
      res.status(201).json({ task });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.patch('/tasks/:id', async (req, res) => {
    const parsed = UpdateTaskInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid task update' });
      return;
    }

    try {
      const task = await repo.updateTask(req.params.id, parsed.data);
      if (!task) {
        res.status(404).json({ error: 'Task not found' });
        return;
      }
      await repo.addActivity({
        type: 'task_update',
        summary: `Updated task: ${task.title}`
      });
      res.json({ task });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.delete('/tasks/:id', async (req, res) => {
    try {
      const existing = await repo.getTask(req.params.id);
      const deleted = await repo.deleteTask(req.params.id);
      if (!deleted) {
        res.status(404).json({ error: 'Task not found' });
        return;
      }
      if (existing) {
        await repo.addActivity({
          type: 'task_delete',
          summary: `Removed task: ${existing.title}`
        });
      }
      res.json({ deleted: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.get('/reminders', async (req, res) => {
    try {
      const onlyPending = req.query.pending === 'true';
      const reminders = await repo.listReminders(onlyPending);
      res.json({ reminders });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.patch('/reminders/:id/dismiss', async (req, res) => {
    try {
      const reminder = await repo.dismissReminder(req.params.id);
      if (!reminder) {
        res.status(404).json({ error: 'Reminder not found' });
        return;
      }
      res.json({ reminder });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.patch('/reminders/:id/fired', async (req, res) => {
    try {
      const reminder = await repo.markReminderFired(req.params.id);
      if (!reminder) {
        res.status(404).json({ error: 'Reminder not found' });
        return;
      }
      res.json({ reminder });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  return router;
}
