import { PrismaClient } from '@prisma/client';
import {
  type DictionaryEntryDto,
  type TaskDto,
  type UpdateSettingsInput,
  type UserSettingsDto
} from '@rubi/shared';

export interface ExtrasStore {
  init(): Promise<void>;
  listDictionary(): Promise<DictionaryEntryDto[]>;
  addDictionaryEntry(spoken: string, replacement: string): Promise<DictionaryEntryDto>;
  deleteDictionaryEntry(id: string): Promise<boolean>;
  createUndoSnapshot(summary: string, tasks: TaskDto[]): Promise<{ id: string; expiresAt: string }>;
  consumeUndoSnapshot(id: string): Promise<{ summary: string; tasks: TaskDto[] } | null>;
  getSettings(): Promise<UserSettingsDto>;
  updateSettings(input: UpdateSettingsInput): Promise<UserSettingsDto>;
}

const DEFAULT_SETTINGS: UserSettingsDto = {
  theme: 'system',
  language: 'hinglish',
  timezone: process.env.DEFAULT_TIMEZONE || 'Asia/Kolkata',
  defaultReminderOffsetMinutes: 30,
  tourCompleted: false
};

export class InMemoryExtrasStore implements ExtrasStore {
  private dict = new Map<string, DictionaryEntryDto>();
  private snapshots = new Map<
    string,
    { summary: string; tasks: TaskDto[]; expiresAt: number; used: boolean }
  >();
  private settings: UserSettingsDto = { ...DEFAULT_SETTINGS };
  private seq = 1;

  private nextId(prefix: string): string {
    this.seq += 1;
    return `${prefix}_${Date.now()}_${this.seq}`;
  }

  async init(): Promise<void> {
    if (this.dict.size === 0) {
      await this.addDictionaryEntry('dsa', 'DSA');
      await this.addDictionaryEntry('ml', 'ML');
    }
  }

  async listDictionary(): Promise<DictionaryEntryDto[]> {
    return Array.from(this.dict.values()).sort((a, b) => a.spoken.localeCompare(b.spoken));
  }

  async addDictionaryEntry(spoken: string, replacement: string): Promise<DictionaryEntryDto> {
    const cleanSpoken = spoken.trim();
    const cleanRep = replacement.trim();
    for (const [id, item] of this.dict.entries()) {
      if (item.spoken.toLowerCase() === cleanSpoken.toLowerCase()) {
        const updated: DictionaryEntryDto = { ...item, spoken: cleanSpoken, replacement: cleanRep };
        this.dict.set(id, updated);
        return updated;
      }
    }
    const entry: DictionaryEntryDto = {
      id: this.nextId('dict'),
      spoken: cleanSpoken,
      replacement: cleanRep,
      createdAt: new Date().toISOString()
    };
    this.dict.set(entry.id, entry);
    return entry;
  }

  async deleteDictionaryEntry(id: string): Promise<boolean> {
    return this.dict.delete(id);
  }

  async createUndoSnapshot(
    summary: string,
    tasks: TaskDto[]
  ): Promise<{ id: string; expiresAt: string }> {
    const id = this.nextId('undo');
    // 15s server TTL gives the 10s client toast comfortable network buffer
    const expiresAt = Date.now() + 15_000;
    this.snapshots.set(id, {
      summary,
      tasks: structuredClone(tasks),
      expiresAt,
      used: false
    });
    return { id, expiresAt: new Date(expiresAt).toISOString() };
  }

  async consumeUndoSnapshot(id: string): Promise<{ summary: string; tasks: TaskDto[] } | null> {
    const snap = this.snapshots.get(id);
    if (!snap || snap.used || Date.now() > snap.expiresAt) return null;
    snap.used = true;
    return { summary: snap.summary, tasks: snap.tasks };
  }

  async getSettings(): Promise<UserSettingsDto> {
    return { ...this.settings };
  }

  async updateSettings(input: UpdateSettingsInput): Promise<UserSettingsDto> {
    this.settings = {
      theme: input.theme ?? this.settings.theme,
      language: input.language ?? this.settings.language,
      timezone: input.timezone ?? this.settings.timezone,
      defaultReminderOffsetMinutes:
        input.defaultReminderOffsetMinutes ?? this.settings.defaultReminderOffsetMinutes,
      tourCompleted: input.tourCompleted ?? this.settings.tourCompleted
    };
    return { ...this.settings };
  }
}

export class PrismaExtrasStore implements ExtrasStore {
  constructor(private readonly prisma: PrismaClient) {}

  async init(): Promise<void> {
    const count = await this.prisma.dictionaryEntry.count();
    if (count === 0) {
      await this.addDictionaryEntry('dsa', 'DSA');
      await this.addDictionaryEntry('ml', 'ML');
    }
    await this.prisma.userSettings.upsert({
      where: { id: 1 },
      update: {},
      create: {
        id: 1,
        theme: DEFAULT_SETTINGS.theme,
        language: DEFAULT_SETTINGS.language,
        timezone: DEFAULT_SETTINGS.timezone,
        defaultReminderOffsetMinutes: DEFAULT_SETTINGS.defaultReminderOffsetMinutes,
        tourCompleted: false
      }
    });
  }

  async listDictionary(): Promise<DictionaryEntryDto[]> {
    const rows = await this.prisma.dictionaryEntry.findMany({ orderBy: { spoken: 'asc' } });
    return rows.map((r) => ({
      id: r.id,
      spoken: r.spoken,
      replacement: r.replacement,
      createdAt: r.createdAt.toISOString()
    }));
  }

  async addDictionaryEntry(spoken: string, replacement: string): Promise<DictionaryEntryDto> {
    const row = await this.prisma.dictionaryEntry.upsert({
      where: { spoken: spoken.trim() },
      update: { replacement: replacement.trim() },
      create: { spoken: spoken.trim(), replacement: replacement.trim() }
    });
    return {
      id: row.id,
      spoken: row.spoken,
      replacement: row.replacement,
      createdAt: row.createdAt.toISOString()
    };
  }

  async deleteDictionaryEntry(id: string): Promise<boolean> {
    try {
      await this.prisma.dictionaryEntry.delete({ where: { id } });
      return true;
    } catch {
      return false;
    }
  }

  async createUndoSnapshot(
    summary: string,
    tasks: TaskDto[]
  ): Promise<{ id: string; expiresAt: string }> {
    const expiresAt = new Date(Date.now() + 15_000);
    const row = await this.prisma.undoSnapshot.create({
      data: {
        summary,
        snapshotJson: JSON.stringify(tasks),
        expiresAt
      }
    });
    return { id: row.id, expiresAt: row.expiresAt.toISOString() };
  }

  async consumeUndoSnapshot(id: string): Promise<{ summary: string; tasks: TaskDto[] } | null> {
    const row = await this.prisma.undoSnapshot.findUnique({ where: { id } });
    if (!row || row.used || row.expiresAt.getTime() < Date.now()) return null;
    await this.prisma.undoSnapshot.update({
      where: { id },
      data: { used: true }
    });
    const tasks = JSON.parse(row.snapshotJson) as TaskDto[];
    return { summary: row.summary, tasks };
  }

  async getSettings(): Promise<UserSettingsDto> {
    const row = await this.prisma.userSettings.findUnique({ where: { id: 1 } });
    if (!row) return { ...DEFAULT_SETTINGS };
    return {
      theme: row.theme as UserSettingsDto['theme'],
      language: row.language as UserSettingsDto['language'],
      timezone: row.timezone,
      defaultReminderOffsetMinutes: row.defaultReminderOffsetMinutes,
      tourCompleted: row.tourCompleted
    };
  }

  async updateSettings(input: UpdateSettingsInput): Promise<UserSettingsDto> {
    const current = await this.getSettings();
    const row = await this.prisma.userSettings.upsert({
      where: { id: 1 },
      update: {
        theme: input.theme ?? current.theme,
        language: input.language ?? current.language,
        timezone: input.timezone ?? current.timezone,
        defaultReminderOffsetMinutes:
          input.defaultReminderOffsetMinutes ?? current.defaultReminderOffsetMinutes,
        tourCompleted: input.tourCompleted ?? current.tourCompleted
      },
      create: {
        id: 1,
        theme: input.theme ?? current.theme,
        language: input.language ?? current.language,
        timezone: input.timezone ?? current.timezone,
        defaultReminderOffsetMinutes:
          input.defaultReminderOffsetMinutes ?? current.defaultReminderOffsetMinutes,
        tourCompleted: input.tourCompleted ?? current.tourCompleted
      }
    });
    return {
      theme: row.theme as UserSettingsDto['theme'],
      language: row.language as UserSettingsDto['language'],
      timezone: row.timezone,
      defaultReminderOffsetMinutes: row.defaultReminderOffsetMinutes,
      tourCompleted: row.tourCompleted
    };
  }
}

export async function createExtrasStore(): Promise<ExtrasStore> {
  const forceMemory = process.env.RUBI_STORAGE === 'memory' || process.env.NODE_ENV === 'test';
  if (!forceMemory && process.env.DATABASE_URL) {
    const prisma = new PrismaClient();
    const store = new PrismaExtrasStore(prisma);
    try {
      await prisma.$connect();
      await store.init();
      return store;
    } catch {
      await prisma.$disconnect().catch(() => {});
    }
  }
  const mem = new InMemoryExtrasStore();
  await mem.init();
  return mem;
}
