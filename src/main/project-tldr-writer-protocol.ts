export interface ProjectTldrWriterRunMessage {
  readonly type: 'run';
  readonly prompt: string;
  readonly cwd: string | null;
}

export type ProjectTldrWriterResponseMessage =
  | { readonly type: 'result'; readonly text: string }
  | { readonly type: 'error'; readonly message: string };

const FALLBACK_WRITER_ERROR = 'Project TLDR writer failed.';

export function unwrapUtilityMessage(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  if ('type' in value) {
    return value;
  }
  if ('data' in value) {
    return (value as { readonly data: unknown }).data;
  }
  return value;
}

export function parseProjectTldrWriterRunMessage(
  value: unknown,
): ProjectTldrWriterRunMessage | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (record['type'] !== 'run') {
    return null;
  }
  const prompt = record['prompt'];
  const cwd = record['cwd'];
  if (typeof prompt !== 'string' || prompt.trim().length === 0) {
    return null;
  }
  if (!(cwd === null || cwd === undefined || typeof cwd === 'string')) {
    return null;
  }
  return { type: 'run', prompt, cwd: typeof cwd === 'string' ? cwd : null };
}

export function parseProjectTldrWriterResponseMessage(
  value: unknown,
): ProjectTldrWriterResponseMessage | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const record = value as Record<string, unknown>;
  if (record['type'] === 'result' && typeof record['text'] === 'string') {
    return { type: 'result', text: record['text'] };
  }
  if (record['type'] === 'error') {
    const message = record['message'];
    return {
      type: 'error',
      message: typeof message === 'string' && message.length > 0 ? message : FALLBACK_WRITER_ERROR,
    };
  }
  return null;
}
