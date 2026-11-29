import React, { useEffect, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { Toaster } from 'sonner';
import { ThemeProvider } from './context/ThemeContext';
import { useRoute } from './hooks/useRoute';
import { AppShell } from './components/AppShell';
import { HomePage } from './pages/HomePage';
import { TasksPage } from './pages/TasksPage';
import { ModelsPage } from './pages/ModelsPage';
import { SettingsPage } from './pages/SettingsPage';
import { GuidedTour } from './components/GuidedTour';
import { useReminderPoller } from './hooks/useReminderPoller';
import { fetchSettings, updateSettings } from './lib/api';

const TOUR_STORAGE_KEY = 'rubi-tour-done';

function RoutedApp(): React.JSX.Element {
  const { route, navigate } = useRoute();
  const [tourOpen, setTourOpen] = useState(false);

  useReminderPoller();

  // Offer guided tour once on first launch
  useEffect(() => {
    const localDone = (() => {
      try {
        return window.localStorage.getItem(TOUR_STORAGE_KEY) === '1';
      } catch {
        return false;
      }
    })();
    if (localDone) return;

    fetchSettings()
      .then((s) => {
        if (!s.tourCompleted) {
          setTourOpen(true);
        } else {
          try {
            window.localStorage.setItem(TOUR_STORAGE_KEY, '1');
          } catch {
            // ignore
          }
        }
      })
      .catch(() => {
        // ignore
      });
  }, []);

  const handleFinishTour = (): void => {
    setTourOpen(false);
    try {
      window.localStorage.setItem(TOUR_STORAGE_KEY, '1');
    } catch {
      // ignore
    }
    void updateSettings({ tourCompleted: true }).catch(() => {});
  };

  return (
    <AppShell route={route} onNavigate={navigate}>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={route}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          className="flex-1 flex flex-col"
        >
          {route === 'home' && <HomePage onNavigate={navigate} />}
          {route === 'tasks' && <TasksPage />}
          {route === 'models' && <ModelsPage />}
          {route === 'settings' && <SettingsPage onStartTour={() => setTourOpen(true)} />}
        </motion.div>
      </AnimatePresence>

      <GuidedTour open={tourOpen} onNavigate={navigate} onFinish={handleFinishTour} />
    </AppShell>
  );
}

export function App(): React.JSX.Element {
  return (
    <ThemeProvider>
      <MotionConfig reducedMotion="user">
        <RoutedApp />
        <Toaster position="bottom-right" />
      </MotionConfig>
    </ThemeProvider>
  );
}
