import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { functionBody } from './helpers/source';

import { CONVERSATION_COPY } from '../src/shared/conversation';
import type { ConversationSnapshot } from '../src/shared/conversation';
import { IDLE_HINT } from '../src/shared/queue';
import {
  buildConversationViewModel,
  conversationComposerBooting,
} from '../src/renderer/conversation-model';

const root = path.resolve(__dirname, '..');
const rendererSource = readFileSync(path.join(root, 'src/renderer/renderer.ts'), 'utf8');
const conversationSource = readFileSync(path.join(root, 'src/renderer/conversation.ts'), 'utf8');
const styleSource = readFileSync(path.join(root, 'src/renderer/style.css'), 'utf8');

const EMPTY_SNAPSHOT: ConversationSnapshot = {
  sessionId: 's1',
  entries: [],
  pendingQuestionnaire: null,
  pendingRetro: null,
  meter: null,
  working: false,
  legacyTurns: [],
  legacy: false,
};

describe('Conversation booting composer view model', () => {
  it('derives a visible disabled Booting Session… composer with no hint or affordances', () => {
    expect(CONVERSATION_COPY.bootingPlaceholder).toBe('Booting Session…');
    const view = buildConversationViewModel({ snapshot: EMPTY_SNAPSHOT, booting: true });
    expect(view.composer).toEqual({
      placeholder: 'Booting Session…',
      hint: '',
      mode: 'send',
      value: '',
      slashMenu: null,
      disabled: true,
    });
  });

  it('returns the normal idle composer once the runtime is ready', () => {
    const view = buildConversationViewModel({ snapshot: EMPTY_SNAPSHOT, booting: false });
    expect(view.composer?.placeholder).toBe(CONVERSATION_COPY.composerPlaceholder);
    expect(view.composer?.hint).toBe(IDLE_HINT);
    expect(view.composer?.mode).toBe('send');
    expect(view.composer?.disabled).toBeUndefined();
  });

  it('replaces booting with the Session error state', () => {
    expect(conversationComposerBooting({ booting: true })).toBe(true);
    expect(conversationComposerBooting({ booting: true, error: '' })).toBe(true);
    expect(conversationComposerBooting({ booting: true, error: 'pi failed to start' })).toBe(false);
    expect(conversationComposerBooting({ booting: false })).toBe(false);
    expect(conversationComposerBooting(undefined)).toBe(false);
  });
});

describe('Conversation booting composer DOM and renderer wiring', () => {
  it('renders the disabled composer without hint, send, queue or slash affordances', () => {
    const build = functionBody(conversationSource, 'buildComposer');
    expect(build).toContain('prompt.disabled = composer.disabled === true');
    expect(build).toContain('composer.disabled === true');
    expect(build).toContain('conversation-hint');
    expect(build).toContain('conversation-send');
    const update = functionBody(conversationSource, 'updateConversationComposer');
    expect(update).toContain('prompt.disabled = composer.disabled === true');
    expect(update).toContain('prompt.placeholder = composer.placeholder');
  });

  it('wires the focused Session booting flag from the catalog with error replacement', () => {
    const viewForFocused = functionBody(rendererSource, 'conversationViewForFocused');
    expect(viewForFocused).toContain('booting: conversationComposerBooting(session)');
    const booting = functionBody(rendererSource, 'focusConversationComposer');
    expect(booting).toContain('prompt.disabled');
  });

  it('never holds focus in the disabled composer while booting', () => {
    const renderPane = functionBody(rendererSource, 'renderConversationPaneForFocused');
    expect(renderPane).toContain('view.composer.disabled !== true');
    const focusComposer = functionBody(rendererSource, 'focusConversationComposer');
    expect(focusComposer).toContain('if (prompt === null || prompt.disabled)');
    const keyboard = functionBody(conversationSource, 'attachComposerKeyboard');
    expect(keyboard).toContain('composer.disabled === true');
  });

  it('does not spawn runtimes on tab switches', () => {
    const start = rendererSource.indexOf('projectTab.addEventListener');
    const end = rendererSource.indexOf('function selectPendingQuestionnaireForFocusedSession');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const tabWiring = rendererSource.slice(start, end);
    expect(tabWiring).not.toContain('focusSession');
    expect(tabWiring).not.toContain('prepareDraft');
    expect(functionBody(rendererSource, 'switchMainTab')).not.toContain('focusSession');
    expect(functionBody(rendererSource, 'switchMainTab')).not.toContain('prepareDraft');
  });

  it('styles the disabled composer with theme tokens', () => {
    expect(styleSource).toContain('.conversation-prompt:disabled');
  });
});
