import React, { useCallback, useEffect, useState } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import * as Dialog from '@radix-ui/react-dialog';
import { Check, ExternalLink, Search, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  LANGUAGE_OPTIONS,
  type LanguagePreference,
  type ModelsOverviewDto,
  type ProviderJob,
  type ProviderStateDto,
  type ProviderStatusLabel
} from '@rubi/shared';
import {
  connectProvider,
  discoverModels,
  fetchModels,
  getTranslateSpeechPreference,
  setTranslateSpeechPreference,
  useProvider
} from '../lib/api';
import { DataRegion, type RegionState } from '../components/DataRegion';
import { ModelLibrary } from '../components/ModelLibrary';
import { ProviderIcon } from '../components/ProviderIcon';

type ModeSwitch = 'local' | 'cloud';

function statusColorClass(status: ProviderStatusLabel): string {
  if (status === 'In use') return 'text-accent';
  if (status === 'Connected' || status === 'Ready' || status === 'Optional') return 'text-success';
  if (status === 'Needs key') return 'text-warning';
  return 'text-muted';
}

export function ModelsPage(): React.JSX.Element {
  const [activeTab, setActiveTab] = useState<ProviderJob>('stt');
  const [modeByTab, setModeByTab] = useState<Record<ProviderJob, ModeSwitch>>({
    stt: 'cloud',
    llm: 'cloud'
  });
  const [overview, setOverview] = useState<ModelsOverviewDto | null>(null);
  const [regionState, setRegionState] = useState<RegionState>('loading');
  const [errorMsg, setErrorMsg] = useState('');

  // Setup dialog state
  const [selectedProvider, setSelectedProvider] = useState<ProviderStateDto | null>(null);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [modelInput, setModelInput] = useState('');
  const [baseUrlInput, setBaseUrlInput] = useState('');
  const [languageInput, setLanguageInput] = useState<LanguagePreference>('hinglish');
  const [connecting, setConnecting] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [activatingId, setActivatingId] = useState<string | null>(null);
  const [discoveredModels, setDiscoveredModels] = useState<string[]>([]);
  const [discovering, setDiscovering] = useState(false);
  const [translateSpeech, setTranslateSpeech] = useState(() => getTranslateSpeechPreference());

  const whisperTranslateSupported = (provider: ProviderStateDto | null): boolean => {
    if (!provider || provider.catalog.job !== 'stt') return false;
    const id = provider.catalog.id;
    const model = (modelInput || provider.model || provider.catalog.defaultModel || '').toLowerCase();
    if (id === 'local-stt') return true;
    if (id === 'openai' && model.includes('whisper')) return true;
    if (id === 'groq' && model.includes('whisper-large-v3')) return true;
    return false;
  };

  const loadModels = useCallback(async () => {
    setRegionState('loading');
    setErrorMsg('');
    try {
      const data = await fetchModels();
      setOverview(data);
      setRegionState('full');
    } catch (err) {
      setErrorMsg((err as Error).message);
      setRegionState('error');
    }
  }, []);

  useEffect(() => {
    void loadModels();
  }, [loadModels]);

  useEffect(() => {
    const onTourTab = (event: Event): void => {
      const tab = (event as CustomEvent<string>).detail;
      if (tab === 'stt' || tab === 'llm') setActiveTab(tab);
    };
    window.addEventListener('rubi-tour-models-tab', onTourTab);
    return () => window.removeEventListener('rubi-tour-models-tab', onTourTab);
  }, []);

  const openSetupDialog = (provider: ProviderStateDto): void => {
    setSelectedProvider(provider);
    setApiKeyInput('');
    setModelInput(provider.model || provider.catalog.defaultModel);
    setBaseUrlInput(provider.baseUrl || provider.catalog.defaultBaseUrl || '');
    setLanguageInput(provider.language || 'hinglish');
    setDialogError(provider.lastError);
    setDiscoveredModels([]);
  };

  const handleDiscover = async (): Promise<void> => {
    const url = baseUrlInput.trim() || selectedProvider?.catalog.defaultBaseUrl || '';
    if (!url) {
      toast.error('Enter an endpoint URL first');
      return;
    }
    setDiscovering(true);
    try {
      const list = await discoverModels(url, apiKeyInput.trim() || undefined);
      setDiscoveredModels(list);
      toast.success(`Discovered ${list.length} installed model${list.length === 1 ? '' : 's'}`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setDiscovering(false);
    }
  };

  const handleSaveAndConnect = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!selectedProvider) return;
    setConnecting(true);
    setDialogError(null);
    try {
      const res = await connectProvider({
        job: selectedProvider.catalog.job,
        providerId: selectedProvider.catalog.id,
        apiKey: apiKeyInput.trim() || undefined,
        baseUrl: baseUrlInput.trim() || undefined,
        model: modelInput.trim() || selectedProvider.catalog.defaultModel,
        language: languageInput
      });
      setOverview(res.overview);
      setSelectedProvider(null);
      toast.success(`${selectedProvider.catalog.name} connected`);
    } catch (err) {
      setDialogError((err as Error).message);
      await loadModels();
    } finally {
      setConnecting(false);
    }
  };

  const handleUseProvider = async (provider: ProviderStateDto): Promise<void> => {
    setActivatingId(`${provider.catalog.job}:${provider.catalog.id}`);
    try {
      const res = await useProvider({
        job: provider.catalog.job,
        providerId: provider.catalog.id,
        language: provider.language
      });
      setOverview(res.overview);
      toast.success(`${provider.catalog.name} is now in use`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setActivatingId(null);
    }
  };

  const renderTabContent = (job: ProviderJob): React.JSX.Element => {
    const mode = modeByTab[job];
    const items = job === 'stt' ? (overview?.stt ?? []) : (overview?.llm ?? []);
    const cloudProviders = items.filter((p) => p.catalog.mode === 'cloud');
    const localProviders = items.filter((p) => p.catalog.mode === 'local');
    const browserProvider = items.find((p) => p.catalog.mode === 'browser');

    return (
      <div className="space-y-6">
        {/* Segmented Switch: On this computer | Cloud */}
        <div className="flex flex-wrap items-center justify-between gap-4" data-tour="models-mode">
          <div
            className="inline-flex p-1 rounded-token-md bg-surface-strong border border-hairline"
            role="radiogroup"
            aria-label={job === 'stt' ? 'Speech to text mode' : 'Task understanding mode'}
          >
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'local'}
              onClick={() => setModeByTab((prev) => ({ ...prev, [job]: 'local' }))}
              className={`h-control-sm px-4 rounded-token-sm text-token-sm whitespace-nowrap transition-colors ${
                mode === 'local'
                  ? 'bg-surface text-accent shadow-card font-medium'
                  : 'text-muted hover:text-ink'
              }`}
            >
              On this computer
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'cloud'}
              onClick={() => setModeByTab((prev) => ({ ...prev, [job]: 'cloud' }))}
              className={`h-control-sm px-4 rounded-token-sm text-token-sm whitespace-nowrap transition-colors ${
                mode === 'cloud'
                  ? 'bg-surface text-accent shadow-card font-medium'
                  : 'text-muted hover:text-ink'
              }`}
            >
              Cloud
            </button>
          </div>

          <p className="text-token-xs text-muted">
            {job === 'stt'
              ? `In use: ${
                  overview?.activeStt?.catalog.id === 'library-stt'
                    ? overview.activeStt.model
                    : overview?.activeStt?.catalog.name ?? 'None'
                }`
              : `In use: ${
                  overview?.activeLlm?.catalog.id === 'library-llm'
                    ? overview.activeLlm.model
                    : overview?.activeLlm?.catalog.name ?? 'Rules'
                }`}
          </p>
        </div>

        {/* Cloud Provider Grid */}
        {mode === 'cloud' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {cloudProviders.map((provider) => {
              const busy = activatingId === `${provider.catalog.job}:${provider.catalog.id}`;
              return (
                <div
                  key={provider.catalog.id}
                  className={`rubi-surface p-5 flex flex-col justify-between gap-4 ${
                    provider.isActive ? 'border-accent' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => openSetupDialog(provider)}
                    className="text-left"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <ProviderIcon providerId={provider.catalog.id} />
                      <div className="min-w-0">
                        <p className="text-token-base font-medium text-ink truncate">
                          {provider.catalog.name}
                        </p>
                        <p className="text-token-xs text-muted truncate">{provider.model}</p>
                        {provider.catalog.note && (
                          <p
                            className="text-token-xs text-muted mt-1"
                            aria-label={
                              provider.catalog.note.includes('Hindi')
                                ? 'Supports Hindi and Hinglish'
                                : undefined
                            }
                          >
                            {provider.catalog.note}
                          </p>
                        )}
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-hairline">
                    <span className={`text-token-xs font-medium ${statusColorClass(provider.status)}`}>
                      {provider.status}
                    </span>
                    {provider.isActive ? (
                      <span className="h-control-sm px-3 inline-flex items-center gap-1.5 rounded-token-md border border-success text-success text-token-sm">
                        <Check className="w-3.5 h-3.5" aria-hidden={true} />
                        In use
                      </span>
                    ) : provider.hasKey || provider.isConnected ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleUseProvider(provider)}
                        className="rubi-btn-primary h-control-sm px-4 text-token-sm"
                      >
                        Use
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => openSetupDialog(provider)}
                        className="rubi-btn-secondary h-control-sm px-3.5 text-token-sm"
                      >
                        Configure
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* On this computer list */}
        {mode === 'local' && (
          <div className="space-y-6">
            <ModelLibrary job={job} onOverview={setOverview} />
            {localProviders
              .filter((provider) => provider.catalog.id !== 'library-stt' && provider.catalog.id !== 'library-llm')
              .map((provider) => {
              const busy = activatingId === `${provider.catalog.job}:${provider.catalog.id}`;
              return (
                <div
                  key={provider.catalog.id}
                  className={`rubi-surface p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                    provider.isActive ? 'border-accent' : ''
                  }`}
                >
                  <div className="flex items-start gap-3.5 min-w-0">
                    <ProviderIcon providerId={provider.catalog.id} />
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-3 flex-wrap">
                        <p className="text-token-base font-medium text-ink">{provider.catalog.name}</p>
                        <span className={`text-token-xs font-medium ${statusColorClass(provider.status)}`}>
                          {provider.status}
                        </span>
                      </div>
                      {provider.catalog.runtimeLabel && (
                        <p className="text-token-xs text-muted">{provider.catalog.runtimeLabel}</p>
                      )}
                      {provider.catalog.note && (
                        <p className="text-token-xs text-muted">{provider.catalog.note}</p>
                      )}
                      {!provider.catalog.runtimeLabel && !provider.catalog.note && (
                        <p className="text-token-xs text-muted">{provider.model}</p>
                      )}
                      {provider.catalog.supportsCustomUrl && provider.baseUrl && (
                        <p className="text-token-xs text-muted truncate">
                          {provider.baseUrl} ({provider.model})
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {provider.catalog.supportsCustomUrl && (
                      <button
                        type="button"
                        onClick={() => openSetupDialog(provider)}
                        className="rubi-btn-secondary h-control-sm px-3.5 text-token-sm"
                      >
                        Edit
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={provider.isActive || busy}
                      onClick={() => void handleUseProvider(provider)}
                      className="rubi-btn-primary h-control-sm px-4 text-token-sm"
                    >
                      {provider.isActive ? 'In use' : 'Use'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Browser Speech Option (Speech to text tab only, honestly labeled) */}
        {job === 'stt' && browserProvider && (
          <div className="pt-2 space-y-2">
            <div
              className={`rubi-surface p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                browserProvider.isActive ? 'border-accent' : ''
              }`}
            >
              <div className="flex items-start gap-3.5 min-w-0">
                <ProviderIcon providerId={browserProvider.catalog.id} />
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-3 flex-wrap">
                    <p className="text-token-base font-medium text-ink">
                      {browserProvider.catalog.name}
                    </p>
                    <span className={`text-token-xs font-medium ${statusColorClass(browserProvider.status)}`}>
                      {browserProvider.status}
                    </span>
                  </div>
                  <p className="text-token-xs text-muted">{browserProvider.catalog.note}</p>
                </div>
              </div>

              <button
                type="button"
                disabled={browserProvider.isActive || activatingId === 'stt:browser-speech'}
                onClick={() => void handleUseProvider(browserProvider)}
                className="rubi-btn-primary h-control-sm px-4 text-token-sm self-start sm:self-auto"
              >
                {browserProvider.isActive ? 'In use' : 'Use'}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6 flex-1 flex flex-col">
      <div className="space-y-1">
        <h1 className="text-token-2xl sm:text-token-3xl text-ink">Models</h1>
        <p className="text-token-sm text-muted">
          Configure Speech to text and Task understanding engines.
        </p>
      </div>

      <DataRegion
        state={regionState}
        emptyTitle="No models configured"
        errorMessage={errorMsg}
        onRetry={() => void loadModels()}
      >
        <Tabs.Root
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as ProviderJob)}
          className="space-y-6"
        >
          <Tabs.List
            aria-label="Model jobs"
            data-tour="models-tabs"
            className="flex items-center gap-2 border-b border-hairline"
          >
            <Tabs.Trigger
              value="stt"
              className={`px-4 py-2.5 text-token-sm font-medium border-b-2 -mb-px transition-colors whitespace-nowrap ${
                activeTab === 'stt'
                  ? 'border-accent text-accent'
                  : 'border-transparent text-muted hover:text-ink'
              }`}
            >
              Speech to text
            </Tabs.Trigger>
            <Tabs.Trigger
              value="llm"
              className={`px-4 py-2.5 text-token-sm font-medium border-b-2 -mb-px transition-colors whitespace-nowrap ${
                activeTab === 'llm'
                  ? 'border-accent text-accent'
                  : 'border-transparent text-muted hover:text-ink'
              }`}
            >
              Task understanding
            </Tabs.Trigger>
          </Tabs.List>

          <Tabs.Content value="stt">{renderTabContent('stt')}</Tabs.Content>
          <Tabs.Content value="llm">{renderTabContent('llm')}</Tabs.Content>
        </Tabs.Root>
      </DataRegion>

      {/* Provider Setup Dialog */}
      <Dialog.Root
        open={Boolean(selectedProvider)}
        onOpenChange={(open) => !open && setSelectedProvider(null)}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-ink/30 backdrop-blur-[1px] z-40" />
          <Dialog.Content className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[calc(100%-2rem)] max-w-md rubi-surface p-6 z-50 space-y-5">
            {selectedProvider && (
              <>
                <div className="flex items-center justify-between gap-4">
                  <Dialog.Title className="text-token-lg text-ink">
                    {selectedProvider.catalog.name}
                  </Dialog.Title>
                  <Dialog.Close asChild>
                    <button
                      type="button"
                      aria-label="Close"
                      className="h-9 w-9 inline-flex items-center justify-center rounded-token-sm text-muted hover:text-ink hover:bg-surface-strong"
                    >
                      <X className="w-4 h-4" aria-hidden={true} />
                    </button>
                  </Dialog.Close>
                </div>

                <form onSubmit={(e) => void handleSaveAndConnect(e)} className="space-y-4">
                  <div className="space-y-1">
                    <p className="text-token-xs text-muted">Provider</p>
                    <p className="text-token-sm font-medium text-ink">
                      {selectedProvider.catalog.name}
                    </p>
                  </div>

                  {selectedProvider.catalog.supportsCustomUrl && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label htmlFor="provider-url" className="text-token-sm text-ink">
                          Endpoint URL
                        </label>
                        <button
                          type="button"
                          onClick={() => void handleDiscover()}
                          disabled={discovering}
                          className="text-token-xs text-accent hover:text-accent-strong inline-flex items-center gap-1"
                        >
                          <Search className="w-3 h-3" aria-hidden={true} />
                          <span>{discovering ? 'Searching…' : 'Browse local models'}</span>
                        </button>
                      </div>
                      <input
                        id="provider-url"
                        type="url"
                        required
                        value={baseUrlInput}
                        onChange={(e) => setBaseUrlInput(e.target.value)}
                        placeholder={selectedProvider.catalog.defaultBaseUrl}
                        className="rubi-input h-control-md w-full px-3 text-token-sm"
                      />
                    </div>
                  )}

                  {discoveredModels.length > 0 && (
                    <div className="space-y-1.5 p-3 rounded-token-md bg-surface-muted border border-hairline">
                      <p className="text-token-xs text-ink font-medium">Installed models found:</p>
                      <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto pt-1">
                        {discoveredModels.map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setModelInput(m)}
                            className={`px-2.5 py-1 rounded text-token-xs transition-colors ${
                              modelInput === m
                                ? 'bg-accent text-on-primary font-medium'
                                : 'bg-surface hover:bg-surface-strong text-ink border border-hairline'
                            }`}
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {selectedProvider.catalog.requiresKey && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label htmlFor="provider-key" className="text-token-sm text-ink">
                          API key
                        </label>
                        {selectedProvider.catalog.getKeyUrl && (
                          <a
                            href={selectedProvider.catalog.getKeyUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="text-token-xs text-accent hover:text-accent-strong inline-flex items-center gap-1"
                          >
                            <span>Get a key</span>
                            <ExternalLink className="w-3 h-3" aria-hidden={true} />
                          </a>
                        )}
                      </div>
                      <input
                        id="provider-key"
                        type="password"
                        autoComplete="off"
                        value={apiKeyInput}
                        onChange={(e) => setApiKeyInput(e.target.value)}
                        placeholder={selectedProvider.maskedKey || 'Paste API key'}
                        className="rubi-input h-control-md w-full px-3 text-token-sm"
                      />
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <label htmlFor="provider-language" className="text-token-sm text-ink block">
                      Language
                    </label>
                    <select
                      id="provider-language"
                      value={languageInput}
                      onChange={(e) => setLanguageInput(e.target.value as LanguagePreference)}
                      className="rubi-input h-control-md w-full px-3 text-token-sm"
                    >
                      {LANGUAGE_OPTIONS.map((lang) => (
                        <option key={lang.id} value={lang.id}>
                          {lang.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {whisperTranslateSupported(selectedProvider) && (
                    <label className="flex items-start gap-3 text-token-sm text-ink cursor-pointer">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={translateSpeech}
                        onChange={(e) => {
                          const on = e.target.checked;
                          setTranslateSpeech(on);
                          setTranslateSpeechPreference(on);
                        }}
                      />
                      <span>
                        <span className="font-medium">Translate speech to English</span>
                        <span className="block text-token-xs text-muted mt-0.5">
                          Uses Whisper translations. On Groq, turbo falls back to whisper-large-v3.
                        </span>
                      </span>
                    </label>
                  )}

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="provider-model" className="text-token-sm text-ink block">
                        Model name
                      </label>
                      <span className="text-token-xs text-muted">Type any model name</span>
                    </div>
                    <input
                      id="provider-model"
                      type="text"
                      list="provider-model-suggestions"
                      value={modelInput}
                      onChange={(e) => setModelInput(e.target.value)}
                      placeholder={selectedProvider.catalog.defaultModel}
                      className="rubi-input h-control-md w-full px-3 text-token-sm"
                    />
                    <datalist id="provider-model-suggestions">
                      {Array.from(new Set([...selectedProvider.catalog.models, ...discoveredModels])).map((m) => (
                        <option key={m} value={m} />
                      ))}
                    </datalist>
                  </div>

                  {dialogError && (
                    <div
                      role="alert"
                      className="p-3 rounded-token-md bg-surface-muted border border-hairline-strong text-token-xs text-error"
                    >
                      {dialogError}
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2 pt-2">
                    {selectedProvider.isConnected && !selectedProvider.isActive && (
                      <button
                        type="button"
                        onClick={() => {
                          void handleUseProvider(selectedProvider);
                          setSelectedProvider(null);
                        }}
                        className="rubi-btn-secondary h-control-md px-4 text-token-sm"
                      >
                        Use
                      </button>
                    )}
                    <button
                      type="submit"
                      disabled={connecting}
                      className="rubi-btn-primary h-control-md px-5 text-token-sm"
                    >
                      {connecting ? 'Connecting…' : 'Save and connect'}
                    </button>
                  </div>
                </form>
              </>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
