import React, { useCallback, useEffect, useState } from 'react';
import { Bell, Compass, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  LANGUAGE_OPTIONS,
  type DictionaryEntryDto,
  type LanguagePreference,
  type UserSettingsDto
} from '@rubi/shared';
import { type ThemePreference, useTheme } from '../context/ThemeContext';
import {
  addDictionaryEntry,
  deleteDictionaryEntry,
  fetchDictionary,
  fetchSettings,
  updateSettings
} from '../lib/api';
import { DataRegion, type RegionState } from '../components/DataRegion';

interface SettingsPageProps {
  onStartTour: () => void;
}

const TIMEZONES = [
  'Asia/Kolkata',
  'Asia/Dubai',
  'Asia/Singapore',
  'Europe/London',
  'America/New_York',
  'America/Los_Angeles',
  'UTC'
];

const REMINDER_OFFSETS = [
  { value: 0, label: 'At time of task' },
  { value: 15, label: '15 minutes before' },
  { value: 30, label: '30 minutes before' },
  { value: 60, label: '1 hour before' },
  { value: 120, label: '2 hours before' }
];

export function SettingsPage({ onStartTour }: SettingsPageProps): React.JSX.Element {
  const { preference, setPreference } = useTheme();
  const [settings, setSettings] = useState<UserSettingsDto | null>(null);
  const [dictionary, setDictionary] = useState<DictionaryEntryDto[]>([]);
  const [regionState, setRegionState] = useState<RegionState>('loading');
  const [errorMsg, setErrorMsg] = useState('');

  const [spokenInput, setSpokenInput] = useState('');
  const [replacementInput, setReplacementInput] = useState('');
  const [addingWord, setAddingWord] = useState(false);
  const [notifPermission, setNotifPermission] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'unsupported'
  );

  const loadAll = useCallback(async () => {
    setRegionState('loading');
    setErrorMsg('');
    try {
      const [s, d] = await Promise.all([fetchSettings(), fetchDictionary()]);
      setSettings(s);
      setDictionary(d);
      setRegionState('full');
    } catch (err) {
      setErrorMsg((err as Error).message);
      setRegionState('error');
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleThemeChange = async (next: ThemePreference): Promise<void> => {
    setPreference(next);
    try {
      const updated = await updateSettings({ theme: next });
      setSettings(updated);
    } catch {
      // Local theme still applies immediately
    }
  };

  const handleSettingPatch = async (patch: Partial<UserSettingsDto>): Promise<void> => {
    try {
      const updated = await updateSettings(patch);
      setSettings(updated);
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleAddDictionary = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!spokenInput.trim() || !replacementInput.trim()) return;
    setAddingWord(true);
    try {
      await addDictionaryEntry(spokenInput.trim(), replacementInput.trim());
      setSpokenInput('');
      setReplacementInput('');
      const refreshed = await fetchDictionary();
      setDictionary(refreshed);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setAddingWord(false);
    }
  };

  const handleDeleteDictionary = async (id: string): Promise<void> => {
    try {
      await deleteDictionaryEntry(id);
      setDictionary((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleEnableNotifications = async (): Promise<void> => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    const res = await Notification.requestPermission();
    setNotifPermission(res);
  };

  const themeOptions: Array<{ id: ThemePreference; label: string }> = [
    { id: 'light', label: 'Light' },
    { id: 'dark', label: 'Dark' },
    { id: 'system', label: 'System' }
  ];

  return (
    <div className="space-y-8 max-w-2xl">
      <div className="space-y-1">
        <h1 className="text-token-2xl sm:text-token-3xl text-ink">Settings</h1>
      </div>

      <DataRegion
        state={regionState}
        emptyTitle="Settings unavailable"
        errorMessage={errorMsg}
        onRetry={() => void loadAll()}
      >
        <div className="space-y-6">
          {/* Appearance */}
          <section className="rubi-surface p-6 space-y-4" data-tour="settings-appearance">
            <h2 className="text-token-base text-ink">Appearance</h2>
            <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Appearance">
              {themeOptions.map((opt) => {
                const active = preference === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => void handleThemeChange(opt.id)}
                    className={`h-control-md px-4 rounded-token-md text-token-sm font-medium border whitespace-nowrap transition-colors ${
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

          {/* Language, Timezone & Reminder Defaults */}
          <section className="rubi-surface p-6 space-y-5" data-tour="settings-language">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="settings-language" className="text-token-sm text-ink block">
                  Language
                </label>
                <select
                  id="settings-language"
                  value={settings?.language ?? 'hinglish'}
                  onChange={(e) =>
                    void handleSettingPatch({ language: e.target.value as LanguagePreference })
                  }
                  className="rubi-input h-control-md w-full px-3 text-token-sm"
                >
                  {LANGUAGE_OPTIONS.map((lang) => (
                    <option key={lang.id} value={lang.id}>
                      {lang.id === 'hinglish' ? 'Hinglish (recommended)' : lang.label}
                    </option>
                  ))}
                </select>
                <p className="text-token-xs text-muted" id="settings-language-help">
                  {(settings?.language ?? 'hinglish') === 'hinglish'
                    ? 'Speak Hindi and English mixed; text comes out in Roman letters (kal 5 baje gym).'
                    : (settings?.language ?? 'hinglish') === 'hindi'
                      ? 'Text comes out in Devanagari; R.U.B.I. converts it before reading.'
                      : 'English.'}
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="settings-timezone" className="text-token-sm text-ink block">
                  Timezone
                </label>
                <select
                  id="settings-timezone"
                  value={settings?.timezone ?? 'Asia/Kolkata'}
                  onChange={(e) => void handleSettingPatch({ timezone: e.target.value })}
                  className="rubi-input h-control-md w-full px-3 text-token-sm"
                >
                  {TIMEZONES.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="border-t border-hairline pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1.5 flex-1">
                <label htmlFor="settings-reminder-offset" className="text-token-sm text-ink block">
                  Default reminder
                </label>
                <select
                  id="settings-reminder-offset"
                  value={settings?.defaultReminderOffsetMinutes ?? 30}
                  onChange={(e) =>
                    void handleSettingPatch({
                      defaultReminderOffsetMinutes: Number(e.target.value)
                    })
                  }
                  className="rubi-input h-control-md w-full sm:w-60 px-3 text-token-sm"
                >
                  {REMINDER_OFFSETS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {notifPermission !== 'unsupported' && (
                <div className="self-start sm:self-end">
                  <button
                    type="button"
                    disabled={notifPermission === 'granted'}
                    onClick={() => void handleEnableNotifications()}
                    className="rubi-btn-secondary h-control-md px-4 text-token-sm inline-flex items-center gap-2"
                  >
                    <Bell className="w-4 h-4" aria-hidden={true} />
                    <span>
                      {notifPermission === 'granted' ? 'Notifications enabled' : 'Enable notifications'}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </section>

          {/* Custom Dictionary */}
          <section className="rubi-surface p-6 space-y-4" data-tour="settings-dictionary">
            <div className="space-y-1">
              <h2 className="text-token-base text-ink">Dictionary</h2>
              <p className="text-token-xs text-muted">
                Custom words such as subject names are normalized automatically after speech to text.
              </p>
            </div>

            <form onSubmit={(e) => void handleAddDictionary(e)} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <input
                type="text"
                value={spokenInput}
                onChange={(e) => setSpokenInput(e.target.value)}
                placeholder="Spoken word (e.g. dsa)"
                aria-label="Spoken word"
                className="rubi-input h-control-md sm:col-span-5 px-3 text-token-sm"
              />
              <input
                type="text"
                value={replacementInput}
                onChange={(e) => setReplacementInput(e.target.value)}
                placeholder="Replacement (e.g. DSA)"
                aria-label="Replacement word"
                className="rubi-input h-control-md sm:col-span-5 px-3 text-token-sm"
              />
              <button
                type="submit"
                disabled={addingWord || !spokenInput.trim() || !replacementInput.trim()}
                className="rubi-btn-primary h-control-md sm:col-span-2 inline-flex items-center justify-center gap-1 text-token-sm"
              >
                <Plus className="w-4 h-4" aria-hidden={true} />
                <span>Add</span>
              </button>
            </form>

            {dictionary.length > 0 ? (
              <ul className="divide-y divide-hairline border-t border-hairline">
                {dictionary.map((entry) => (
                  <li key={entry.id} className="py-2.5 flex items-center justify-between gap-3 text-token-sm">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-muted">{entry.spoken}</span>
                      <span className="text-muted" aria-hidden="true">
                        =
                      </span>
                      <span className="text-ink font-medium">{entry.replacement}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteDictionary(entry.id)}
                      aria-label={`Remove ${entry.spoken}`}
                      className="h-8 w-8 inline-flex items-center justify-center rounded-token-sm text-muted hover:text-error hover:bg-surface-strong"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden={true} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-token-xs text-muted">No custom dictionary entries yet.</p>
            )}
          </section>

          {/* Guided Tour */}
          <section
            className="rubi-surface p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            data-tour="settings-tour"
          >
            <div className="space-y-1">
              <h2 className="text-token-base text-ink">Take the tour</h2>
              <p className="text-token-xs text-muted">
                Walk through Home, Tasks, Models (speech and decision making), and Settings in detail.
              </p>
            </div>
            <button
              type="button"
              onClick={onStartTour}
              className="rubi-btn-primary h-control-md px-4 text-token-sm inline-flex items-center gap-2 self-start sm:self-auto"
            >
              <Compass className="w-4 h-4" aria-hidden={true} />
              <span>Take the tour</span>
            </button>
          </section>
        </div>
      </DataRegion>
    </div>
  );
}
