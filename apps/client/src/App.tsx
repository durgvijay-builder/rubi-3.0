import React, { useEffect, useState } from 'react';
import { CheckSquare, Cpu, Home, Mic, Settings } from 'lucide-react';
import { MISSING_KEY_MESSAGE } from '@rubi/shared';

type NavTab = 'home' | 'tasks' | 'models' | 'settings';

export function App(): React.JSX.Element {
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [healthStatus, setHealthStatus] = useState<string>('Checking...');
  const [showKeyBanner, setShowKeyBanner] = useState<boolean>(false);

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((data: { status?: string; timezone?: string }) => {
        setHealthStatus(data.status === 'ok' ? `Ready (${data.timezone || 'Asia/Kolkata'})` : 'Offline');
      })
      .catch(() => setHealthStatus('Local shell ready'));
  }, []);

  const navItems: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'tasks', label: 'Tasks', icon: CheckSquare },
    { id: 'models', label: 'Models', icon: Cpu },
    { id: 'settings', label: 'Settings', icon: Settings }
  ];

  return (
    <div className="min-h-screen flex bg-canvas-soft text-body">
      {/* Left Sidebar on canvas-soft */}
      <aside className="w-60 shrink-0 flex flex-col justify-between p-4 select-none">
        <div>
          <div className="px-3 py-2 mb-6 flex items-center justify-between">
            <div>
              <span className="text-lg font-semibold tracking-tight text-ink">R.U.B.I.</span>
              <p className="text-xs text-muted">Voice-first smart backlog</p>
            </div>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-surface-strong text-muted border border-hairline">
              v3.0
            </span>
          </div>

          <nav className="space-y-1" aria-label="Main Navigation">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-surface text-accent border border-hairline shadow-sm'
                      : 'text-body hover:bg-surface-strong/70 hover:text-ink'
                  }`}
                >
                  <Icon className={`w-4 h-4 ${isActive ? 'text-accent' : 'text-muted'}`} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="px-3 py-2.5 rounded-xl bg-surface/60 border border-hairline text-xs text-muted">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-accent-fill" />
            <span>{healthStatus}</span>
          </div>
          <p className="mt-1 text-[11px]">Speech-to-text only · No TTS</p>
        </div>
      </aside>

      {/* Floating Content Sheet on canvas */}
      <main className="flex-1 p-3 md:p-4 flex flex-col">
        <div className="flex-1 bg-canvas rounded-2xl border border-hairline p-6 md:p-10 flex flex-col justify-between">
          {activeTab === 'home' && (
            <div className="max-w-3xl mx-auto w-full space-y-8">
              <header className="space-y-2">
                <p className="text-xs uppercase tracking-wider text-accent font-medium">
                  Milestone M0 · Shell Placeholder
                </p>
                <h1 className="hero-serif text-4xl md:text-5xl text-ink">
                  Speak in English, Hindi, or Hinglish. Review before saving.
                </h1>
                <p className="text-sm text-muted max-w-xl">
                  Tap the microphone to capture tasks, deadlines, and reschedules naturally. R.U.B.I. never speaks back
                  and never saves anything without your explicit approval.
                </p>
              </header>

              {/* Placeholder Mic Card */}
              <section className="rubi-card rounded-2xl p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <h2 className="text-base font-medium text-ink">Voice Capture Ready</h2>
                  <p className="text-xs text-muted">
                    Try saying: &ldquo;Kal subah 9 baje DBMS assignment submit karna hai, 2 ghante lagenge&rdquo;
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowKeyBanner(true)}
                  className="inline-flex items-center gap-2.5 px-5 py-3 rounded-xl bg-ink text-surface text-sm font-medium hover:opacity-95 transition-opacity"
                >
                  <Mic className="w-4 h-4" />
                  <span>Tap to speak</span>
                </button>
              </section>

              {showKeyBanner && (
                <div
                  role="alert"
                  className="rubi-card rounded-xl p-4 border-hairline-strong flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3"
                >
                  <p className="text-sm font-medium text-error">{MISSING_KEY_MESSAGE}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setShowKeyBanner(false);
                      setActiveTab('models');
                    }}
                    className="px-3.5 py-1.5 rounded-lg bg-ink text-surface text-xs font-medium"
                  >
                    Open Models
                  </button>
                </div>
              )}

              {/* Summary Metric Placeholders */}
              <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="rubi-card rounded-xl p-4">
                  <p className="text-xs text-muted">Today&apos;s Tasks</p>
                  <p className="text-2xl font-semibold text-ink mt-1">0 tasks</p>
                </div>
                <div className="rubi-card rounded-xl p-4">
                  <p className="text-xs text-muted">Total Estimated Time</p>
                  <p className="text-2xl font-semibold text-ink mt-1">0h 00m</p>
                </div>
                <div className="rubi-card rounded-xl p-4">
                  <p className="text-xs text-muted">Upcoming Reminders</p>
                  <p className="text-2xl font-semibold text-ink mt-1">None</p>
                </div>
              </section>
            </div>
          )}

          {activeTab !== 'home' && (
            <div className="max-w-3xl mx-auto w-full space-y-4">
              <h1 className="hero-serif text-4xl text-ink capitalize">{activeTab}</h1>
              <div className="rubi-card rounded-xl p-6 text-sm text-muted">
                The <span className="text-ink font-medium capitalize">{activeTab}</span> view is scaffolded in M0 and
                will be populated in upcoming milestones.
              </div>
            </div>
          )}

          <footer className="max-w-3xl mx-auto w-full pt-8 border-t border-hairline flex items-center justify-between text-xs text-muted">
            <span>R.U.B.I. · Build for Bharat Round 2</span>
            <span>Timezone: Asia/Kolkata</span>
          </footer>
        </div>
      </main>
    </div>
  );
}
