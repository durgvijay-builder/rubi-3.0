import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { type AppRoute } from '../hooks/useRoute';

interface TourStep {
  id: string;
  route: AppRoute;
  selector: string;
  title: string;
  body: string;
  /** When set, asks Models to open Speech to text or Task understanding. */
  modelsTab?: 'stt' | 'llm';
}

const TOUR_STEPS: TourStep[] = [
  {
    id: 'home-welcome',
    route: 'home',
    selector: '[data-tour="mic-control"]',
    title: 'Home: speak or type',
    body: 'This is your capture desk. Tap the mic and speak in English, Hindi, or Hinglish. You can also type in the transcript box. R.U.B.I. turns speech into text only — it never reads aloud.'
  },
  {
    id: 'home-models-link',
    route: 'home',
    selector: '[data-tour="mic-control"]',
    title: 'Which speech engine is active',
    body: 'Under Ready you see the speech model in use (Browser speech, a cloud provider, or a local server). If the key is missing or Browser speech is blocked, use Open Models to fix it, or type below.'
  },
  {
    id: 'home-review',
    route: 'home',
    selector: '[data-tour="review-anchor"]',
    title: 'Review before anything saves',
    body: 'After a capture, Review your changes opens with New, Moved, and Removed cards. Edit fields, reject items you do not want, then Approve or Approve all. Nothing from voice is written until you approve.'
  },
  {
    id: 'home-summary',
    route: 'home',
    selector: '[data-tour="home-summary"]',
    title: 'Totals and reminders',
    body: 'Total tasks, reminders, and timezone sit here so you can see the day at a glance. Upcoming reminders also fire as toasts and browser notifications while the app is open.'
  },
  {
    id: 'tasks-page',
    route: 'tasks',
    selector: '[data-tour="tasks-header"]',
    title: 'Tasks: your full backlog',
    body: 'The Tasks page lists everything you manage by hand. Use Add task for a manual entry with title, priority, effort, deadline, reminder, subtasks, and optional dependencies.'
  },
  {
    id: 'tasks-filters',
    route: 'tasks',
    selector: '[data-tour="tasks-filters"]',
    title: 'Today, Upcoming, and Completed',
    body: 'Filter with All, Today, Upcoming, or Completed. Search by title, and narrow by priority. Mark a task done from the list; Completed keeps finished work without cluttering Today.'
  },
  {
    id: 'tasks-list',
    route: 'tasks',
    selector: '[data-tour="tasks-list"]',
    title: 'Edit and complete',
    body: 'Open any row to edit details. Tick the checkbox to complete. Dependencies are chosen from your other tasks — not a fixed list — so new work appears there automatically.'
  },
  {
    id: 'models-stt',
    route: 'models',
    selector: '[data-tour="models-tabs"]',
    title: 'Models: Speech to text',
    body: 'Speech to text turns your voice into a transcript. Switch On this computer for downloadable or local servers, or Cloud for Groq, OpenAI, Deepgram, and more. Browser speech is free but needs internet and the browser’s speech service.',
    modelsTab: 'stt'
  },
  {
    id: 'models-mode',
    route: 'models',
    selector: '[data-tour="models-mode"]',
    title: 'On this computer or Cloud',
    body: 'On this computer: browse Recommended models, download once, then Use. Cloud: Configure a key first; Use appears only after a provider is connected so you can switch one active engine at a time.',
    modelsTab: 'stt'
  },
  {
    id: 'models-llm',
    route: 'models',
    selector: '[data-tour="models-tabs"]',
    title: 'Task understanding (decision making)',
    body: 'Task understanding reads the cleaned transcript and proposes adds, moves, and deletes. Open this tab to pick Rules, a cloud LLM, a local server, or a downloaded decision model.',
    modelsTab: 'llm'
  },
  {
    id: 'models-rules',
    route: 'models',
    selector: '[data-tour="models-mode"]',
    title: 'Rules: always ready',
    body: 'Rules is built in, needs no key, and runs offline. It understands Hinglish dates, times, reminders, and simple commands. Cloud or local models enrich understanding; if they fail, R.U.B.I. falls back to Rules so capture still works.',
    modelsTab: 'llm'
  },
  {
    id: 'settings-appearance',
    route: 'settings',
    selector: '[data-tour="settings-appearance"]',
    title: 'Settings: Appearance',
    body: 'Choose Light, Dark, or System. The choice is stored with your settings and follows the device when System is selected.'
  },
  {
    id: 'settings-language',
    route: 'settings',
    selector: '[data-tour="settings-language"]',
    title: 'Language, timezone, reminders',
    body: 'Set preferred language (English, Hindi, or Hinglish), timezone (default Asia/Kolkata), and the default reminder offset. Enable browser notifications so reminders can appear while R.U.B.I. is open.'
  },
  {
    id: 'settings-dictionary',
    route: 'settings',
    selector: '[data-tour="settings-dictionary"]',
    title: 'Dictionary',
    body: 'Map spoken shortcuts to clean spellings — for example dsa → DSA. After speech to text, these replacements run automatically so course names and acronyms stay consistent.'
  },
  {
    id: 'settings-tour',
    route: 'settings',
    selector: '[data-tour="settings-tour"]',
    title: 'Replay anytime',
    body: 'You can start this walkthrough again from Take the tour. Skip whenever you want. Arrow keys move Next and Back; Escape ends the tour.'
  }
];

interface GuidedTourProps {
  open: boolean;
  onNavigate: (next: AppRoute) => void;
  onFinish: () => void;
}

async function waitForElement(selector: string, attempts = 20): Promise<Element | null> {
  for (let i = 0; i < attempts; i += 1) {
    const el = document.querySelector(selector);
    if (el) return el;
    await new Promise((resolve) => window.setTimeout(resolve, 60));
  }
  return null;
}

export function GuidedTour({ open, onNavigate, onFinish }: GuidedTourProps): React.JSX.Element | null {
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<DOMRect | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const primaryBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const step = TOUR_STEPS[stepIndex];

  useEffect(() => {
    if (open) {
      previousFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setStepIndex(0);
      window.setTimeout(() => primaryBtnRef.current?.focus(), 0);
    } else if (previousFocusRef.current) {
      previousFocusRef.current.focus();
      previousFocusRef.current = null;
    }
  }, [open]);

  const measureTarget = useCallback(async () => {
    if (!open || !step) return;
    if (step.modelsTab) {
      window.dispatchEvent(new CustomEvent('rubi-tour-models-tab', { detail: step.modelsTab }));
    }
    const el = await waitForElement(step.selector);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      await new Promise((resolve) => window.setTimeout(resolve, 120));
      setTargetRect(el.getBoundingClientRect());
    } else {
      setTargetRect(null);
    }
  }, [open, step]);

  useEffect(() => {
    if (!open || !step) return undefined;
    onNavigate(step.route);
    const frame = window.setTimeout(() => {
      void measureTarget();
    }, 240);
    const onResize = (): void => {
      void measureTarget();
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, true);
    return () => {
      window.clearTimeout(frame);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onResize, true);
    };
  }, [open, step, onNavigate, measureTarget]);

  const handleNext = useCallback(() => {
    if (stepIndex >= TOUR_STEPS.length - 1) {
      setStepIndex(0);
      onFinish();
    } else {
      setStepIndex((i) => i + 1);
    }
  }, [stepIndex, onFinish]);

  const handleBack = useCallback(() => {
    setStepIndex((i) => Math.max(0, i - 1));
  }, []);

  const handleSkip = useCallback(() => {
    setStepIndex(0);
    onFinish();
  }, [onFinish]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleSkip();
        return;
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleNext();
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleBack();
        return;
      }
      if (e.key !== 'Tab' || !panelRef.current) return;
      const focusable = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => !el.hasAttribute('disabled') && el.tabIndex !== -1);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, handleNext, handleBack, handleSkip]);

  if (!open || !step) return null;

  const pad = 6;
  const hasSpotlight = Boolean(targetRect && targetRect.width > 0 && targetRect.height > 0);
  const pageLabel =
    step.route === 'home'
      ? 'Home'
      : step.route === 'tasks'
        ? 'Tasks'
        : step.route === 'models'
          ? 'Models'
          : 'Settings';

  return (
    <div
      className="fixed inset-0 z-50 pointer-events-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tour-step-title"
    >
      <div className="fixed inset-0 bg-ink/40" onClick={handleSkip} />

      {hasSpotlight && targetRect && (
        <div
          aria-hidden="true"
          style={{
            position: 'fixed',
            top: Math.max(4, targetRect.top - pad),
            left: Math.max(4, targetRect.left - pad),
            width: targetRect.width + pad * 2,
            height: targetRect.height + pad * 2,
            borderRadius: 'var(--radius-lg)',
            boxShadow: '0 0 0 2px var(--accent), 0 0 0 9999px rgba(13, 24, 28, 0.35)',
            pointerEvents: 'none'
          }}
        />
      )}

      <motion.div
        ref={panelRef}
        key={step.id}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        className="fixed bottom-6 right-6 left-6 sm:left-auto sm:w-[26rem] rubi-surface p-5 shadow-lift space-y-4 z-50 border-hairline-strong"
      >
        {stepIndex === 0 && (
          <div className="rounded-token-md overflow-hidden bg-art-stage border border-hairline h-36 w-full">
            <img
              src="/media/tour-welcome.webp"
              alt="Matte acoustic capsule with soft mint-teal sound rings"
              width={360}
              height={144}
              className="w-full h-full object-cover block"
            />
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <p className="text-token-xs text-accent font-medium">{pageLabel}</p>
            <h2 id="tour-step-title" className="text-token-base font-medium text-ink">
              {step.title}
            </h2>
          </div>
          <span className="text-token-xs text-muted tabular-nums shrink-0">
            {stepIndex + 1} / {TOUR_STEPS.length}
          </span>
        </div>

        <p className="text-token-sm text-body">{step.body}</p>

        <div className="flex items-center justify-between gap-2 pt-2 border-t border-hairline">
          <button
            type="button"
            onClick={handleSkip}
            className="text-token-sm text-muted hover:text-ink px-2 py-1"
          >
            Skip
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={stepIndex === 0}
              onClick={handleBack}
              className="rubi-btn-secondary h-control-sm px-3.5 text-token-sm"
            >
              Back
            </button>
            <button
              ref={primaryBtnRef}
              type="button"
              onClick={handleNext}
              className="rubi-btn-primary h-control-sm px-4 text-token-sm"
            >
              {stepIndex === TOUR_STEPS.length - 1 ? 'Done' : 'Next'}
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
