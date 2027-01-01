import { describe, expect, it } from 'vitest';

import {
  RETRO_HANDOFF_FALLBACK_SLUG,
  RETRO_HANDOFF_TO_SPEC_NOTE,
  normalizeRetroHandoffSlug,
  renderRetroHandoff,
  retroHandoffResumePrompt,
  retroHandoffSlug,
} from '../src/shared/retro-handoff';
import type { RetroRecord } from '../src/shared/retro';

const HANDOFF_PATH = '/home/tester/.pi/agent/handoffs/pocockpit-retro-ui.md';

const SUBMITTED: RetroRecord = {
  id: 'r-submitted',
  status: 'Submitted',
  context: 'Wrap-up findings',
  items: [
    {
      title: 'Tighten the seam',
      finding: 'Two modules own the same state.',
      recommendation: 'Move ownership into the store.',
      acceptedFix: 'Move ownership into the Retro store.',
    },
    { title: 'Drop dead copy', finding: 'An obsolete label is still exported.' },
    {
      title: 'Cover the writer',
      finding: 'The handoff writer has no failure test.',
      acceptedFix: 'Add a temp-dir writer failure test.',
    },
  ],
  remarks: 'Ship behind the existing flag.',
  handoffPath: HANDOFF_PATH,
  handoffDocument: 'stored document',
  createdAt: '2026-12-30T10:00:00.000Z',
  resolvedAt: '2026-12-30T10:05:00.000Z',
};

describe('Retro Handoff slug', () => {
  it('prefers the Project name and falls back to the Session title', () => {
    expect(retroHandoffSlug({ projectName: 'Pocockpit', sessionTitle: 'Retro UI' })).toBe(
      'pocockpit',
    );
    expect(retroHandoffSlug({ projectName: null, sessionTitle: 'Retro UI' })).toBe('retro-ui');
    expect(retroHandoffSlug({ projectName: '  ', sessionTitle: 'Retro UI' })).toBe('retro-ui');
  });

  it('collapses punctuation, Unicode and repeated separators', () => {
    expect(normalizeRetroHandoffSlug('Pocockpit — Retro UI! (v2)')).toBe('pocockpit-retro-ui-v2');
    expect(normalizeRetroHandoffSlug('Café Ångström 项目 #3')).toBe('cafe-angstrom-3');
    expect(normalizeRetroHandoffSlug('---***---')).toBe(RETRO_HANDOFF_FALLBACK_SLUG);
    expect(retroHandoffSlug({})).toBe(RETRO_HANDOFF_FALLBACK_SLUG);
  });
});

describe('Retro Handoff renderer', () => {
  it('starts with the one-line resume prompt and includes context, accepted items and Remarks', () => {
    const document = renderRetroHandoff(SUBMITTED, { path: HANDOFF_PATH });

    expect(document.startsWith(retroHandoffResumePrompt(HANDOFF_PATH))).toBe(true);
    expect(document.split('\n')[0]).toBe(`/implement, read ${HANDOFF_PATH}`);
    expect(document).toContain('Context: Wrap-up findings');
    expect(document).toContain('### 1. Tighten the seam');
    expect(document).toContain('Finding: Two modules own the same state.');
    expect(document).toContain('Accepted fix: Move ownership into the Retro store.');
    expect(document).toContain('### 2. Cover the writer');
    expect(document).toContain('Accepted fix: Add a temp-dir writer failure test.');
    expect(document).toContain('## Remarks');
    expect(document).toContain('Ship behind the existing flag.');
  });

  it('excludes skipped Retro Items and Retro Additions', () => {
    const document = renderRetroHandoff(
      {
        ...SUBMITTED,
        additions: [{ id: 'addition-1', description: 'Check the rail layout' }],
      },
      { path: HANDOFF_PATH },
    );

    expect(document).not.toContain('Drop dead copy');
    expect(document).not.toContain('An obsolete label is still exported.');
    expect(document).not.toContain('Check the rail layout');
    expect(document).not.toContain('Retro Addition');
  });

  it('omits the /to-spec note unless the accepted set spans multiple Sessions', () => {
    const single = renderRetroHandoff(SUBMITTED, { path: HANDOFF_PATH });
    const multi = renderRetroHandoff(SUBMITTED, {
      path: HANDOFF_PATH,
      spansMultipleSessions: true,
    });

    expect(single).not.toContain('/to-spec');
    expect(multi).toContain('/to-spec');
    expect(multi).toContain(RETRO_HANDOFF_TO_SPEC_NOTE);
    expect(multi.endsWith(`${RETRO_HANDOFF_TO_SPEC_NOTE}\n`)).toBe(true);
  });

  it('omits context and Remarks when they are absent', () => {
    const withoutContext: RetroRecord = {
      id: SUBMITTED.id,
      status: SUBMITTED.status,
      items: SUBMITTED.items,
      createdAt: SUBMITTED.createdAt,
      resolvedAt: '2026-12-30T10:05:00.000Z',
    };
    const document = renderRetroHandoff(withoutContext, { path: HANDOFF_PATH });

    expect(document).not.toContain('Context:');
    expect(document).not.toContain('## Remarks');
  });
});
