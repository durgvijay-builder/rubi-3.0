import React, { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { type AppRoute } from '../hooks/useRoute';

interface TourStep {
  id: string;
  route: AppRoute;
  selector: string;
  title: string;
  body: string;
}

const TOUR_STEPS: TourStep[] = [
  {
    id: 'mic',
    route: 'home',
    selector: '[data-tour="mic-control"]',
    title: 'Capture by voice or text',
    body: 'Tap the mic and speak in English, Hindi, or Hinglish, or use the sample sentence. R.U.B.I. converts speech to text only and never speaks back.'
  },
  {
    id: 'review',
    route: 'home',
    selector: '[data-tour="review-anchor"]',
    title: 'Review your changes',
    body: 'Nothing from voice is saved automatically. Every capture opens Review your changes with New, Moved, and Removed items so you can edit, reject, or approve.'
  },
  {
    id: 'tasks',
    route: 'home',
    selector: '[data-tour="nav-tasks"]',
    title: 'Tasks',
    body: 'Filter by Today, Upcoming, Completed, or priority, add tasks manually, manage subtasks, and edit deadlines or reminders.'
  },
  {
    id: 'models',
    route: 'home',
    selector: '[data-tour="nav-models"]',
    title: 'Models',
    body: 'Choose Cloud, On this computer, or Browser speech (free, needs internet) for Speech to text and Task understanding.'
  },
  {
    id: 'settings',
    route: 'home',
    selector: '[data-tour="nav-settings"]',
    title: 'Settings',
    body: 'Switch Appearance (Light, Dark, System), manage your custom Dictionary, set Timezone, and replay this tour anytime.'
  }
];

interface GuidedTourProps {
  open: boolean;
  onNavigate: (next: AppRoute) => void;
  onFinish: () => void;
}

export function GuidedTour({ open, onNavigate, onFinish }: GuidedTourProps): React.JSX.Element | null {
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<DOMRect | null>(null);

  const step = TOUR_STEPS[stepIndex];

  const measureTarget = useCallback(() => {
    if (!open || !step) return;
    const el = document.querySelector(step.selector);
    if (el) {
      el.scrollIntoView({ behavior: 'auto', block: 'nearest' });
      setTargetRect(el.getBoundingClientRect());
    } else {
      setTargetRect(null);
    }
  }, [open, step]);

  useEffect(() => {
    if (!open || !step) return;
    onNavigate(step.route);
    const frame = window.setTimeout(measureTarget, 220);
    window.addEventListener('resize', measureTarget);
    window.addEventListener('scroll', measureTarget, true);
    return () => {
      window.clearTimeout(frame);
      window.removeEventListener('resize', measureTarget);
      window.removeEventListener('scroll', measureTarget, true);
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
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleBack();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, handleNext, handleBack, handleSkip]);

  if (!open || !step) return null;

  const pad = 6;
  const hasSpotlight = Boolean(targetRect && targetRect.width > 0 && targetRect.height > 0);

  return (
    <div
      className="fixed inset-0 z-50 pointer-events-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tour-step-title"
    >
      {/* Dimmed backdrop */}
      <div className="fixed inset-0 bg-ink/40" onClick={handleSkip} />

      {/* Real spotlight outline over the actual DOM element */}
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

      {/* Coach Mark Card */}
      <motion.div
        key={step.id}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        className="fixed bottom-6 right-6 left-6 sm:left-auto sm:w-96 rubi-surface p-5 shadow-lift space-y-4 z-50 border-hairline-strong"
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
          <h2 id="tour-step-title" className="text-token-base font-medium text-ink">
            {step.title}
          </h2>
          <span className="text-token-xs text-muted tabular-nums">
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
