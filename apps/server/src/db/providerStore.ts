import { PrismaClient } from '@prisma/client';
import {
  findCatalogEntry,
  maskApiKey,
  PROVIDER_CATALOG,
  type LanguagePreference,
  type ModelsOverviewDto,
  type ProviderCatalogEntry,
  type ProviderJob,
  type ProviderStateDto,
  type ProviderStatusLabel
} from '@rubi/shared';

export interface StoredProviderRecord {
  job: ProviderJob;
  providerId: string;
  mode: string;
  apiKey: string | null;
  baseUrl: string | null;
  model: string | null;
  language: LanguagePreference;
  isActive: boolean;
  isConnected: boolean;
  lastTestedAt: Date | null;
  lastError: string | null;
}

export interface ProviderStore {
  init(): Promise<void>;
  getOverview(): Promise<ModelsOverviewDto>;
  getRawConfig(job: ProviderJob, providerId: string): Promise<StoredProviderRecord | null>;
  getActiveRawConfig(job: ProviderJob): Promise<{ catalog: ProviderCatalogEntry; config: StoredProviderRecord } | null>;
  saveConfig(input: {
    job: ProviderJob;
    providerId: string;
    apiKey?: string | null;
    baseUrl?: string | null;
    model?: string | null;
    language?: LanguagePreference;
    isActive?: boolean;
    isConnected?: boolean;
    lastTestedAt?: Date | null;
    lastError?: string | null;
  }): Promise<ProviderStateDto>;
  setActive(job: ProviderJob, providerId: string): Promise<ProviderStateDto>;
}

function getEnvDefaultKey(entry: ProviderCatalogEntry): string | null {
  if (!entry.envKeyName) return null;
  const val = process.env[entry.envKeyName]?.trim();
  if (!val || val.startsWith('your_')) return null;
  return val;
}

function getEnvDefaultUrl(entry: ProviderCatalogEntry): string | null {
  if (entry.id === 'local-stt') {
    return process.env.LOCAL_STT_URL || entry.defaultBaseUrl || null;
  }
  if (entry.id === 'local-llm' || entry.id === 'library-llm') {
    return process.env.LOCAL_LLM_URL || entry.defaultBaseUrl || null;
  }
  if (entry.id === 'openai-compatible') {
    return process.env.CUSTOM_OPENAI_BASE_URL || entry.defaultBaseUrl || null;
  }
  return entry.defaultBaseUrl || null;
}

function deriveStatus(entry: ProviderCatalogEntry, record: StoredProviderRecord | null): ProviderStatusLabel {
  const effectiveKey = record?.apiKey || getEnvDefaultKey(entry);
  const hasKey = Boolean(effectiveKey);

  if (entry.id === 'rules' || entry.mode === 'browser') {
    return record?.isActive ? 'In use' : 'Ready';
  }

  if (entry.mode === 'local') {
    if (record?.isActive) return 'In use';
    if (record?.isConnected) return 'Ready';
    if (entry.id === 'local-llm' || entry.id === 'local-stt') {
      // Never configured → Optional (not an error). Failed probe → Not reachable.
      if (record?.lastError) return 'Not reachable';
      return 'Optional';
    }
    return 'Not downloaded';
  }

  // Cloud provider
  if (record?.isActive && hasKey) return 'In use';
  if (record?.isConnected && hasKey) return 'Connected';
  if (hasKey && !record?.lastError) return 'Connected';
  return 'Needs key';
}

function toDto(entry: ProviderCatalogEntry, record: StoredProviderRecord | null): ProviderStateDto {
  const effectiveKey = record?.apiKey || getEnvDefaultKey(entry);
  const hasKey = Boolean(effectiveKey);
  const status = deriveStatus(entry, record);
  return {
    catalog: entry,
    status,
    isActive: Boolean(record?.isActive),
    isConnected: Boolean(record?.isConnected) || (!entry.requiresKey && (entry.id === 'rules' || entry.mode === 'browser')),
    hasKey,
    maskedKey: maskApiKey(effectiveKey),
    model: record?.model || (entry.id === 'local-stt' && process.env.LOCAL_STT_MODEL) || (entry.id === 'local-llm' && process.env.LOCAL_LLM_MODEL) || entry.defaultModel,
    language: (record?.language as LanguagePreference) || 'hinglish',
    baseUrl: record?.baseUrl || getEnvDefaultUrl(entry),
    lastError: record?.lastError || null,
    lastTestedAt: record?.lastTestedAt ? record.lastTestedAt.toISOString() : null
  };
}

export class InMemoryProviderStore implements ProviderStore {
  private records = new Map<string, StoredProviderRecord>();

  private key(job: ProviderJob, providerId: string): string {
    return `${job}:${providerId}`;
  }

  async init(): Promise<void> {
    if (!this.records.has(this.key('stt', 'browser-speech'))) {
      this.records.set(this.key('stt', 'browser-speech'), {
        job: 'stt',
        providerId: 'browser-speech',
        mode: 'browser',
        apiKey: null,
        baseUrl: null,
        model: 'browser-speech',
        language: 'hinglish',
        isActive: true,
        isConnected: true,
        lastTestedAt: null,
        lastError: null
      });
    }
    // Default active LLM: rules (built in, always ready, no key required)
    if (!this.records.has(this.key('llm', 'rules'))) {
      this.records.set(this.key('llm', 'rules'), {
        job: 'llm',
        providerId: 'rules',
        mode: 'local',
        apiKey: null,
        baseUrl: null,
        model: 'built-in-rules',
        language: 'hinglish',
        isActive: true,
        isConnected: true,
        lastTestedAt: null,
        lastError: null
      });
    }
  }

  async getOverview(): Promise<ModelsOverviewDto> {
    const sttEntries = PROVIDER_CATALOG.filter((c) => c.job === 'stt');
    const llmEntries = PROVIDER_CATALOG.filter((c) => c.job === 'llm');
    const stt = sttEntries.map((entry) => toDto(entry, this.records.get(this.key('stt', entry.id)) ?? null));
    const llm = llmEntries.map((entry) => toDto(entry, this.records.get(this.key('llm', entry.id)) ?? null));
    return {
      stt,
      llm,
      activeStt: stt.find((p) => p.isActive) ?? stt[0] ?? null,
      activeLlm: llm.find((p) => p.isActive) ?? llm.find((p) => p.catalog.id === 'rules') ?? null
    };
  }

  async getRawConfig(job: ProviderJob, providerId: string): Promise<StoredProviderRecord | null> {
    const entry = findCatalogEntry(job, providerId);
    if (!entry) return null;
    const existing = this.records.get(this.key(job, providerId));
    if (existing) {
      return {
        ...existing,
        apiKey: existing.apiKey || getEnvDefaultKey(entry),
        baseUrl: existing.baseUrl || getEnvDefaultUrl(entry)
      };
    }
    return {
      job,
      providerId,
      mode: entry.mode,
      apiKey: getEnvDefaultKey(entry),
      baseUrl: getEnvDefaultUrl(entry),
      model: entry.defaultModel,
      language: 'hinglish',
      isActive: false,
      isConnected: !entry.requiresKey && (entry.id === 'rules' || entry.mode === 'browser'),
      lastTestedAt: null,
      lastError: null
    };
  }

  async getActiveRawConfig(job: ProviderJob): Promise<{ catalog: ProviderCatalogEntry; config: StoredProviderRecord } | null> {
    for (const rec of this.records.values()) {
      if (rec.job === job && rec.isActive) {
        const catalog = findCatalogEntry(job, rec.providerId);
        if (catalog) {
          return {
            catalog,
            config: {
              ...rec,
              apiKey: rec.apiKey || getEnvDefaultKey(catalog),
              baseUrl: rec.baseUrl || getEnvDefaultUrl(catalog)
            }
          };
        }
      }
    }
    return null;
  }

  async saveConfig(input: {
    job: ProviderJob;
    providerId: string;
    apiKey?: string | null;
    baseUrl?: string | null;
    model?: string | null;
    language?: LanguagePreference;
    isActive?: boolean;
    isConnected?: boolean;
    lastTestedAt?: Date | null;
    lastError?: string | null;
  }): Promise<ProviderStateDto> {
    const entry = findCatalogEntry(input.job, input.providerId);
    if (!entry) throw new Error(`Unknown provider: ${input.job}/${input.providerId}`);

    if (input.isActive) {
      for (const [k, rec] of this.records.entries()) {
        if (rec.job === input.job) {
          this.records.set(k, { ...rec, isActive: false });
        }
      }
    }

    const existing = this.records.get(this.key(input.job, input.providerId));
    const next: StoredProviderRecord = {
      job: input.job,
      providerId: input.providerId,
      mode: entry.mode,
      apiKey: input.apiKey !== undefined ? input.apiKey : (existing?.apiKey ?? null),
      baseUrl: input.baseUrl !== undefined ? input.baseUrl : (existing?.baseUrl ?? getEnvDefaultUrl(entry)),
      model: input.model !== undefined ? input.model : (existing?.model ?? entry.defaultModel),
      language: input.language ?? existing?.language ?? 'hinglish',
      isActive: input.isActive !== undefined ? input.isActive : (existing?.isActive ?? false),
      isConnected: input.isConnected !== undefined ? input.isConnected : (existing?.isConnected ?? false),
      lastTestedAt: input.lastTestedAt !== undefined ? input.lastTestedAt : (existing?.lastTestedAt ?? null),
      lastError: input.lastError !== undefined ? input.lastError : (existing?.lastError ?? null)
    };
    this.records.set(this.key(input.job, input.providerId), next);
    return toDto(entry, next);
  }

  async setActive(job: ProviderJob, providerId: string): Promise<ProviderStateDto> {
    return this.saveConfig({ job, providerId, isActive: true });
  }
}

export class PrismaProviderStore implements ProviderStore {
  constructor(private readonly prisma: PrismaClient) {}

  async init(): Promise<void> {
    const activeStt = await this.prisma.providerConfig.findFirst({
      where: { job: 'stt', isActive: true }
    });
    if (!activeStt) {
      await this.prisma.providerConfig.upsert({
        where: { job_providerId: { job: 'stt', providerId: 'browser-speech' } },
        update: { isActive: true, isConnected: true },
        create: {
          job: 'stt',
          providerId: 'browser-speech',
          mode: 'browser',
          model: 'browser-speech',
          language: 'hinglish',
          isActive: true,
          isConnected: true
        }
      });
    }

    const activeLlm = await this.prisma.providerConfig.findFirst({
      where: { job: 'llm', isActive: true }
    });
    if (!activeLlm) {
      await this.prisma.providerConfig.upsert({
        where: { job_providerId: { job: 'llm', providerId: 'rules' } },
        update: { isActive: true, isConnected: true },
        create: {
          job: 'llm',
          providerId: 'rules',
          mode: 'local',
          model: 'built-in-rules',
          language: 'hinglish',
          isActive: true,
          isConnected: true
        }
      });
    }
  }

  private mapRow(row: {
    job: string;
    providerId: string;
    mode: string;
    apiKey: string | null;
    baseUrl: string | null;
    model: string | null;
    language: string;
    isActive: boolean;
    isConnected: boolean;
    lastTestedAt: Date | null;
    lastError: string | null;
  }): StoredProviderRecord {
    return {
      job: row.job as ProviderJob,
      providerId: row.providerId,
      mode: row.mode,
      apiKey: row.apiKey,
      baseUrl: row.baseUrl,
      model: row.model,
      language: (row.language as LanguagePreference) || 'hinglish',
      isActive: row.isActive,
      isConnected: row.isConnected,
      lastTestedAt: row.lastTestedAt,
      lastError: row.lastError
    };
  }

  async getOverview(): Promise<ModelsOverviewDto> {
    const rows = await this.prisma.providerConfig.findMany();
    const map = new Map<string, StoredProviderRecord>();
    for (const r of rows) {
      map.set(`${r.job}:${r.providerId}`, this.mapRow(r));
    }

    const stt = PROVIDER_CATALOG.filter((c) => c.job === 'stt').map((e) =>
      toDto(e, map.get(`stt:${e.id}`) ?? null)
    );
    const llm = PROVIDER_CATALOG.filter((c) => c.job === 'llm').map((e) =>
      toDto(e, map.get(`llm:${e.id}`) ?? null)
    );
    return {
      stt,
      llm,
      activeStt: stt.find((p) => p.isActive) ?? stt[0] ?? null,
      activeLlm: llm.find((p) => p.isActive) ?? llm.find((p) => p.catalog.id === 'rules') ?? null
    };
  }

  async getRawConfig(job: ProviderJob, providerId: string): Promise<StoredProviderRecord | null> {
    const entry = findCatalogEntry(job, providerId);
    if (!entry) return null;
    const row = await this.prisma.providerConfig.findUnique({
      where: { job_providerId: { job, providerId } }
    });
    if (row) {
      const mapped = this.mapRow(row);
      return {
        ...mapped,
        apiKey: mapped.apiKey || getEnvDefaultKey(entry),
        baseUrl: mapped.baseUrl || getEnvDefaultUrl(entry)
      };
    }
    return {
      job,
      providerId,
      mode: entry.mode,
      apiKey: getEnvDefaultKey(entry),
      baseUrl: getEnvDefaultUrl(entry),
      model: entry.defaultModel,
      language: 'hinglish',
      isActive: false,
      isConnected: !entry.requiresKey && (entry.id === 'rules' || entry.mode === 'browser'),
      lastTestedAt: null,
      lastError: null
    };
  }

  async getActiveRawConfig(job: ProviderJob): Promise<{ catalog: ProviderCatalogEntry; config: StoredProviderRecord } | null> {
    const row = await this.prisma.providerConfig.findFirst({
      where: { job, isActive: true }
    });
    if (!row) return null;
    const catalog = findCatalogEntry(job, row.providerId);
    if (!catalog) return null;
    const mapped = this.mapRow(row);
    return {
      catalog,
      config: {
        ...mapped,
        apiKey: mapped.apiKey || getEnvDefaultKey(catalog),
        baseUrl: mapped.baseUrl || getEnvDefaultUrl(catalog)
      }
    };
  }

  async saveConfig(input: {
    job: ProviderJob;
    providerId: string;
    apiKey?: string | null;
    baseUrl?: string | null;
    model?: string | null;
    language?: LanguagePreference;
    isActive?: boolean;
    isConnected?: boolean;
    lastTestedAt?: Date | null;
    lastError?: string | null;
  }): Promise<ProviderStateDto> {
    const entry = findCatalogEntry(input.job, input.providerId);
    if (!entry) throw new Error(`Unknown provider: ${input.job}/${input.providerId}`);

    const existing = await this.prisma.providerConfig.findUnique({
      where: { job_providerId: { job: input.job, providerId: input.providerId } }
    });

    const saved = await this.prisma.$transaction(async (tx) => {
      if (input.isActive) {
        await tx.providerConfig.updateMany({
          where: { job: input.job },
          data: { isActive: false }
        });
      }

      return tx.providerConfig.upsert({
        where: { job_providerId: { job: input.job, providerId: input.providerId } },
        update: {
          apiKey: input.apiKey !== undefined ? input.apiKey : existing?.apiKey,
          baseUrl: input.baseUrl !== undefined ? input.baseUrl : existing?.baseUrl,
          model: input.model !== undefined ? input.model : existing?.model,
          language: input.language ?? existing?.language ?? 'hinglish',
          isActive: input.isActive !== undefined ? input.isActive : (existing?.isActive ?? false),
          isConnected:
            input.isConnected !== undefined ? input.isConnected : (existing?.isConnected ?? false),
          lastTestedAt:
            input.lastTestedAt !== undefined ? input.lastTestedAt : existing?.lastTestedAt,
          lastError: input.lastError !== undefined ? input.lastError : existing?.lastError
        },
        create: {
          job: input.job,
          providerId: input.providerId,
          mode: entry.mode,
          apiKey: input.apiKey ?? null,
          baseUrl: input.baseUrl ?? getEnvDefaultUrl(entry),
          model: input.model ?? entry.defaultModel,
          language: input.language ?? 'hinglish',
          isActive: input.isActive ?? false,
          isConnected: input.isConnected ?? false,
          lastTestedAt: input.lastTestedAt ?? null,
          lastError: input.lastError ?? null
        }
      });
    });

    return toDto(entry, this.mapRow(saved));
  }

  async setActive(job: ProviderJob, providerId: string): Promise<ProviderStateDto> {
    return this.saveConfig({ job, providerId, isActive: true });
  }
}

export async function createProviderStore(): Promise<ProviderStore> {
  const forceMemory = process.env.RUBI_STORAGE === 'memory' || process.env.NODE_ENV === 'test';
  if (!forceMemory && process.env.DATABASE_URL) {
    const prisma = new PrismaClient();
    const store = new PrismaProviderStore(prisma);
    try {
      await prisma.$connect();
      await store.init();
      return store;
    } catch {
      await prisma.$disconnect().catch(() => {});
    }
  }
  const mem = new InMemoryProviderStore();
  await mem.init();
  return mem;
}
