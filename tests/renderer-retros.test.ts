import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { functionBody } from './helpers/source';

import { retroHandoffResumePrompt } from '../src/shared/retro-handoff';
import {
  createRetroDraft,
  fillRetroDraftRecommendation,
  setRetroDraftFix,
} from '../src/shared/retro';
import type { PendingRetro, RetroRecord } from '../src/shared/retro';
import {
  RETRO_COPY,
  buildRetroEntries,
  canOpenFixingDraftSession,
  retroEntryLabel,
  retroHandoffFileLine,
  retroStatusClass,
} from '../src/renderer/retro-model';

const root = path.resolve(__dirname, '..');
const html = readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
const rendererSource = readFileSync(path.join(root, 'src/renderer/renderer.ts'), 'utf8');
const questionsSource = readFileSync(path.join(root, 'src/renderer/questions.ts'), 'utf8');
const styleSource = readFileSync(path.join(root, 'src/renderer/style.css'), 'utf8');
const sidebarSource = readFileSync(path.join(root, 'src/shared/sidebar.ts'), 'utf8');

const PENDING: PendingRetro = {
  id: 'r-pending',
  context: 'Wrap-up findings',
  createdAt: '2025-01-04T00:00:00.000Z',
  items: [
    {
      title: 'Tighten the seam',
      finding: 'Two modules own the same state.',
      recommendation: 'Move ownership into the store.',
    },
    { title: 'Drop dead copy', finding: 'An obsolete label is still exported.' },
  ],
};

const DISMISSED: RetroRecord = {
  id: 'r-dismissed',
  status: 'Dismissed',
  context: 'Earlier wrap-up',
  items: [
    { title: 'Old first', finding: 'Old finding.' },
    { title: 'Old second', finding: 'Second old finding.' },
  ],
  createdAt: '2025-01-01T00:00:00.000Z',
  resolvedAt: '2025-01-02T00:00:00.000Z',
};

const STALE: RetroRecord = {
  id: 'r-stale',
  status: 'Stale',
  items: [{ title: 'Stale item', finding: 'Stale finding.' }],
  createdAt: '2025-01-02T00:00:00.000Z',
  resolvedAt: '2025-01-03T00:00:00.000Z',
};

const PENDING_RECORD: RetroRecord = {
  id: 'r-pending',
  status: 'Pending',
  items: PENDING.items,
  createdAt: PENDING.createdAt,
};

describe('Retro settled copy', () => {
  it('keeps the exact settled labels verbatim', () => {
    expect(RETRO_COPY.pendingHeader).toBe('Pending Retro');
    expect(RETRO_COPY.recommendationLabel).toBe('Recommendation');
    expect(RETRO_COPY.useRecommendation).toBe('Use recommendation');
    expect(RETRO_COPY.accepted).toBe('Accepted');
    expect(RETRO_COPY.skipped).toBe('Skipped');
    expect(RETRO_COPY.fixAriaPrefix).toBe('Accepted fix for Retro Item ');
    expect(RETRO_COPY.fixPlaceholder).toBe(
      'Write the fix to accept this Retro Item, or leave blank to skip…',
    );
    expect(RETRO_COPY.remarksLabel).toBe('Remarks');
    expect(RETRO_COPY.dismiss).toBe('Dismiss');
    expect(RETRO_COPY.redo).toBe('Submit & redo');
    expect(RETRO_COPY.submit).toBe('Submit');
    expect(RETRO_COPY.additionsHeading).toBe('Your additions — sent for investigation');
    expect(RETRO_COPY.addItem).toBe('+ Add item');
    expect(RETRO_COPY.additionsEmpty).toBe(
      'No additions yet. Use Add item to ask the agent to investigate something on Submit & redo.',
    );
    expect(RETRO_COPY.additionTag).toBe('to investigate — not part of handoff');
    expect(RETRO_COPY.additionsHint).toBe(
      'Retro Additions are never accepted here and never go into the handoff. Use Submit & redo to send them to the agent.',
    );
    expect(RETRO_COPY.additionDescriptionLabel).toBe('Short description');
    expect(RETRO_COPY.additionNoteLabel).toBe('Optional note');
    expect(RETRO_COPY.additionsBlockingHint).toBe(
      'Use Submit & redo to send your additions to the agent first.',
    );
    expect(RETRO_COPY.emptyAcceptedHint).toBe('Accept at least one Retro Item to submit.');
    expect(RETRO_COPY.followUpPrefix).toBe('Open follow-up ');
    expect(RETRO_COPY.retroHandoffTitle).toBe('Retro Handoff');
    expect(RETRO_COPY.handoffFilePrefix).toBe('Handoff file: ');
    expect(RETRO_COPY.openFixingDraftSession).toBe('Open fixing Draft Session');
    expect(RETRO_COPY.showHandoffFile).toBe('Show handoff file');
    expect(RETRO_COPY.staleNote).toBe(
      'Stale — superseded because the Session ended while this Retro was pending. No Retro Handoff was written.',
    );
    expect(RETRO_COPY.dismissedNote).toBe(
      'Dismissed — closed without a Retro Handoff. The agent was told you skipped this Retro.',
    );
    expect(retroHandoffFileLine('/home/user/.pi/agent/handoffs/pocockpit.md')).toBe(
      'Handoff file: /home/user/.pi/agent/handoffs/pocockpit.md',
    );
  });
});

describe('Retro entry helpers', () => {
  it('builds pending first then history newest first, hiding Pending snapshot records', () => {
    const entries = buildRetroEntries(PENDING, [DISMISSED, STALE, PENDING_RECORD]);

    expect(entries.map((entry) => [entry.id, entry.kind, entry.status])).toEqual([
      ['r-pending', 'pending', 'Pending'],
      ['r-stale', 'history', 'Stale'],
      ['r-dismissed', 'history', 'Dismissed'],
    ]);
    expect(entries[0]?.itemCount).toBe(2);
    expect(entries[0]?.meta).toBe('2 items · awaiting your review');
    expect(entries[0]?.snippet).toBe('Tighten the seam');
    expect(entries[1]?.meta).toBe('1 item · superseded while pending');
    expect(entries[2]?.meta).toBe('2 items · skipped without handoff');
    expect(entries.every((entry) => entry.timestamp.length > 0)).toBe(true);
  });

  it('summarises Submitted entries by accepted count', () => {
    const submitted: RetroRecord = {
      id: 'r-submitted',
      status: 'Submitted',
      items: [
        { title: 'Tighten the seam', finding: 'Evidence.', acceptedFix: 'Ship it' },
        { title: 'Drop dead copy', finding: 'Evidence.' },
      ],
      createdAt: '2025-01-01T00:00:00.000Z',
      resolvedAt: '2025-01-02T00:00:00.000Z',
    };
    const entries = buildRetroEntries(null, [submitted]);

    expect(entries[0]?.meta).toBe('2 items · 1 accepted');
  });

  it('links a Redone history entry to its follow-up Retro with a selectable label', () => {
    const redone: RetroRecord = {
      id: 'r-redone',
      status: 'Redone',
      items: [{ title: 'Tighten the seam', finding: 'Evidence.', acceptedFix: 'Ship the seam' }],
      additions: [{ id: 'addition-1', description: 'Check the rail' }],
      followUpId: 'r-pending',
      createdAt: '2025-01-01T00:00:00.000Z',
      resolvedAt: '2025-01-02T00:00:00.000Z',
    };
    const entries = buildRetroEntries(PENDING, [redone, STALE]);
    const redoneEntry = entries.find((entry) => entry.id === 'r-redone');
    const pendingEntry = entries.find((entry) => entry.id === 'r-pending');

    expect(pendingEntry !== undefined ? retroEntryLabel(pendingEntry) : '').toBe('Pending Retro');
    expect(entries[0]?.followUp).toBeUndefined();
    expect(redoneEntry?.followUp).toEqual({ id: 'r-pending', label: 'Pending Retro' });
    expect(redoneEntry?.meta).toBe('1 item · sent back for redo');
    expect(entries.find((entry) => entry.id === 'r-stale')?.followUp).toBeUndefined();
  });

  it('omits the follow-up link when its target Retro is not in the entries', () => {
    const redone: RetroRecord = {
      id: 'r-redone',
      status: 'Redone',
      items: [{ title: 'Tighten the seam', finding: 'Evidence.' }],
      followUpId: 'r-missing',
      createdAt: '2025-01-01T00:00:00.000Z',
      resolvedAt: '2025-01-02T00:00:00.000Z',
    };

    const entries = buildRetroEntries(null, [redone]);

    expect(entries[0]?.followUp).toBeUndefined();
  });

  it('uses the prototype status pill variants shared with Questionnaires', () => {
    expect(retroStatusClass('Pending')).toBe('pending');
    expect(retroStatusClass('Submitted')).toBe('submitted');
    expect(retroStatusClass('Stale')).toBe('stale');
    expect(retroStatusClass('Dismissed')).toBe('dismissed');
    expect(retroStatusClass('Redone')).toBe('redone');
  });

  it('enables the fixing Draft Session action only for Submitted Retros with a Retro Handoff', () => {
    const submitted: RetroRecord = {
      id: 'r-submitted',
      status: 'Submitted',
      items: [{ title: 'Tighten the seam', finding: 'Evidence.', acceptedFix: 'Ship it' }],
      handoffPath: '/home/user/.pi/agent/handoffs/pocockpit.md',
      handoffDocument: '/implement, read /home/user/.pi/agent/handoffs/pocockpit.md\n',
      createdAt: '2025-01-01T00:00:00.000Z',
      resolvedAt: '2025-01-02T00:00:00.000Z',
    };

    const submittedWithoutHandoff: RetroRecord = {
      id: 'r-submitted-no-handoff',
      status: 'Submitted',
      items: [{ title: 'Tighten the seam', finding: 'Evidence.', acceptedFix: 'Ship it' }],
      createdAt: '2025-01-01T00:00:00.000Z',
      resolvedAt: '2025-01-02T00:00:00.000Z',
    };

    expect(canOpenFixingDraftSession(submitted)).toBe(true);
    expect(canOpenFixingDraftSession(submittedWithoutHandoff)).toBe(false);
    expect(canOpenFixingDraftSession({ ...submitted, status: 'Redone' })).toBe(false);
    expect(canOpenFixingDraftSession(PENDING_RECORD)).toBe(false);
    expect(canOpenFixingDraftSession(DISMISSED)).toBe(false);
    expect(canOpenFixingDraftSession(STALE)).toBe(false);
    expect(retroHandoffResumePrompt('/home/user/.pi/agent/handoffs/pocockpit.md')).toBe(
      '/implement, read /home/user/.pi/agent/handoffs/pocockpit.md',
    );
  });

  it('drives accepted/skipped live from the fix field and fills from the recommendation', () => {
    const draft = createRetroDraft(PENDING);
    const filled = fillRetroDraftRecommendation(draft, PENDING, 0);
    expect(filled.fixes).toEqual(['Move ownership into the store.', '']);
    const cleared = setRetroDraftFix(filled, 0, '   ');
    expect(cleared.fixes[0]).toBe('   ');
  });
});

describe('Feedback Tab Retro rendering guards', () => {
  it('renders Retros inside the shared master-detail rail and detail pane', () => {
    const fold = functionBody(questionsSource, 'buildFoldSection');
    expect(fold).toContain('buildRetroEntryRow(');
    expect(fold).toContain('fold-section');
    const detail = functionBody(questionsSource, 'buildDetailContent');
    expect(detail).toContain('buildPendingRetroDetail(');
    expect(detail).toContain('buildRetroRecordDetail(');
    expect(detail).toContain('entry.followUp');
    expect(detail).toContain("selected.section === 'questionnaires'");
    const renderPane = functionBody(questionsSource, 'renderQuestionsPane');
    expect(renderPane).toContain('buildRetroEntries(');
    expect(renderPane).toContain('buildFeedbackRail(');
  });

  it('renders the Pending Retro detail with the exact copy, editable fix fields and live badge', () => {
    const detail = functionBody(questionsSource, 'buildPendingRetroDetail');
    for (const key of [
      'RETRO_COPY.pendingHeader',
      'RETRO_COPY.recommendationLabel',
      'RETRO_COPY.useRecommendation',
      'RETRO_COPY.fixAriaPrefix',
      'RETRO_COPY.fixPlaceholder',
      'RETRO_COPY.remarksLabel',
      'RETRO_COPY.dismiss',
      'RETRO_COPY.redo',
      'RETRO_COPY.submit',
    ]) {
      expect(detail).toContain(key);
    }
    expect(detail).toContain('buildRetroAdditionsSection(pending, actions, syncFooter)');
    expect(detail).toContain('retroDraftCounts(pending, actions.retroDraftFor(pending))');
    expect(detail).toContain('submit.disabled = true');
    expect(detail).toContain('counts.counterHint');
    expect(detail).toContain('counts.blockedReason');
    expect(detail).toContain('actions.redoRetro(pending)');
    expect(detail).toContain('footer.append(hint, dismiss, redo, submit)');
    expect(functionBody(questionsSource, 'retroBadgeText')).toContain('isRetroItemAccepted(');
    expect(detail).toContain('syncRetroCardState(');
    expect(detail).toContain('retro-item-card');
    expect(detail).toContain('retro-item-top');
    expect(detail).toContain('item-state');
    expect(detail).toContain('retro-finding');
    expect(detail).toContain('no-reco-note');
    expect(detail).not.toContain('RETRO_COPY.fixLabel');
    expect(detail).not.toContain('fixLabel');
    expect(detail).not.toContain('field-label');
    expect(questionsSource).not.toContain('Accepted fix — leave blank to skip');
    expect(detail).toContain('fixInput.placeholder = RETRO_COPY.fixPlaceholder');
    expect(detail).toContain('`${RETRO_COPY.fixAriaPrefix}${String(index + 1)}: ${item.title}`');
    expect(detail).toContain('card.append(fixInput)');
    expect(detail).toContain("hint.dataset['role'] = 'submit-hint'");
    expect(detail).toContain("card.dataset['role'] = 'item-card'");
    expect(detail).toContain("badge.dataset['role'] = 'item-badge'");
    expect(detail).toContain("submit.dataset['role'] = 'submit-btn'");
    expect(detail).toContain("createElement('p', 'questionnaire-prompt', item.title)");
    expect(detail.indexOf('pending.items.forEach(')).toBeLessThan(
      detail.indexOf('buildRetroAdditionsSection('),
    );
    expect(detail.indexOf('buildRetroAdditionsSection(')).toBeLessThan(
      detail.indexOf("'questionnaire-remarks retro-remarks'"),
    );
    expect(detail.indexOf("'questionnaire-remarks retro-remarks'")).toBeLessThan(
      detail.indexOf('footer.append(hint, dismiss, redo, submit)'),
    );
    expect(detail).toContain("fixInput.addEventListener('input'");
    expect(detail).toContain('setRetroDraftFix(');
    expect(detail).toContain('fillRetroDraftRecommendation(');
    expect(detail).toContain('setRetroDraftRemarks(');
    expect(detail).toContain('actions.storeRetroDraft(');
    expect(detail).toContain('actions.dismissRetro(pending)');
  });

  it('caps the Retro fix and Remarks inputs at their Retro limits', () => {
    const detail = functionBody(questionsSource, 'buildPendingRetroDetail');
    expect(detail).toContain('fixInput.maxLength = RETRO_FIX_MAX_LENGTH');
    expect(detail).toContain('remarksInput.maxLength = RETRO_REMARKS_MAX_LENGTH');
  });

  it('renders Retro Additions with the settled copy, neutral actions and removal', () => {
    const section = functionBody(questionsSource, 'buildRetroAdditionsSection');
    for (const key of [
      'RETRO_COPY.additionsHeading',
      'RETRO_COPY.additionsHint',
      'RETRO_COPY.addItem',
      'RETRO_COPY.additionsEmpty',
    ]) {
      expect(section).toContain(key);
    }
    expect(section).toContain('addRetroDraftAddition(');
    expect(section).toContain('removeRetroDraftAddition(');
    expect(section).toContain('onChanged()');
    expect(section).toContain('additions-section');
    expect(section).toContain('additions-head');
    expect(section).toContain('additions-head-text');
    expect(section).toContain('additions-title');
    expect(section).toContain('additions-sub');
    expect(section).toContain('additions-empty');
    expect(section).toContain('additions-list');
    const card = functionBody(questionsSource, 'buildRetroAdditionCard');
    for (const key of [
      'RETRO_COPY.additionTag',
      'RETRO_COPY.additionRemove',
      'RETRO_COPY.additionDescriptionLabel',
      'RETRO_COPY.additionDescriptionPlaceholder',
      'RETRO_COPY.additionNoteLabel',
      'RETRO_COPY.additionNotePlaceholder',
    ]) {
      expect(card).toContain(key);
    }
    expect(card).toContain('addition-card');
    expect(card).toContain('addition-card-head');
    expect(card).toContain('addition-tag');
    expect(card).toContain('addition-remove');
    expect(card).toContain("'field-label'");
    expect(card).toContain("'text-input'");
    expect(card).toContain("descriptionInput.type = 'text'");
    expect(card).toContain("noteInput.type = 'text'");
    expect(card).toContain('setRetroDraftAdditionDescription(');
    expect(card).toContain('setRetroDraftAdditionNote(');
    expect(card).not.toContain('isRetroItemAccepted');
    for (const selector of [
      '.additions-section',
      '.additions-head',
      '.additions-head-text',
      '.additions-title',
      '.additions-sub',
      '.additions-empty',
      '.additions-list',
      '.addition-card',
      '.addition-card-head',
      '.addition-tag',
      '.text-input',
    ]) {
      expect(styleSource).toContain(selector);
    }
    const cardCss = /\.addition-card\s*\{([^}]*)\}/u.exec(styleSource)?.[1] ?? '';
    expect(cardCss).toContain('border: 1px solid var(--border);');
  });

  it('wires Submit to the handoff action and renders the fixing Draft Session action', () => {
    const detail = functionBody(questionsSource, 'buildPendingRetroDetail');
    expect(detail).toContain('actions.submitRetro(pending)');
    expect(detail).toContain('submit.disabled = !counts.canSubmit');
    expect(detail).toContain("submit.dataset['submitGating']");
    expect(detail).toContain('retro-submit-error');
    expect(detail).toContain('submitError');
    const panel = functionBody(questionsSource, 'buildRetroHandoffPanel');
    expect(panel).toContain('handoff-panel');
    expect(panel).toContain('handoff-head');
    expect(panel).toContain('handoff-head-text');
    expect(panel).toContain('handoff-title');
    expect(panel).toContain('handoff-meta');
    expect(panel).toContain('handoff-file');
    expect(panel).toContain(
      "createElement('code', '', retroHandoffFileLine(record.handoffPath ?? ''))",
    );
    expect(panel).toContain('open-draft-btn');
    expect(panel).toContain('handoff-details');
    expect(panel).toContain("createElement('details', 'handoff-details')");
    expect(panel).toContain('handoff-prompt');
    expect(panel).toContain('RETRO_COPY.retroHandoffTitle');
    expect(panel).toContain('retroAcceptedCount(record)');
    expect(panel).toContain('RETRO_COPY.openFixingDraftSession');
    expect(panel).toContain('canOpenFixingDraftSession(record)');
    expect(panel).toContain('openDraft.disabled = !canOpenFixingDraftSession(record);');
    expect(panel).toContain('actions.openFixingDraft(record)');
    expect(panel).toContain('RETRO_COPY.showHandoffFile');
    expect(panel).toContain('record.handoffDocument');
    expect(panel).not.toContain('let open = false');
    expect(panel).not.toContain('document.hidden = true');
    expect(panel).not.toContain('aria-expanded');
  });

  it('renders the Submitted Retro record with a closed handoff disclosure', () => {
    const detail = functionBody(questionsSource, 'buildRetroRecordDetail');
    expect(detail).toContain("record.status === 'Submitted'");
    expect(detail).toContain('record.handoffPath');
    expect(detail).toContain('buildRetroHandoffPanel(record, actions)');
    expect(detail).toContain('isRetroItemAccepted(item.acceptedFix)');
    expect(detail).toContain('listedItems.forEach');
    expect(detail).toContain('record-block');
    expect(detail).toContain('record-section-label');
    expect(detail).toContain('RETRO_COPY.acceptedSectionLabel');
    expect(detail).toContain('buildRetroRecordItem(');
    expect(detail).toContain('RETRO_COPY.finalFixLabel');
    expect(detail).toContain('RETRO_COPY.submittedNote');
    expect(detail).toContain('skipped-excluded-note');
    expect(detail).toContain('buildRetroRemarks(record, true)');
    const item = functionBody(questionsSource, 'buildRetroRecordItem');
    expect(item).toContain('record-item-num');
    expect(item).toContain('questionnaire-record-finding');
    expect(item).toContain('questionnaire-record-answer accepted');
    expect(item).toContain('RETRO_COPY.findingPrefix');
    expect(styleSource).toContain('.handoff-panel');
    expect(styleSource).toContain('.handoff-details summary');
    expect(styleSource).toContain('.handoff-file code');
    expect(styleSource).toContain('.handoff-prompt');
    expect(styleSource).not.toContain('.retro-handoff-bar');
  });

  it('renders the Redone record read-only with a follow-up link to its follow-up Retro', () => {
    const detail = functionBody(questionsSource, 'buildRetroRecordDetail');
    expect(detail).toContain('RETRO_COPY.redoneNote');
    expect(detail).toContain('buildRetroReadOnlyFlag(record)');
    expect(detail).toContain('RETRO_COPY.redoneFixLabel');
    expect(detail).toContain('RETRO_COPY.redoneSkipped');
    expect(detail).toContain('buildRetroRecordItem(');
    expect(detail).toContain('buildRetroFollowUpLink(followUp, actions)');
    expect(detail).toContain('buildRetroRecordAddition(');
    expect(detail).toContain('RETRO_COPY.additionsHeading');
    expect(detail).toContain('record-additions');
    const addition = functionBody(questionsSource, 'buildRetroRecordAddition');
    expect(addition).toContain('record-addition');
    expect(addition).toContain('record-addition-desc');
    expect(addition).toContain('record-addition-note');
    const link = functionBody(questionsSource, 'buildRetroFollowUpLink');
    expect(link).toContain('followup-link-row');
    expect(link).toContain('RETRO_COPY.followUpPrefix');
    expect(link).toContain('actions.selectRetro(followUp.id)');
    const content = functionBody(questionsSource, 'buildDetailContent');
    expect(content).toContain('entry.followUp');
  });

  it('renders Dismissed and Stale Retros as read-only summaries with no actions', () => {
    const detail = functionBody(questionsSource, 'buildRetroRecordDetail');
    expect(detail).not.toContain("'textarea'");
    expect(detail).not.toContain("'input'");
    expect(detail).not.toContain('createButton(');
    expect(detail).toContain('buildRetroReadOnlyFlag(record)');
    expect(detail).toContain('RETRO_COPY.staleNote');
    expect(detail).toContain('RETRO_COPY.dismissedNote');
    expect(detail).toContain("record.status === 'Stale'");
    expect(detail).toContain("record.status === 'Dismissed'");
    expect(detail).toContain('RETRO_COPY.staleSectionLabel');
    expect(detail).toContain('RETRO_COPY.dismissedSectionLabel');
    expect(detail).toContain('buildRetroRemarks(record, true)');
    const flag = functionBody(questionsSource, 'buildRetroReadOnlyFlag');
    expect(flag).toContain('RETRO_COPY.readOnlyPrefix');
    expect(flag).toContain('RETRO_COPY.redoneSuffix');
    expect(flag).toContain('RETRO_COPY.noHandoffSuffix');
    expect(flag).toContain('retroAcceptedCount(record)');
    const remarks = functionBody(questionsSource, 'buildRetroRemarks');
    expect(remarks).toContain('record.remarks');
    expect(remarks).toContain('RETRO_COPY.emptyRemarks');
    expect(remarks).toContain('record-empty-remarks');
  });

  it('reuses the Questionnaire status pill classes and keeps the pending accent', () => {
    const pill = functionBody(questionsSource, 'buildRetroStatusPill');
    expect(pill).toContain('buildStatusPill(status, retroStatusClass(status))');
    expect(functionBody(questionsSource, 'buildStatusPill')).toContain('questionnaire-status');
    expect(styleSource).toContain('.questionnaire-status.submitted');
    expect(styleSource).toContain('.questionnaire-status.redone');
    expect(styleSource).toContain('.item-state.accepted');
    expect(styleSource).not.toContain('purple');
  });
});

describe('Feedback Tab Retro wiring', () => {
  it('tracks per-Session Retro snapshots, drafts and subscriptions', () => {
    expect(rendererSource).toContain(
      'const sessionRetros = new Map<string, readonly RetroRecord[]>();',
    );
    expect(rendererSource).toContain('window.pocockpit.onRetroChanged(applyRetroSnapshot);');
    expect(functionBody(rendererSource, 'ensureRetroSnapshot')).toContain(
      'window.pocockpit.getRetroSnapshot(sessionId)',
    );
    const applySnapshot = functionBody(rendererSource, 'applyRetroSnapshot');
    expect(applySnapshot).toContain('sessionRetros.set(snapshot.sessionId, snapshot.records)');
    expect(applySnapshot).toContain("record.status !== 'Pending'");
    expect(applySnapshot).toContain('retroDrafts.delete(record.id)');
    const applyCatalog = functionBody(rendererSource, 'applyCatalog');
    expect(applyCatalog).toContain('ensureRetroSnapshot(snapshot.focusedSessionId)');
    expect(applyCatalog).toContain('pruneResolvedRetroDrafts(snapshot)');
    const dismiss = functionBody(rendererSource, 'dismissPendingRetro');
    expect(dismiss).toContain('window.pocockpit.dismissRetro(sessionId, pending.id)');
    expect(dismiss).toContain('if (!accepted)');
    expect(dismiss).toContain('retroDrafts.delete(pending.id)');
    expect(dismiss).toContain('render(false)');
    const redo = functionBody(rendererSource, 'redoPendingRetro');
    expect(redo).toContain('window.pocockpit.redoRetro(');
    expect(redo).toContain('draft.fixes');
    expect(redo).toContain('draft.remarks');
    expect(redo).toContain('draft.additions');
    expect(redo).toContain('if (!accepted)');
    expect(redo).toContain('retroDrafts.delete(pending.id)');
    expect(redo).toContain('render(false)');
  });

  it('submits a Retro, returns to Terminal on success and shows an inline error on failure', () => {
    expect(rendererSource).toContain('const retroSubmitErrors = new Map<string, string>();');
    const submit = functionBody(rendererSource, 'submitPendingRetro');
    expect(submit).toContain('window.pocockpit.submitRetro(');
    expect(submit).toContain('draft.fixes');
    expect(submit).toContain('draft.remarks');
    expect(submit).toContain('if (!result.ok)');
    expect(submit).toContain('retroSubmitErrors.set(pending.id, result.error)');
    expect(submit).toContain('retroSubmitErrors.delete(pending.id)');
    expect(submit).toContain("activeMainTab = 'terminal'");
    expect(submit).toContain('render(true)');
    const renderPane = functionBody(rendererSource, 'renderQuestionsPaneForFocused');
    expect(renderPane).toContain('submitRetro:');
    expect(renderPane).toContain('void submitPendingRetro(focusedId, entry)');
    expect(renderPane).toContain('retroSubmitError:');
    expect(renderPane).toContain('retroSubmitErrors.delete(entry.id)');
    expect(styleSource).toContain('.retro-submit-error');
    expect(styleSource).toContain('.handoff-panel');
    expect(styleSource).toContain('.handoff-prompt');
    expect(styleSource).toContain('.record-block');
    expect(styleSource).toContain('.record-additions');
    expect(styleSource).toContain('.record-addition');
    expect(styleSource).toContain('.followup-link-row');
    expect(styleSource).toContain('.skipped-excluded-note');
    expect(styleSource).toContain('.record-empty-remarks');
  });

  it('opens the fixing Draft Session from a Submitted Retro with the Resume prompt and target Project', () => {
    const openFixing = functionBody(rendererSource, 'openRetroFixingDraft');
    expect(openFixing).toContain('canOpenFixingDraftSession(record)');
    expect(openFixing).toContain('session?.projectId');
    expect(openFixing).toContain('retroHandoffResumePrompt(');
    expect(openFixing).toContain('leaveDraftThen(');
    expect(openFixing).toContain(
      "openNewSessionDraft(session?.projectId ?? null, prompt, 'questions')",
    );
    expect(openFixing).not.toContain('activeMainTab');
    expect(openFixing).not.toContain('sendDraftFromUi');
    const leaveDraftThen = functionBody(rendererSource, 'leaveDraftThen');
    expect(leaveDraftThen).toContain('shouldConfirmDiscard(draftUi.draft)');
    expect(leaveDraftThen).toContain('draftUi.discardOpen = true');
    const openDraft = functionBody(rendererSource, 'openNewSessionDraft');
    expect(openDraft).toContain('draftForNewSession(');
    expect(openDraft).toContain('draftForTargetProjectWithPrompt(');
    expect(openDraft).toContain('catalog.lastWorkingDirectory');
    expect(openDraft).toContain('showDraft(');
    expect(openDraft.indexOf('if (draftUi.discardOpen)')).toBeLessThan(
      openDraft.indexOf('activeMainTab = mainTab'),
    );
    expect(openDraft.indexOf('activeMainTab = mainTab')).toBeLessThan(
      openDraft.indexOf('showDraft('),
    );
    const renderPane = functionBody(rendererSource, 'renderQuestionsPaneForFocused');
    expect(renderPane).toContain('openFixingDraft:');
    expect(renderPane).toContain('openRetroFixingDraft(focusedId, record)');
    const showDraft = functionBody(rendererSource, 'showDraft');
    expect(showDraft).toContain('render();');
    expect(showDraft).toContain('focusDraftPrompt();');
    const draftPane = functionBody(rendererSource, 'renderDraftPane');
    expect(draftPane).toContain(
      "'Choose a Project and Working Directory, then write the first prompt.'",
    );
    expect(draftPane).toContain("cancel.addEventListener('click', cancelDraft)");
    expect(functionBody(rendererSource, 'cancelDraft')).toContain('clearDraft()');
    expect(functionBody(rendererSource, 'sendDraftFromUi')).toContain(
      'window.pocockpit.sendDraft(request)',
    );
  });

  it('counts Retros and pending Retros on the Feedback tab and auto-expands the Retros section', () => {
    const sync = functionBody(rendererSource, 'syncMainPane');
    expect(sync).toContain('buildRetroEntries(pendingRetro, retroRecords)');
    expect(sync).toContain('questionnaireEntries.length + retroEntries.length');
    expect(sync).toContain('pendingQuestionnaire !== null || pendingRetro !== null');
    const renderPane = functionBody(rendererSource, 'renderQuestionsPaneForFocused');
    expect(renderPane).toContain('updateFeedbackSelection(');
    expect(renderPane).toContain('selectFeedbackEntry(');
    expect(renderPane).toContain('openFeedbackSection(feedbackSections, section)');
    expect(renderPane).toContain('retroCount: retroEntries.length');
    expect(renderPane).toContain('pendingRetroId: retroPending?.id ?? null');
    expect(renderPane).toContain('selected: feedbackSelection.selected');
    expect(renderPane).toContain('dismissRetro:');
    expect(renderPane).toContain('void dismissPendingRetro(focusedId, entry)');
    expect(renderPane).toContain('redoRetro:');
    expect(renderPane).toContain('void redoPendingRetro(focusedId, entry)');
    expect(renderPane).toContain('retroDrafts.set(entry.id, draft)');
    expect(renderPane).toContain('retroPending,');
    expect(renderPane).toContain('retroRecords,');
  });

  it('surfaces a pending Retro on the Session waiting indicator', () => {
    expect(sidebarSource).toContain('session.pendingRetro !== undefined');
    expect(sidebarSource).toContain('session.pendingQuestionnaire !== undefined');
    expect(html).toContain('Feedback <span id="questionnaire-count"');
  });
});
