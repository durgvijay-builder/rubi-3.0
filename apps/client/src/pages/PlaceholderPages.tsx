import React from 'react';
import { type ThemePreference, useTheme } from '../context/ThemeContext';
import { DataRegion } from '../components/DataRegion';

export function TasksPage(): React.JSX.Element {
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl sm:text-3xl text-ink">Tasks</h1>
      </div>

      <DataRegion
        state="empty"
        emptyTitle="No tasks yet"
        emptyDescription="Tasks, subtasks, deadlines, and time slots will load from PostgreSQL in M2."
      >
        <div />
      </DataRegion>
    </div>
  );
}

export function ModelsPage(): React.JSX.Element {
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl sm:text-3xl text-ink">Models</h1>
        <p className="text-sm text-muted">Speech to text and Task understanding providers.</p>
      </div>

      <div className="rubi-surface p-6 space-y-4">
        <div className="flex flex-wrap items-center gap-2 border-b border-hairline pb-4">
          <span className="px-3 py-1.5 rounded-lg bg-surface-strong text-accent text-sm font-medium">
            Speech to text
          </span>
          <span className="px-3 py-1.5 rounded-lg text-muted text-sm">
            Task understanding
          </span>
        </div>
        <p className="text-sm text-muted">
          Cloud and On this computer provider setup will be wired in M3.
        </p>
      </div>
    </div>
  );
}

export function SettingsPage(): React.JSX.Element {
  const { preference, setPreference } = useTheme();
  const options: Array<{ id: ThemePreference; label: string }> = [
    { id: 'light', label: 'Light' },
    { id: 'dark', label: 'Dark' },
    { id: 'system', label: 'System' }
  ];

  return (
    <div className="space-y-8 max-w-2xl">
      <h1 className="text-2xl sm:text-3xl text-ink">Settings</h1>

      {/* Appearance */}
      <section className="rubi-surface p-6 space-y-4">
        <div className="space-y-1">
          <h2 className="text-base text-ink">Appearance</h2>
        </div>

        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Appearance">
          {options.map((opt) => {
            const active = preference === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setPreference(opt.id)}
                className={`h-10 px-4 rounded-xl text-sm font-medium border whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-surface-strong text-accent border-accent'
                    : 'bg-surface text-body border-hairline-strong hover:bg-surface-muted'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Timezone & Dictionary Placeholders */}
      <section className="rubi-surface p-6 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-base text-ink">Timezone</h2>
          <span className="text-sm text-muted">Asia/Kolkata</span>
        </div>
        <div className="border-t border-hairline pt-4 flex items-center justify-between gap-4">
          <h2 className="text-base text-ink">Dictionary</h2>
          <span className="text-sm text-muted">0 entries</span>
        </div>
        <div className="border-t border-hairline pt-4 flex items-center justify-between gap-4">
          <h2 className="text-base text-ink">Take the tour</h2>
          <button type="button" disabled className="rubi-btn-secondary h-9 px-4 text-sm">
            Take the tour
          </button>
        </div>
      </section>
    </div>
  );
}
