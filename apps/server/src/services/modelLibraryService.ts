import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  findLibraryModel,
  LIBRARY_MODELS,
  ollamaModelName,
  type LibraryJob,
  type LibraryModel,
  type LibraryModelView
} from '@rubi/shared';

interface DownloadJob {
  loaded: number;
  total: number;
  error: string | null;
  controller: AbortController;
}

interface PersistedState {
  active: Partial<Record<LibraryJob, string>>;
}

const EMPTY_STATE: PersistedState = { active: {} };

function safeFilename(filename: string): string {
  if (!filename || filename.includes('/') || filename.includes('\\') || filename.includes('..')) {
    throw new Error('Model filename is not safe to save.');
  }
  return filename;
}

async function runCommand(command: string, args: string[]): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { windowsHide: true, stdio: 'ignore' });
    child.on('error', () => resolve(1));
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

/** Base URL for the Ollama HTTP API (no trailing slash). */
export function ollamaBaseUrl(): string {
  const explicit = process.env.OLLAMA_BASE_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, '');
  const llm = process.env.LOCAL_LLM_URL?.trim();
  if (llm) {
    try {
      return new URL(llm).origin;
    } catch {
      // fall through
    }
  }
  return 'http://127.0.0.1:11434';
}

export function ollamaChatCompletionsUrl(): string {
  return `${ollamaBaseUrl()}/v1/chat/completions`;
}

async function ollamaBinary(): Promise<string | null> {
  if (process.env.RUBI_OLLAMA) return process.env.RUBI_OLLAMA;
  if ((await runCommand('ollama', ['--version'])) === 0) return 'ollama';
  const local = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama', 'ollama.exe');
  try {
    await fs.access(local);
    return local;
  } catch {
    return null;
  }
}

export class ModelLibrary {
  private readonly jobs = new Map<string, DownloadJob>();
  private state: PersistedState = EMPTY_STATE;
  private stateLoaded = false;

  constructor(private readonly dir: string, private readonly extraDirs: string[] = []) {}

  private statePath(): string {
    return path.join(this.dir, 'library-state.json');
  }

  private async loadState(): Promise<void> {
    if (this.stateLoaded) return;
    this.stateLoaded = true;
    try {
      const raw = await fs.readFile(this.statePath(), 'utf8');
      const parsed = JSON.parse(raw) as PersistedState;
      this.state = { active: parsed.active ?? {} };
    } catch {
      this.state = { active: {} };
    }
  }

  private async saveState(): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true });
    await fs.writeFile(this.statePath(), JSON.stringify(this.state, null, 2));
  }

  async selectedId(job: LibraryJob): Promise<string | null> {
    await this.loadState();
    return this.state.active[job] ?? null;
  }

  async clearSelected(job: LibraryJob): Promise<void> {
    await this.loadState();
    if (!this.state.active[job]) return;
    delete this.state.active[job];
    await this.saveState();
  }

  async fileFor(model: LibraryModel): Promise<string | null> {
    const filename = safeFilename(model.filename);
    const candidates = [path.join(this.dir, filename), ...this.extraDirs.map((dir) => path.join(dir, filename))];
    for (const candidate of candidates) {
      try {
        const stat = await fs.stat(candidate);
        if (!stat.isFile() || stat.size < 1_000_000) continue;
        if (model.sha256) {
          if (stat.size === model.sizeBytes) return candidate;
          continue;
        }
        if (stat.size >= model.sizeBytes * 0.9) return candidate;
      } catch {
        // File is not in this folder.
      }
    }
    return null;
  }

  async list(inUse: Partial<Record<LibraryJob, string | null>>): Promise<LibraryModelView[]> {
    await this.loadState();
    const views: LibraryModelView[] = [];
    for (const model of LIBRARY_MODELS) {
      const job = this.jobs.get(model.id);
      const file = job ? null : await this.fileFor(model);
      views.push({
        ...model,
        downloaded: Boolean(file) && !job?.error,
        downloading: Boolean(job) && !job?.error,
        progress: job && job.total > 0 ? Math.min(100, Math.round((job.loaded / job.total) * 100)) : file ? 100 : 0,
        error: job?.error ?? null,
        inUse: inUse[model.job] === model.id
      });
    }
    return views;
  }

  startDownload(id: string): void {
    const model = findLibraryModel(id);
    if (!model) throw new Error('Model not found');
    const existing = this.jobs.get(id);
    if (existing && !existing.error) return;
    const controller = new AbortController();
    this.jobs.set(id, { loaded: 0, total: model.sizeBytes, error: null, controller });
    void this.runDownload(model, controller);
  }

  cancelDownload(id: string): void {
    const job = this.jobs.get(id);
    if (!job) return;
    job.controller.abort();
    this.jobs.delete(id);
  }

  async removeDownload(id: string): Promise<void> {
    const model = findLibraryModel(id);
    if (!model) throw new Error('Model not found');
    this.cancelDownload(id);
    const filename = safeFilename(model.filename);
    await fs.rm(path.join(this.dir, filename), { force: true });
    await fs.rm(path.join(this.dir, `${filename}.partial`), { force: true });
    await this.loadState();
    if (this.state.active[model.job] === id) {
      delete this.state.active[model.job];
      await this.saveState();
    }
  }

  async select(id: string): Promise<{ model: LibraryModel; filePath: string }> {
    const model = findLibraryModel(id);
    if (!model) throw new Error('Model not found');
    const filePath = await this.fileFor(model);
    if (!filePath) throw new Error('Download the model first.');
    await this.loadState();
    this.state.active[model.job] = id;
    await this.saveState();
    return { model, filePath };
  }

  /**
   * Makes sure Ollama is up and registers the GGUF under rubi-<id>.
   * Returns false when Ollama is not installed, so the caller can keep Rules in use.
   */
  async prepareDecisionRuntime(model: LibraryModel, filePath: string): Promise<boolean> {
    const serving = await this.ensureOllamaServing();
    if (!serving) return false;
    await this.registerWithOllama(model, filePath);
    return true;
  }

  async warmSelectedDecisionModel(): Promise<void> {
    await this.loadState();
    const id = this.state.active.llm;
    if (!id) return;
    const model = findLibraryModel(id);
    if (!model || model.job !== 'llm') return;
    const filePath = await this.fileFor(model);
    if (!filePath) return;
    const serving = await this.ensureOllamaServing();
    if (!serving) return;
    await this.registerWithOllama(model, filePath);
  }

  private async ensureOllamaServing(): Promise<boolean> {
    if (await this.ollamaReachable()) return true;
    const binary = await ollamaBinary();
    if (!binary) return false;
    const child = spawn(binary, ['serve'], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    });
    child.unref();
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      if (await this.ollamaReachable()) return true;
    }
    return false;
  }

  private async ollamaReachable(): Promise<boolean> {
    try {
      const response = await fetch(`${ollamaBaseUrl()}/api/tags`, {
        signal: AbortSignal.timeout(1500)
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  private async registerWithOllama(model: LibraryModel, filePath: string): Promise<void> {
    const binary = await ollamaBinary();
    if (!binary) return;
    const name = ollamaModelName(model.id);
    if ((await runCommand(binary, ['show', name])) === 0) return;
    const modelfile = path.join(this.dir, `${model.id}.Modelfile`);
    const fromPath = filePath.replace(/\\/g, '/');
    const lines = [`FROM "${fromPath}"`];
    if (model.numCtx && model.numCtx > 0) {
      lines.push(`PARAMETER num_ctx ${model.numCtx}`);
    }
    await fs.mkdir(this.dir, { recursive: true });
    await fs.writeFile(modelfile, `${lines.join('\n')}\n`);
    await runCommand(binary, ['create', name, '-f', modelfile]);
  }

  private async runDownload(model: LibraryModel, controller: AbortController): Promise<void> {
    const filename = safeFilename(model.filename);
    const dest = path.join(this.dir, filename);
    const partial = `${dest}.partial`;
    await fs.mkdir(this.dir, { recursive: true });
    if (await this.fileFor(model)) {
      this.jobs.delete(model.id);
      return;
    }

    const urls = [model.downloadUrl, model.mirrorUrl].filter((url): url is string => Boolean(url));
    let lastError = 'Download failed';
    for (const url of urls) {
      if (controller.signal.aborted) {
        lastError = 'Download cancelled';
        break;
      }
      try {
        await this.streamToFile(model, url, partial, controller.signal);
        if (model.sha256) {
          const hash = await hashFile(partial);
          if (hash !== model.sha256) {
            await fs.rm(partial, { force: true });
            throw new Error('Downloaded file did not match the catalog checksum.');
          }
        }
        await fs.rename(partial, dest);
        this.jobs.delete(model.id);
        return;
      } catch (err) {
        if (controller.signal.aborted) {
          lastError = 'Download cancelled';
          break;
        }
        lastError = err instanceof Error ? err.message : 'Download failed';
      }
    }

    const job = this.jobs.get(model.id);
    if (job) job.error = lastError;
  }

  private async streamToFile(
    model: LibraryModel,
    url: string,
    partial: string,
    signal: AbortSignal
  ): Promise<void> {
    const existing = await fs.stat(partial).catch(() => null);
    let start = existing?.size ?? 0;
    const headers: Record<string, string> = { 'User-Agent': 'RUBI/3.0' };
    if (start > 0) headers.Range = `bytes=${start}-`;

    const response = await fetch(url, { headers, signal, redirect: 'follow' });
    if (start > 0 && response.status === 200) start = 0;
    if (!response.ok && response.status !== 206) {
      throw new Error(`Could not download this model (HTTP ${response.status}).`);
    }
    if (!response.body) throw new Error('Download response was empty.');

    const job = this.jobs.get(model.id);
    const headerLength = Number(response.headers.get('content-length') || 0);
    const total = start + (Number.isFinite(headerLength) ? headerLength : 0);
    if (job) {
      job.loaded = start;
      job.total = total > 0 ? total : model.sizeBytes;
    }

    const handle = await fs.open(partial, start > 0 && response.status === 206 ? 'a' : 'w');
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        await handle.write(value);
        if (job) job.loaded += value.byteLength;
      }
    } finally {
      await handle.close();
    }
  }
}

async function hashFile(filePath: string): Promise<string> {
  const handle = await fs.open(filePath, 'r');
  const hash = createHash('sha256');
  const buffer = new Uint8Array(1024 * 1024);
  try {
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (bytesRead <= 0) break;
      hash.update(buffer.subarray(0, bytesRead));
    }
  } finally {
    await handle.close();
  }
  return hash.digest('hex');
}

let sharedLibrary: ModelLibrary | null = null;

export function modelsDirectory(): string {
  return process.env.RUBI_MODELS_DIR || path.resolve(process.cwd(), 'data', 'models');
}

export function getModelLibrary(): ModelLibrary {
  if (!sharedLibrary) {
    const extras: string[] = [];
    if (process.env.SPEAKOFLOW_MODELS_DIR) extras.push(process.env.SPEAKOFLOW_MODELS_DIR);
    extras.push('D:\\System file\\local_model\\SpeakoFlow\\resources\\models');
    sharedLibrary = new ModelLibrary(modelsDirectory(), extras);
  }
  return sharedLibrary;
}
