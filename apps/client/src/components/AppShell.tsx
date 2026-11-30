import React, { useEffect, useState } from 'react';
import { CheckSquare, Cpu, Home, Menu, Monitor, Moon, Settings, Sun, X, type LucideIcon } from 'lucide-react';
import { type AppRoute } from '../hooks/useRoute';
import { type ThemePreference, useTheme } from '../context/ThemeContext';

interface AppShellProps {
  route: AppRoute;
  onNavigate: (next: AppRoute) => void;
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{
  id: AppRoute;
  label: string;
  icon: LucideIcon;
}> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'tasks', label: 'Tasks', icon: CheckSquare },
  { id: 'models', label: 'Models', icon: Cpu },
  { id: 'settings', label: 'Settings', icon: Settings }
];

const THEME_OPTIONS: Array<{
  id: ThemePreference;
  label: string;
  icon: LucideIcon;
}> = [
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'dark', label: 'Dark', icon: Moon },
  { id: 'system', label: 'System', icon: Monitor }
];

function BrandMark(): React.JSX.Element {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect x="2" y="2" width="20" height="20" rx="6" stroke="currentColor" strokeWidth="1.75" />
      <path
        d="M8 14V10M12 16V8M16 13V11"
        stroke="var(--accent)"
        strokeWidth="1.85"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function AppShell({ route, onNavigate, children }: AppShellProps): React.JSX.Element {
  const { preference, setPreference } = useTheme();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && mobileMenuOpen) {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileMenuOpen]);

  const handleNavClick = (next: AppRoute): void => {
    onNavigate(next);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-dvh bg-canvas-soft text-body flex flex-col lg:flex-row">
      {/* Mobile Header */}
      <header className="lg:hidden flex items-center justify-between px-4 h-14 border-b border-hairline bg-canvas-soft sticky top-0 z-30">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            handleNavClick('home');
          }}
          className="flex items-center gap-2.5 text-ink font-medium tracking-tight"
        >
          <BrandMark />
          <span className="text-base">R.U.B.I.</span>
        </a>
        <button
          type="button"
          onClick={() => setMobileMenuOpen((prev) => !prev)}
          aria-expanded={mobileMenuOpen}
          aria-controls="mobile-navigation"
          aria-label={mobileMenuOpen ? 'Close navigation' : 'Open navigation'}
          className="h-10 w-10 inline-flex items-center justify-center rounded-lg text-ink hover:bg-surface-strong transition-colors"
        >
          {mobileMenuOpen ? <X className="w-5 h-5" aria-hidden={true} /> : <Menu className="w-5 h-5" aria-hidden={true} />}
        </button>
      </header>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div id="mobile-navigation" className="lg:hidden border-b border-hairline bg-canvas-soft px-4 py-3 space-y-3">
          <nav aria-label="Mobile navigation" className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = route === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-tour={`nav-${item.id}`}
                  onClick={() => handleNavClick(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`w-full h-11 px-3 rounded-xl flex items-center gap-3 text-sm whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-surface text-accent border border-hairline shadow-card'
                      : 'text-body hover:bg-surface-strong hover:text-ink border border-transparent'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden={true} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="pt-2 border-t border-hairline">
            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-surface-strong" role="radiogroup" aria-label="Appearance">
              {THEME_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const selected = preference === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setPreference(opt.id)}
                    className={`h-9 rounded-lg inline-flex items-center justify-center gap-1.5 text-xs whitespace-nowrap transition-colors ${
                      selected
                        ? 'bg-surface text-accent shadow-card'
                        : 'text-muted hover:text-ink'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden={true} />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Desktop Left Sidebar on canvas-soft */}
      <aside className="hidden lg:flex lg:w-sidebar lg:shrink-0 flex-col justify-between p-token-4 sticky top-0 h-dvh">
        <div className="space-y-6">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              handleNavClick('home');
            }}
            className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-ink"
          >
            <BrandMark />
            <span className="text-base font-medium tracking-tight">R.U.B.I.</span>
          </a>

          <nav aria-label="Main navigation" className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = route === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-tour={`nav-${item.id}`}
                  onClick={() => handleNavClick(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`w-full h-10 px-3 rounded-xl flex items-center gap-3 text-sm whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-surface text-accent border border-hairline shadow-card'
                      : 'text-body hover:bg-surface-strong hover:text-ink border border-transparent'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden={true} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-2">
          <div
            className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-surface-strong border border-hairline"
            role="radiogroup"
            aria-label="Appearance"
          >
            {THEME_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const selected = preference === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setPreference(opt.id)}
                  className={`h-8 rounded-lg inline-flex items-center justify-center gap-1 text-xs whitespace-nowrap transition-colors ${
                    selected
                      ? 'bg-surface text-accent shadow-card'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden={true} />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </aside>

      {/* Floating Content Sheet on canvas */}
      <div className="flex-1 min-w-0 p-2 sm:p-3 lg:p-4 flex flex-col">
        <main className="flex-1 bg-canvas border border-hairline rounded-token-sheet shadow-card flex flex-col">
          <div className="w-full max-w-content mx-auto px-5 sm:px-8 lg:px-10 py-6 sm:py-8 lg:py-10 flex-1 flex flex-col">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
