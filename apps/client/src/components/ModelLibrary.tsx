import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Download, Languages } from 'lucide-react';
import { toast } from 'sonner';
import {
  compareLibraryModels,
  formatModelSize,
  languageLabel,
  type LibraryJob,
  type LibraryModelView,
  type ModelsOverviewDto
} from '@rubi/shared';
import { cancelLibraryDownload, downloadLibraryModel, fetchModelLibrary, useLibraryModel } from '../lib/api';

interface ModelLibraryProps {
  job: LibraryJob;
  onOverview: (overview: ModelsOverviewDto) => void;
}

function ScoreMeter({ label, score }: { label: string; score: number }): React.JSX.Element {
  return (
    <div className="flex items-center gap-2 text-token-xs text-muted">
      <span className="w-16 shrink-0">{label}</span>
      <span className="relative h-1.5 w-16 rounded-token-pill bg-surface-strong overflow-hidden">
        <span
          className="absolute inset-y-0 left-0 rounded-token-pill bg-accent-fill"
          style={{ width: `${Math.max(0, Math.min(100, score))}%` }}
        />
      </span>
    </div>
  );
}

function LanguageList({ model }: { model: LibraryModelView }): React.JSX.Element {
  const [open, setOpen] = useState(false);
  if (model.languageCount <= 1) {
    return <p className="text-token-xs text-muted">{languageLabel(model.languages[0] || 'en')} only</p>;
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="text-token-xs text-muted hover:text-ink inline-flex items-center gap-1"
      >
        <Languages className="w-3 h-3" aria-hidden={true} />
        <span>{model.languageCount} languages</span>
      </button>
      {open && (
        <div className="absolute z-20 mt-1 w-64 max-h-52 overflow-y-auto rubi-surface p-3 grid grid-cols-2 gap-x-3 gap-y-1">
          {model.languages.map((code) => (
            <span key={code} className="text-token-xs text-ink">
              {languageLabel(code)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function ModelCard({
  model,
  busy,
  onDownload,
  onCancel,
  onUse
}: {
  model: LibraryModelView;
  busy: boolean;
  onDownload: (id: string) => void;
  onCancel: (id: string) => void;
  onUse: (id: string) => void;
}): React.JSX.Element {
  return (
    <div className={`rubi-surface p-4 sm:p-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between ${model.inUse ? 'border-accent' : ''}`}>
      <div className="min-w-0 space-y-1.5">
        <div className="flex items-center gap-2 flex-wrap">
          <p className="text-token-base font-medium text-ink">{model.name}</p>
          <span className="text-token-xs text-muted">{model.quant}</span>
          {model.streaming && <span className="text-token-xs text-success">Streaming</span>}
          {model.recommended && <span className="text-token-xs text-accent">Recommended</span>}
          {model.tags?.map((tag) => (
            <span
              key={tag}
              className="text-token-xs text-ink border border-hairline rounded-token-pill px-2 py-0.5"
              aria-label={tag === 'Hindi/Hinglish' ? 'Supports Hindi and Hinglish' : tag}
            >
              {tag}
            </span>
          ))}
        </div>
        <p className="text-token-xs text-muted max-w-xl">{model.description}</p>
        {model.license && <p className="text-token-xs text-muted">{model.license}</p>}
        <div className="flex items-center gap-3 flex-wrap">
          <LanguageList model={model} />
          {model.translate && <span className="text-token-xs text-muted">Translate to English</span>}
        </div>
        {model.downloading && (
          <div className="h-1.5 w-full max-w-xs rounded-token-pill bg-surface-strong overflow-hidden">
            <span className="block h-full bg-accent-fill" style={{ width: `${model.progress}%` }} />
          </div>
        )}
        {model.error && <p className="text-token-xs text-error">{model.error}</p>}
      </div>

      <div className="flex items-center gap-4 shrink-0">
        <div className="hidden sm:block space-y-1">
          <ScoreMeter label="Accuracy" score={model.accuracy} />
          <ScoreMeter label="Speed" score={model.speed} />
        </div>
        <p className="text-token-xs text-muted tabular-nums w-14 text-right">{formatModelSize(model.sizeBytes)}</p>
        {model.downloading ? (
          <button type="button" onClick={() => onCancel(model.id)} className="rubi-btn-secondary h-control-sm px-3.5 text-token-sm">
            Cancel {model.progress}%
          </button>
        ) : model.inUse ? (
          <span className="h-control-sm px-3.5 inline-flex items-center gap-1.5 rounded-token-md border border-success text-success text-token-sm">
            <Check className="w-3.5 h-3.5" aria-hidden={true} />
            In use
          </span>
        ) : model.downloaded ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => onUse(model.id)}
            className="rubi-btn-primary h-control-sm px-4 text-token-sm"
          >
            Use
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => onDownload(model.id)}
            className="rubi-btn-secondary h-control-sm px-3.5 text-token-sm inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" aria-hidden={true} />
            Download
          </button>
        )}
      </div>
    </div>
  );
}

export function ModelLibrary({ job, onOverview }: ModelLibraryProps): React.JSX.Element {
  const [models, setModels] = useState<LibraryModelView[]>([]);
  const [view, setView] = useState<'recommended' | 'all'>('recommended');
  const [language, setLanguage] = useState('all');
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const next = await fetchModelLibrary();
    setModels(next.filter((model) => model.job === job));
  }, [job]);

  useEffect(() => {
    void load().catch((err) => toast.error((err as Error).message));
  }, [load]);

  const downloading = models.some((model) => model.downloading);
  useEffect(() => {
    if (!downloading) return undefined;
    const timer = window.setInterval(() => {
      void load().catch(() => undefined);
    }, 800);
    return () => window.clearInterval(timer);
  }, [downloading, load]);

  const forJob = models;
  const downloaded = forJob.filter((model) => model.downloaded || model.downloading || model.error);
  const recommended = forJob
    .filter((model) => model.recommended && !model.downloaded && !model.downloading)
    .slice()
    .sort(compareLibraryModels)
    .slice(0, 3);
  const languages = useMemo(() => {
    const codes = new Set<string>();
    for (const model of forJob) {
      for (const code of model.languages) codes.add(code);
    }
    return Array.from(codes).sort((a, b) => languageLabel(a).localeCompare(languageLabel(b)));
  }, [forJob]);

  const downloadedIds = new Set(downloaded.map((model) => model.id));
  const browse = forJob
    .filter((model) => {
      if (downloadedIds.has(model.id)) return false;
      if (language !== 'all' && !model.languages.some((code) => code === language || code.startsWith(`${language}-`))) {
        return false;
      }
      if (query.trim() && !`${model.name} ${model.description}`.toLowerCase().includes(query.trim().toLowerCase())) {
        return false;
      }
      return true;
    })
    .slice()
    .sort(compareLibraryModels);

  const applyModels = (next: LibraryModelView[]): void => {
    setModels(next.filter((model) => model.job === job));
  };

  const onDownload = async (id: string): Promise<void> => {
    setBusyId(id);
    try {
      const res = await downloadLibraryModel(id);
      applyModels(res.models);
      toast.success('Download started');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const onCancel = async (id: string): Promise<void> => {
    try {
      const res = await cancelLibraryDownload(id);
      applyModels(res.models);
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const onUse = async (id: string): Promise<void> => {
    setBusyId(id);
    try {
      const res = await useLibraryModel(id);
      applyModels(res.models);
      onOverview(res.overview);
      const name = res.models.find((model) => model.id === id)?.name ?? 'Model';
      toast.success(`${name} is now in use`);
      if (res.notice) toast(res.notice);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const renderRow = (model: LibraryModelView): React.JSX.Element => (
    <ModelCard
      key={model.id}
      model={model}
      busy={busyId === model.id}
      onDownload={(id) => void onDownload(id)}
      onCancel={(id) => void onCancel(id)}
      onUse={(id) => void onUse(id)}
    />
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-token-sm text-ink">Download models</p>
        <div className="inline-flex p-1 rounded-token-md bg-surface-strong border border-hairline">
          <button
            type="button"
            onClick={() => setView('recommended')}
            className={`h-control-sm px-3 rounded-token-sm text-token-sm ${view === 'recommended' ? 'bg-surface text-ink' : 'text-muted'}`}
          >
            Recommended
          </button>
          <button
            type="button"
            onClick={() => setView('all')}
            className={`h-control-sm px-3 rounded-token-sm text-token-sm ${view === 'all' ? 'bg-surface text-ink' : 'text-muted'}`}
          >
            All models
          </button>
        </div>
      </div>

      {downloaded.length > 0 && (
        <div className="space-y-2">
          <p className="text-token-xs text-muted">Downloaded models</p>
          <div className="space-y-2">{downloaded.map(renderRow)}</div>
        </div>
      )}

      {view === 'recommended' ? (
        <div className="space-y-2">
          <p className="text-token-xs text-muted">Recommended</p>
          <div className="space-y-2">{recommended.map(renderRow)}</div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search models"
              className="rubi-input h-control-sm px-3 text-token-sm w-full sm:w-56"
            />
            <select
              value={language}
              onChange={(event) => setLanguage(event.target.value)}
              aria-label="Language"
              className="rubi-input h-control-sm px-3 text-token-sm"
            >
              <option value="all">All languages</option>
              {languages.map((code) => (
                <option key={code} value={code}>
                  {languageLabel(code)}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            {browse.length === 0 ? (
              <p className="text-token-sm text-muted">No models match that search.</p>
            ) : (
              browse.map(renderRow)
            )}
          </div>
        </div>
      )}

      {job === 'llm' && models.some((model) => model.license) && (
        <div className="space-y-1 pt-2">
          <p className="text-token-xs text-muted">Licenses</p>
          {models
            .filter((model) => model.license)
            .map((model) => (
              <p key={model.id} className="text-token-xs text-muted">
                {model.license}
              </p>
            ))}
        </div>
      )}
    </div>
  );
}
