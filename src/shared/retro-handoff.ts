import { isRetroItemAccepted } from './retro';
import type { RetroItem, RetroRecord } from './retro';

export const RETRO_HANDOFF_RESUME_PREFIX = '/implement, read ';
export const RETRO_HANDOFF_TO_SPEC_NOTE =
  'Accepted items span multiple Sessions — consider /to-spec to fold them into one spec.';
export const RETRO_HANDOFF_FALLBACK_SLUG = 'retro-handoff';

export interface RetroHandoffRenderOptions {
  readonly path: string;
  readonly spansMultipleSessions?: boolean;
}

export interface RetroHandoffSlugSource {
  readonly projectName?: string | null;
  readonly sessionTitle?: string | null;
}

export function retroHandoffSlug(source: RetroHandoffSlugSource): string {
  return normalizeRetroHandoffSlug(normalizeSlugSource(source));
}

function normalizeSlugSource(source: RetroHandoffSlugSource): string {
  const projectName = source.projectName?.trim() ?? '';
  if (projectName.length > 0) {
    return projectName;
  }
  const sessionTitle = source.sessionTitle?.trim() ?? '';
  return sessionTitle.length > 0 ? sessionTitle : '';
}

export function normalizeRetroHandoffSlug(value: string): string {
  const collapsed = value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .replace(/-{2,}/gu, '-');
  return collapsed.length > 0 ? collapsed : RETRO_HANDOFF_FALLBACK_SLUG;
}

export function retroHandoffAcceptedItems(record: RetroRecord): RetroItem[] {
  return record.items.filter((item) => isRetroItemAccepted(item.acceptedFix));
}

export function retroHandoffResumePrompt(path: string): string {
  return `${RETRO_HANDOFF_RESUME_PREFIX}${path}`;
}

export function renderRetroHandoff(
  record: RetroRecord,
  options: RetroHandoffRenderOptions,
): string {
  const lines: string[] = [retroHandoffResumePrompt(options.path)];
  const context = record.context?.trim() ?? '';
  if (context.length > 0) {
    lines.push('', `Context: ${context}`);
  }
  const accepted = retroHandoffAcceptedItems(record);
  lines.push('', '## Retro Items');
  accepted.forEach((item, index) => {
    lines.push('', `### ${String(index + 1)}. ${item.title}`, '');
    lines.push(`Finding: ${item.finding}`, '');
    lines.push(`Accepted fix: ${item.acceptedFix?.trim() ?? ''}`);
  });
  const remarks = record.remarks?.trim() ?? '';
  if (remarks.length > 0) {
    lines.push('', '## Remarks', '', remarks);
  }
  if (options.spansMultipleSessions === true) {
    lines.push('', RETRO_HANDOFF_TO_SPEC_NOTE);
  }
  return `${lines.join('\n')}\n`;
}
