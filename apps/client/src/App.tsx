import React from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { Toaster } from 'sonner';
import { ThemeProvider } from './context/ThemeContext';
import { useRoute } from './hooks/useRoute';
import { AppShell } from './components/AppShell';
import { HomePage } from './pages/HomePage';
import { TasksPage } from './pages/TasksPage';
import { ModelsPage } from './pages/ModelsPage';
import { SettingsPage } from './pages/PlaceholderPages';
import { useReminderPoller } from './hooks/useReminderPoller';

function RoutedApp(): React.JSX.Element {
  const { route, navigate } = useRoute();
  useReminderPoller();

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
          {route === 'settings' && <SettingsPage />}
        </motion.div>
      </AnimatePresence>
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
