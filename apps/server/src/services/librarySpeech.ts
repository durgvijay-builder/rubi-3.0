import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import type { LanguagePreference } from '@rubi/shared';
import { findLibraryModel } from '@rubi/shared';
import { getModelLibrary, modelsDirectory } from './modelLibraryService.js';

export interface SpeechRuntime {
  dll: string;
  pythonPath: string;
  python: string;
  pythonArgs: string[];
}

const SCRIPT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../scripts/library_speech.py'
);

function runtimeCandidates(): string[] {
  const modelsDir = modelsDirectory();
  const besideModels = path.join(path.dirname(modelsDir), 'bin', 'transcribe-native-windows-x86_64-cpu-vulkan');
  return [process.env.RUBI_TRANSCRIBE_DIR, besideModels].filter((dir): dir is string => Boolean(dir));
}

export async function findSpeechRuntime(): Promise<SpeechRuntime | null> {
  let dll: string | null = null;
  let pythonPath: string | null = null;
  for (const dir of runtimeCandidates()) {
    const candidate = path.join(dir, 'transcribe.dll');
    try {
      const stat = await fs.stat(candidate);
      if (!stat.isFile()) continue;
      dll = candidate;
      const sibling = path.join(path.dirname(dir), 'whl');
      const packageDir = process.env.RUBI_TRANSCRIBE_PYTHONPATH || sibling;
      await fs.stat(path.join(packageDir, 'transcribe_cpp', '__init__.py'));
      pythonPath = packageDir;
      break;
    } catch {
      // Try the next folder.
    }
  }
  if (!dll || !pythonPath) return null;
  if (!(await commandWorks('ffmpeg', ['-version']))) return null;

  if (process.env.RUBI_PYTHON) {
    return { dll, pythonPath, python: process.env.RUBI_PYTHON, pythonArgs: ['-u', SCRIPT] };
  }
  if (await commandWorks('py', ['-3', '-c', 'import sys'])) {
    return { dll, pythonPath, python: 'py', pythonArgs: ['-3', '-u', SCRIPT] };
  }
  if (await commandWorks('python', ['-c', 'import sys'])) {
    return { dll, pythonPath, python: 'python', pythonArgs: ['-u', SCRIPT] };
  }
  return null;
}

async function commandWorks(command: string, args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { windowsHide: true, stdio: 'ignore' });
    child.on('error', () => resolve(false));
    child.on('exit', (code) => resolve(code === 0));
  });
}

function languageCode(language: LanguagePreference): string | null {
  // Native lib expects ISO 639-1 (`en`, `hi`). BCP-47 (`en-IN`) → status 10.
  // Hinglish stays auto (null): forcing `en` still errors on some Nemotron builds.
  // Devanagari-English rescue lives in normalizeTranscript instead.
  if (language === 'hindi') return 'hi';
  if (language === 'english') return 'en';
  return null;
}

class SpeechWorker {
  private child: ChildProcessWithoutNullStreams | null = null;
  private pending = Promise.resolve();
  private stdoutBuffer = '';
  private waiters: Array<(line: string) => void> = [];

  async transcribe(runtime: SpeechRuntime, modelPath: string, pcmPath: string, language: string | null): Promise<string> {
    const run = this.pending.then(() => this.transcribeNow(runtime, modelPath, pcmPath, language));
    this.pending = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private async transcribeNow(
    runtime: SpeechRuntime,
    modelPath: string,
    pcmPath: string,
    language: string | null
  ): Promise<string> {
    const child = await this.ensure(runtime);
    const line = await this.request(child, { model: modelPath, pcm: pcmPath, language });
    const parsed = JSON.parse(line) as { ok?: boolean; text?: string; error?: string };
    if (!parsed.ok) {
      throw new Error(parsed.error || 'The local speech model could not transcribe this audio.');
    }
    return parsed.text || '';
  }

  private async ensure(runtime: SpeechRuntime): Promise<ChildProcessWithoutNullStreams> {
    if (this.child && this.child.exitCode === null && !this.child.killed) return this.child;
    const child = spawn(runtime.python, runtime.pythonArgs, {
      windowsHide: true,
      stdio: 'pipe',
      env: {
        ...process.env,
        PYTHONPATH: runtime.pythonPath,
        PYTHONIOENCODING: 'utf-8',
        PYTHONWARNINGS: 'ignore',
        TRANSCRIBE_LIBRARY: runtime.dll
      }
    });
    this.child = child;
    this.stdoutBuffer = '';
    this.waiters = [];
    child.stdout.on('data', (chunk: Buffer) => {
      this.stdoutBuffer += chunk.toString('utf8');
      this.drain();
    });
    child.once('exit', () => {
      this.child = null;
    });
    const ready = await this.nextLine(30_000);
    if (ready !== 'READY') {
      child.kill();
      this.child = null;
      throw new Error(ready || 'The local speech program did not start.');
    }
    return child;
  }

  private async request(
    child: ChildProcessWithoutNullStreams,
    body: { model: string; pcm: string; language: string | null }
  ): Promise<string> {
    child.stdin.write(`${JSON.stringify(body)}\n`);
    return this.nextLine(180_000);
  }

  private nextLine(timeoutMs: number): Promise<string> {
    const queued = this.takeLine();
    if (queued) return Promise.resolve(queued);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((waiter) => waiter !== onLine);
        reject(new Error('The local speech model took too long.'));
      }, timeoutMs);
      const onLine = (line: string) => {
        clearTimeout(timer);
        resolve(line);
      };
      this.waiters.push(onLine);
    });
  }

  private drain(): void {
    for (;;) {
      const line = this.takeLine();
      if (!line) return;
      const waiter = this.waiters.shift();
      if (waiter) waiter(line);
      else {
        this.stdoutBuffer = `${line}\n${this.stdoutBuffer}`;
        return;
      }
    }
  }

  private takeLine(): string | null {
    const index = this.stdoutBuffer.indexOf('\n');
    if (index < 0) return null;
    const line = this.stdoutBuffer.slice(0, index).trim();
    this.stdoutBuffer = this.stdoutBuffer.slice(index + 1);
    return line || this.takeLine();
  }
}

const worker = new SpeechWorker();

export async function transcribeDownloadedSpeech(params: {
  modelName: string;
  language: LanguagePreference;
  audio: Buffer;
  mimeType: string;
}): Promise<string> {
  const runtime = await findSpeechRuntime();
  if (!runtime) {
    throw new Error(
      `${params.modelName} is saved on this computer, but the local speech program is not installed. A clone does not include it. Choose Browser speech or a cloud model, or install that program on this computer.`
    );
  }

  const library = getModelLibrary();
  const selectedId = await library.selectedId('stt');
  const model = selectedId ? findLibraryModel(selectedId) : null;
  const modelPath = model ? await library.fileFor(model) : null;
  if (!model || !modelPath) {
    throw new Error('Download a speech model and click Use before recording.');
  }

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rubi-speech-'));
  const ext = params.mimeType.includes('wav')
    ? 'wav'
    : params.mimeType.includes('ogg')
      ? 'ogg'
      : params.mimeType.includes('mp4')
        ? 'm4a'
        : 'webm';
  const input = path.join(dir, `capture.${ext}`);
  const pcm = path.join(dir, 'capture.f32');
  try {
    await pipeline(Readable.from(params.audio), createWriteStream(input));
    await runOrThrow('ffmpeg', ['-y', '-i', input, '-ar', '16000', '-ac', '1', '-f', 'f32le', pcm]);
    return await worker.transcribe(runtime, modelPath, pcm, languageCode(params.language));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function runOrThrow(command: string, args: string[]): Promise<void> {
  const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
  });
  const [code] = (await once(child, 'exit')) as [number | null];
  if (code !== 0) {
    throw new Error(stderr.trim().slice(0, 240) || 'Could not prepare the recording for the local speech model.');
  }
}
