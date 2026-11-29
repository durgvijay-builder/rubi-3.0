import { useEffect } from 'react';
import { toast } from 'sonner';
import { fetchPendingReminders, markReminderFired } from '../lib/api';

/**
 * Polls pending reminders while the app is open.
 * Fires in-app Sonner toast and Browser Notification API (NO text-to-speech).
 */
export function useReminderPoller(): void {
  useEffect(() => {
    let active = true;

    const checkReminders = async (): Promise<void> => {
      try {
        const reminders = await fetchPendingReminders();
        if (!active) return;
        const nowMs = Date.now();
        for (const rem of reminders) {
          if (rem.fired || rem.dismissed) continue;
          const dueMs = new Date(rem.remindAt).getTime();
          if (!Number.isNaN(dueMs) && dueMs <= nowMs) {
            toast(`Reminder: ${rem.message}`);
            if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
              new Notification('R.U.B.I. Reminder', { body: rem.message });
            }
            await markReminderFired(rem.id).catch(() => {});
          }
        }
      } catch {
        // Ignore transient polling failures
      }
    };

    void checkReminders();
    const interval = window.setInterval(() => {
      void checkReminders();
    }, 30_000);

    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, []);
}
