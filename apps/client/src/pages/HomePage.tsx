import React, { useEffect, useState } from 'react';
import { Mic, Square } from 'lucide-react';
import { MISSING_KEY_MESSAGE } from '@rubi/shared';
import { type AppRoute } from '../hooks/useRoute';
import { DataRegion } from '../components/DataRegion';

interface HomePageProps {
  onNavigate: (next: AppRoute) => void;
}

type MicUiState = 'ready' | 'listening';

export function HomePage({ onNavigate }: HomePageProps): React.JSX.Element {
  const [micState, setMicState] = useState<MicUiState>('ready');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [showKeyAlert, setShowKeyAlert] = useState(false);

  useEffect(() => {
    if (micState !== 'listening') {
      setElapsedSeconds(0);
      return;
    }
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [micState]);

  const handleMicToggle = (): void => {
    if (micState === 'ready') {
      setShowKeyAlert(true);
      setMicState('listening');
    } else {
      setMicState('ready');
    }
  };

  const formattedElapsed = `${String(Math.floor(elapsedSeconds / 60)).padStart(2, '0')}:${String(
    elapsedSeconds % 60
  ).padStart(2, '0')}`;

  return (
    <div className="space-y-8 flex-1 flex flex-col">
      {/* Editorial Feature Banner (Single Instrument Serif headline) */}
      <section className="space-y-5">
        <div className="space-y-2 max-w-2xl">
          <h1 className="banner-serif text-4xl sm:text-5xl text-ink">
            Speak your tasks. Review before saving.
          </h1>
          <p className="text-sm sm:text-base text-muted">
            English, Hindi, and Hinglish speech to text. Nothing saves without approval.
          </p>
        </div>

        {/* Voice Capture Bar */}
        <div className="rubi-surface p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
          <div className="flex items-center gap-4 min-w-0">
            <div className="relative flex items-center justify-center shrink-0">
              {micState === 'listening' && (
                <span
                  aria-hidden="true"
                  className="mic-breathe-ring absolute inset-0 rounded-full border-2 border-accent"
                />
              )}
              <button
                type="button"
                onClick={handleMicToggle}
                aria-label={micState === 'listening' ? 'Stop' : 'Ready'}
                className="rubi-btn-primary relative z-10 h-12 w-12 rounded-full inline-flex items-center justify-center"
              >
                {micState === 'listening' ? (
                  <Square className="w-4 h-4 fill-current" aria-hidden={true} />
                ) : (
                  <Mic className="w-5 h-5" aria-hidden={true} />
                )}
              </button>
            </div>

            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-3">
                <span className="text-sm font-medium text-ink">
                  {micState === 'listening' ? 'Listening…' : 'Ready'}
                </span>
                {micState === 'listening' && (
                  <span className="text-xs text-accent tabular-nums">{formattedElapsed}</span>
                )}
              </div>
              <p className="text-xs text-muted truncate">
                Aaj dost ka birthday hai, non-urgent tasks kal pe shift kar do.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {micState === 'listening' ? (
              <button
                type="button"
                onClick={() => setMicState('ready')}
                className="rubi-btn-secondary h-10 px-4 text-sm"
              >
                Stop
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onNavigate('models')}
                className="rubi-btn-secondary h-10 px-4 text-sm"
              >
                Open Models
              </button>
            )}
          </div>
        </div>

        {/* Rule 3 Missing Key Alert */}
        {showKeyAlert && (
          <div
            role="alert"
            className="rubi-surface p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-hairline-strong"
          >
            <p className="text-sm font-medium text-error">{MISSING_KEY_MESSAGE}</p>
            <button
              type="button"
              onClick={() => {
                setShowKeyAlert(false);
                setMicState('ready');
                onNavigate('models');
              }}
              className="rubi-btn-primary h-9 px-4 text-sm self-start sm:self-auto"
            >
              Open Models
            </button>
          </div>
        )}
      </section>

      {/* Summary Figures (Tabular numerals, no icon tiles or gradients) */}
      <section aria-label="Today summary" className="grid grid-cols-2 sm:grid-cols-4 gap-4 border-y border-hairline py-5">
        <div className="space-y-1">
          <p className="text-xs text-muted">Total tasks</p>
          <p className="text-2xl font-medium text-ink tabular-nums">0</p>
        </div>
        <div className="space-y-1">
          <p className="text-xs text-muted">Total time</p>
          <p className="text-2xl font-medium text-ink tabular-nums">0h 00m</p>
        </div>
        <div className="space-y-1">
          <p className="text-xs text-muted">Speech to text</p>
          <p className="text-sm font-medium text-ink pt-1.5">Needs key</p>
        </div>
        <div className="space-y-1">
          <p className="text-xs text-muted">Timezone</p>
          <p className="text-sm font-medium text-ink pt-1.5">Asia/Kolkata</p>
        </div>
      </section>

      {/* Four-state Tasks Region Preview */}
      <section className="space-y-3 flex-1">
        <div className="flex items-center justify-between">
          <h2 className="text-lg text-ink">Tasks</h2>
          <button
            type="button"
            onClick={() => onNavigate('tasks')}
            className="text-sm text-accent hover:text-accent-strong transition-colors whitespace-nowrap"
          >
            Tasks
          </button>
        </div>

        <DataRegion
          state="empty"
          emptyTitle="No tasks yet"
          emptyDescription="Capture tasks by voice or open Tasks to add one manually."
          emptyAction={
            <button
              type="button"
              onClick={() => onNavigate('tasks')}
              className="rubi-btn-primary h-10 px-4 text-sm"
            >
              Tasks
            </button>
          }
        >
          <div />
        </DataRegion>
      </section>
    </div>
  );
}
