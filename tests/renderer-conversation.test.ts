import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { functionBody } from './helpers/source';

import { CONVERSATION_COPY } from '../src/shared/conversation';
import type { ConversationSnapshot } from '../src/shared/conversation';
import { IDLE_HINT, QUEUE_HINT } from '../src/shared/queue';
import { buildConversationViewModel } from '../src/renderer/conversation-model';
import {
  COMPOSER_PROMPT_MAX_HEIGHT,
  COMPOSER_PROMPT_MIN_HEIGHT,
  composerPromptHeight,
  resizeComposerPrompt,
} from '../src/renderer/composer-prompt';

const root = path.resolve(__dirname, '..');
const html = readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
const rendererSource = readFileSync(path.join(root, 'src/renderer/renderer.ts'), 'utf8');
const conversationSource = readFileSync(path.join(root, 'src/renderer/conversation.ts'), 'utf8');
const composerPromptSource = readFileSync(
  path.join(root, 'src/renderer/composer-prompt.ts'),
  'utf8',
);
const modelSource = readFileSync(path.join(root, 'src/renderer/conversation-model.ts'), 'utf8');
const styleSource = readFileSync(path.join(root, 'src/renderer/style.css'), 'utf8');
const preloadSource = readFileSync(path.join(root, 'src/preload/index.ts'), 'utf8');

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

describe('Conversation copy and pure view model', () => {
  it('pins the settled Conversation copy verbatim', () => {
    expect(CONVERSATION_COPY.tabLabel).toBe('Conversation');
    expect(CONVERSATION_COPY.humanLabel).toBe('You');
    expect(CONVERSATION_COPY.agentLabel).toBe('Agent');
    expect(CONVERSATION_COPY.legacyLabel).toBe('Legacy transcript · Earlier turn · read-only');
    expect(CONVERSATION_COPY.working).toBe('Working…');
    expect(CONVERSATION_COPY.empty).toBe('No conversation yet');
    expect(CONVERSATION_COPY.composerPlaceholder).toBe('Describe what should happen next…');
    expect(CONVERSATION_COPY.silentTurn).toBe(
      'The agent ended its turn without a conversation message.',
    );
    expect(CONVERSATION_COPY.retroSummary).toBe('3 reflection questions · ready when you are');
    expect(CONVERSATION_COPY.idleHint).toBe(IDLE_HINT);
    expect(CONVERSATION_COPY.queueHint).toBe(QUEUE_HINT);
    expect(CONVERSATION_COPY.answerInFeedback).toBe('Answer in Feedback');
    expect(CONVERSATION_COPY.openRetroInFeedback).toBe('Open Retro in Feedback');
    expect(CONVERSATION_COPY.viewInFeedback).toBe('View in Feedback →');
  });

  it('keeps the Conversation view model pure with no DOM access', () => {
    expect(modelSource).not.toContain('document.');
    expect(modelSource).not.toContain('window.');
    expect(modelSource).not.toContain('innerHTML');
    expect(modelSource).toContain("from '../shared/conversation'");
    expect(modelSource).toContain("from '../shared/queue'");
  });

  it('builds the empty state, legacy block and pending card through the shared copy', () => {
    const empty = buildConversationViewModel({ snapshot: EMPTY_SNAPSHOT });
    expect(empty.state).toBe('empty');
    expect(empty.emptyTitle).toBe('No conversation yet');
    expect(empty.composer?.placeholder).toBe('Describe what should happen next…');
    expect(empty.composer?.hint).toBe('Enter sends · Shift+Enter for a new line');

    const pending = buildConversationViewModel({
      snapshot: {
        ...EMPTY_SNAPSHOT,
        pendingQuestionnaire: {
          id: 'q1',
          createdAt: '2026-01-04T14:07:00.000Z',
          questions: [{ prompt: 'Which tab?' }, { prompt: 'Which copy?' }],
        },
      },
    });
    expect(pending.state).toBe('questionnaire');
    expect(pending.composer).toBeNull();
    expect(pending.items[0]?.action?.label).toBe('Answer in Feedback');

    const legacy = buildConversationViewModel({
      snapshot: {
        ...EMPTY_SNAPSHOT,
        legacy: true,
        legacyTurns: [{ role: 'user', text: 'Old prompt' }],
      },
    });
    expect(legacy.legacy?.label).toBe('Legacy transcript · Earlier turn · read-only');
    expect(legacy.legacy?.turns[0]?.label).toBe('You');
  });
});

describe('Conversation tab strip and pane shell', () => {
  it('orders tabs Project | Conversation | Feedback | Artifacts | Sandboxes | Terminal', () => {
    const ids = [...html.matchAll(/<button[^>]*id="(tab-[^"]+)"/gu)].map((match) => match[1]);
    expect(ids).toEqual([
      'tab-project',
      'tab-conversation',
      'tab-questions',
      'tab-artifacts',
      'tab-sandboxes',
      'tab-terminal',
    ]);
    expect(html).toMatch(
      /<button\s+id="tab-conversation"[\s\S]*?role="tab"[\s\S]*?aria-controls="conversation-pane"[\s\S]*?>\s*Conversation\s*<\/button>/u,
    );
    expect(html).toMatch(
      /<section\s+id="conversation-pane"\s+class="conversation-pane"\s+role="tabpanel"\s+aria-label="Conversation"\s+hidden\s*>/u,
    );
  });

  it('keeps Feedback badge, Artifacts and Sandboxes count pills and Terminal last', () => {
    expect(html).toContain('<span id="questionnaire-count" class="tab-count">0</span>');
    expect(html).toContain('<span id="artifact-count" class="tab-count">0</span>');
    expect(html).toContain('<span id="sandbox-count" class="tab-count">0</span>');
    const questionsPane = html.indexOf('id="questions-pane"');
    const artifactsPane = html.indexOf('id="artifacts-pane"');
    const sandboxesPane = html.indexOf('id="sandboxes-pane"');
    expect(questionsPane).toBeLessThan(artifactsPane);
    expect(artifactsPane).toBeLessThan(sandboxesPane);
    expect(html.indexOf('id="tab-conversation"')).toBeLessThan(html.indexOf('id="tab-terminal"'));
  });
});

describe('Conversation renderer wiring', () => {
  it('starts on Conversation, lands focused Sessions there and wires the tab click', () => {
    expect(rendererSource).toMatch(/let activeMainTab: MainTab = 'conversation';/u);
    const initial = functionBody(rendererSource, 'initialMainTabForFocused');
    expect(initial).toContain('mainTabVisibility(');
    expect(initial).toContain('.defaultTab');
    expect(initial).not.toContain("return 'project';");
    expect(initial).not.toContain("return 'terminal';");
    expect(rendererSource).toContain(
      "conversationTab.addEventListener('click', () => {\n  switchMainTab('conversation');\n  render();\n});",
    );
    expect(rendererSource).toContain("const conversationTab = getButton('tab-conversation');");
    expect(rendererSource).toContain("const conversationPane = getElement('conversation-pane');");
  });

  it('fetches a Conversation snapshot once per Session with retry and subscribes to changes', () => {
    expect(rendererSource).toContain(
      'const sessionConversations = new Map<string, ConversationSnapshot>();',
    );
    expect(rendererSource).toContain('const conversationSnapshotRequested = new Set<string>();');
    expect(rendererSource).toContain(
      'window.pocockpit.onConversationChanged(applyConversationSnapshot);',
    );
    const ensure = functionBody(rendererSource, 'ensureConversationSnapshot');
    expect(ensure).toContain('conversationSnapshotRequested.has(sessionId)');
    expect(ensure).toContain('conversationSnapshotRequested.add(sessionId)');
    expect(ensure).toContain('window.pocockpit.getConversationSnapshot(sessionId)');
    const catchIndex = ensure.indexOf('.catch(');
    expect(catchIndex).toBeGreaterThan(-1);
    expect(ensure.indexOf('conversationSnapshotRequested.delete(sessionId)')).toBeGreaterThan(
      catchIndex,
    );
    const applySnapshot = functionBody(rendererSource, 'applyConversationSnapshot');
    expect(applySnapshot).toContain('sessionConversations.set(snapshot.sessionId, snapshot)');
    expect(applySnapshot).toContain('snapshot.sessionId === catalog.focusedSessionId');
    expect(applySnapshot).toContain('render(false)');
    expect(applySnapshot).not.toContain('render(true)');
    expect(applySnapshot).not.toContain('activeMainTab');
    const applyCatalog = functionBody(rendererSource, 'applyCatalog');
    expect(applyCatalog).toContain('ensureConversationSnapshot(snapshot.focusedSessionId)');
    expect(applyCatalog).toContain('resetConversationComposerState()');
  });

  it('renders the Conversation branch in the main pane and hides it on every other tab', () => {
    const sync = functionBody(rendererSource, 'syncMainPane');
    expect(sync).toContain(
      "conversationTab.classList.toggle('active', activeTab === 'conversation');",
    );
    expect(sync).toContain(
      "conversationTab.setAttribute('aria-selected', String(activeTab === 'conversation'));",
    );
    expect(sync).toContain("if (activeTab === 'conversation') {");
    expect(sync).toContain('renderConversationPaneForFocused(focusedId, focusTerminal);');
    expect(sync).toContain('queuePanel.hidden = true;');
    expect(functionBody(rendererSource, 'renderQueuePanel')).toContain(
      "if (activeMainTab === 'conversation') {",
    );
    expect(sync).toContain('hideConversationPane();');
    expect(functionBody(rendererSource, 'hideConversationPane')).toContain(
      'conversationPane.hidden = true;',
    );
    expect(functionBody(rendererSource, 'hideFocusedContentPanes')).toContain(
      'hideConversationPane();',
    );
    const renderPane = functionBody(rendererSource, 'renderConversationPaneForFocused');
    const viewForFocused = functionBody(rendererSource, 'conversationViewForFocused');
    expect(viewForFocused).toContain('buildConversationViewModel({');
    expect(viewForFocused).toContain('generating: session?.generating === true');
    expect(viewForFocused).toContain('queue: session?.queue');
    expect(viewForFocused).toContain(
      'steeringSent: conversationUi.steeringSessionId === sessionId',
    );
    expect(renderPane).toContain('renderConversationPane(conversationPane, view, actions)');
    expect(renderPane).toContain("'#conversation-prompt'");
  });

  it('sends Conversation messages through the bridge with send, queue and steer modes', () => {
    const send = functionBody(rendererSource, 'performConversationSend');
    expect(send).toContain('window.pocockpit.sendConversationMessage(sessionId, resolved, mode)');
    expect(send).toContain("mode === 'steer'");
    expect(send).toContain('conversationUi.steeringSessionId = sessionId');
    expect(send).toContain('CONVERSATION_STEERING_CHIP_MS');
    expect(send).toContain('conversationUi.steeringSessionId = null');
    expect(send).toContain('render(false)');
    expect(send).toContain('focusConversationComposer(true)');
    expect(rendererSource).toContain('const CONVERSATION_STEERING_CHIP_MS = 4000;');
    expect(conversationSource).toContain("'Steering sent'");
    const model = functionBody(rendererSource, 'conversationComposerMode');
    expect(model).toContain("return working ? 'queue' : 'send';");
  });

  it('guards the Conversation composer against double submit while a send is in flight', () => {
    const send = functionBody(rendererSource, 'performConversationSend');
    expect(send).toContain('conversationUi.sending');
    expect(send).toContain('conversationUi.sending = true;');
    expect(send).toContain('conversationUi.sending = false;');
    const reset = functionBody(rendererSource, 'resetConversationComposerState');
    expect(reset).toContain('conversationUi.sending = false;');
  });

  it('opens Feedback from pending and resolved Conversation card actions', () => {
    const open = functionBody(rendererSource, 'openQuestionsFromConversation');
    expect(open).toContain('selectPendingQuestionnaireForFocusedSession()');
    expect(open).toContain('action.questionnaireId');
    expect(open).toContain("switchMainTab('questions')");
    expect(open).toContain('render()');
  });

  it('keeps the current tab after submitting or dismissing a Questionnaire', () => {
    const submit = functionBody(rendererSource, 'submitPendingQuestionnaire');
    const dismiss = functionBody(rendererSource, 'dismissPendingQuestionnaire');
    expect(submit).not.toContain('activeMainTab');
    expect(dismiss).not.toContain('activeMainTab');
    expect(submit).not.toContain("'terminal'");
    expect(dismiss).not.toContain("'terminal'");
  });

  it('wires the slash menu navigation and Enter completion to the shared draft-command helpers', () => {
    const slash = functionBody(rendererSource, 'handleConversationSlashMenuKey');
    expect(slash).toContain("event.key === 'Escape'");
    expect(slash).toContain("event.key === 'ArrowDown' || event.key === 'ArrowUp'");
    expect(slash).toContain("event.key === 'Tab'");
    expect(slash).toContain("event.key === 'Enter'");
    expect(slash).toContain('acceptConversationSlashCommand(prompt, selected)');
    expect(slash).toContain('performConversationSend(');
    expect(functionBody(rendererSource, 'ensureConversationCommands')).toContain(
      '.prepareDraft(directory, null)',
    );
    expect(rendererSource).toContain('acceptConversationSlashCommand(');
    expect(rendererSource).toContain('resolveConversationSendPrompt(');
    expect(rendererSource).toContain('conversationSlashMenuFor(');
  });

  it('preserves the Draft Session composer-only main pane with the tab bar hidden', () => {
    const sync = functionBody(rendererSource, 'syncMainPane');
    const draftBranch = sync.slice(
      sync.indexOf("if (paneMode === 'draft') {"),
      sync.indexOf("if (paneMode === 'project-overview') {"),
    );
    expect(draftBranch).toContain('mainTabs.hidden = true;');
    expect(draftBranch).toContain('hideFocusedContentPanes();');
    expect(draftBranch).toContain('draftPane.hidden = false;');
    expect(rendererSource).toContain("prompt.placeholder = 'Describe what pi should do…';");
  });
});

describe('Conversation DOM view module', () => {
  it('renders the header, thread, legacy, working, pending and composer from the view model', () => {
    const render = functionBody(conversationSource, 'renderConversationPane');
    expect(render).toContain('buildHeader(view)');
    expect(render).toContain('buildLegacy(view.legacy)');
    expect(render).toContain('buildItem(item, actions)');
    expect(render).toContain('view.working');
    expect(render).toContain('view.workingLabel');
    expect(render).toContain('buildComposer(view, actions)');
    expect(render).toContain('view.emptyTitle');
    expect(render).toContain('CONVERSATION_COPY.empty');
    expect(conversationSource).not.toContain('innerHTML');
    expect(functionBody(conversationSource, 'buildLegacy')).toContain('conversation-legacy-label');
    expect(functionBody(conversationSource, 'buildPendingCard')).toContain(
      'conversation-card-action',
    );
    expect(functionBody(conversationSource, 'buildResolved')).toContain('conversation-link');
    expect(functionBody(conversationSource, 'buildComposer')).toContain('composer.placeholder');
    expect(functionBody(conversationSource, 'buildComposerBar')).toContain('composer.hint');
  });

  it('handles composer keys with IME guard, Enter/Shift+Enter/Alt+Enter and slash acceptance', () => {
    const keyboard = functionBody(conversationSource, 'attachComposerKeyboard');
    expect(keyboard).toContain("prompt.addEventListener('keydown'");
    expect(keyboard).toContain('event.isComposing');
    expect(keyboard).toContain('actions.onSlashMenuKey(event)');
    expect(keyboard).toContain('translateConversationComposerKey({');
    expect(keyboard).toContain('insertComposerNewline(prompt, actions)');
    expect(keyboard).toContain('actions.onSend(prompt.value, action)');
    expect(functionBody(conversationSource, 'insertComposerNewline')).toContain('setRangeText');
    const slashMenu = functionBody(conversationSource, 'buildSlashMenu');
    expect(slashMenu).toContain('conversation-slash-menu');
    expect(slashMenu).toContain('renderSlashMenuContent(menu, composer.slashMenu');
    expect(slashMenu).toContain('actions.onAcceptSlash');
    const sharedSlash = functionBody(conversationSource, 'renderSlashMenuContent');
    expect(sharedSlash).toContain('slash-command');
    expect(sharedSlash).toContain('onAccept(command)');
    expect(sharedSlash).toContain('Loading commands…');
    expect(sharedSlash).toContain('No matching commands');
    const draftSlash = functionBody(rendererSource, 'updateSlashMenu');
    expect(draftSlash).toContain('renderSlashMenuContent(');
    expect(draftSlash).not.toContain('Loading commands…');
  });

  it('renders the pending card note once and puts Working… before the pending card', () => {
    const pending = functionBody(conversationSource, 'buildPendingCard');
    expect(pending).toContain('conversation-pending-note');
    expect(pending).not.toContain('conversation-pending-context');
    expect(pending).not.toContain('item.context');
    const render = functionBody(conversationSource, 'renderConversationPane');
    expect(render.indexOf('if (view.working)')).toBeGreaterThan(-1);
    expect(render.indexOf('if (isPendingCard(item))')).toBeGreaterThan(
      render.indexOf('if (view.working)'),
    );
    expect(render).toContain('conversation-empty-body');
    expect(render).toContain('view.emptyBody');
  });

  it('renders Working… above queued thread entries while working', () => {
    const render = functionBody(conversationSource, 'renderConversationPane');
    const workingIndex = render.indexOf('if (view.working)');
    const queuedIndex = render.indexOf(
      'if (!isPendingCard(item) && view.working && item.queued === true)',
    );
    expect(workingIndex).toBeGreaterThan(-1);
    expect(queuedIndex).toBeGreaterThan(workingIndex);
    expect(render.indexOf('if (isPendingCard(item))')).toBeGreaterThan(queuedIndex);
    expect(render).toContain('view.working && item.queued === true');
    expect(functionBody(conversationSource, 'threadSignature')).toContain('item.queued === true');
  });

  it('renders the queued tray inside the composer with a Remove action', () => {
    const tray = functionBody(conversationSource, 'buildQueueTray');
    expect(tray).toContain('view.queue.count');
    expect(tray).toContain('view.queue.label');
    expect(tray).toContain('Queued messages');
    expect(tray).toContain("'Remove'");
    expect(tray).toContain('actions.onRemoveQueued(item.kind, item.index, item.text)');
    expect(functionBody(conversationSource, 'buildComposer')).toContain(
      'buildQueueTray(view, actions)',
    );
    expect(functionBody(conversationSource, 'buildComposer')).toContain('inner.append(tray)');
  });

  it('preserves scroll position and scrolls to the bottom only for new thread content', () => {
    const render = functionBody(conversationSource, 'renderConversationPane');
    expect(render).toContain('previousScroll');
    expect(render).toContain('wasAtBottom');
    expect(render).toContain('threadSignature(view)');
    expect(render).toContain('scroll.scrollTop = scroll.scrollHeight');
    expect(render).toContain('scroll.scrollTop = previousTop');
    const update = functionBody(conversationSource, 'updateConversationComposer');
    expect(update).toContain('buildSlashMenu(composer, actions)');
    expect(update).toContain('send.disabled');
    expect(update).not.toContain('replaceChildren');
    const input = functionBody(rendererSource, 'handleConversationComposerInput');
    expect(input).toContain('patchConversationComposerForFocused()');
    expect(input).not.toContain('render(false)');
    expect(functionBody(rendererSource, 'patchConversationComposerForFocused')).toContain(
      'updateConversationComposer(',
    );
  });

  it('renders the pending card as the only prompt without a paused bar', () => {
    expect(conversationSource).not.toContain('va-paused');
    expect(conversationSource).not.toContain('paused-strip');
    expect(conversationSource).not.toContain('composer is paused');
    expect(conversationSource).not.toContain('Open Questions');
    expect(conversationSource).not.toContain('Open Feedback');
    expect(conversationSource).not.toContain('terminal-waiting');
  });
});

describe('Conversation composer slash menu visibility and prompt sizing', () => {
  it('mounts the slash menu beside the overflow-hidden composer box, not inside it', () => {
    const build = functionBody(conversationSource, 'buildComposer');
    expect(build).toContain("createElement('div', 'conversation-composer-field')");
    const menuAppend = build.indexOf('field.append(buildSlashMenu(composer, actions))');
    const boxAppend = build.indexOf('field.append(box)');
    expect(menuAppend).toBeGreaterThan(-1);
    expect(boxAppend).toBeGreaterThan(menuAppend);
    expect(build).toContain('inner.append(field)');
    expect(build).not.toContain('box.append(buildSlashMenu(composer, actions))');

    const update = functionBody(conversationSource, 'updateConversationComposer');
    expect(update).toContain(
      "container.querySelector<HTMLElement>('.conversation-composer-field')",
    );
    expect(update).toContain("field.querySelector('.conversation-slash-menu')");
    expect(update).toContain('field.prepend(menu)');
    expect(update).not.toContain('box.prepend(menu)');
    expect(update).toContain('buildSlashMenu(composer, actions)');
  });

  it('floats the Conversation slash menu above the composer with scrolling and theme tokens', () => {
    const field = /\.conversation-composer-field\s*\{([^}]*)\}/u.exec(styleSource)?.[1] ?? '';
    expect(field).toContain('position: relative');
    const menu = /\.conversation-slash-menu\s*\{([^}]*)\}/u.exec(styleSource)?.[1] ?? '';
    expect(menu).toContain('position: absolute');
    expect(menu).toContain('bottom: calc(100% + 6px)');
    expect(menu).toContain('z-index: 40');
    expect(menu).toContain('max-height: min(300px, 45vh)');
    expect(menu).toContain('box-shadow: 0 12px 30px var(--shadow)');
    expect(menu).not.toMatch(/\bbackground:/u);
    expect(menu).not.toMatch(/\bborder:/u);
    const sharedMenu = /\n\.slash-menu\s*\{([^}]*)\}/u.exec(styleSource)?.[1] ?? '';
    expect(sharedMenu).toContain('overflow-y: auto');
    expect(sharedMenu).toContain('max-height: 240px');
    expect(sharedMenu).toContain('background: var(--surface)');
    expect(sharedMenu).toContain('border: 1px solid var(--border-strong)');
    const box = /\.conversation-composer-box\s*\{([^}]*)\}/u.exec(styleSource)?.[1] ?? '';
    expect(box).toContain('overflow: hidden');
    expect(box).toContain('var(--surface)');
  });

  it('sizes the Conversation prompt full width and auto-grows it between two and eight lines', () => {
    const prompt = /\.conversation-prompt\s*\{([^}]*)\}/u.exec(styleSource)?.[1] ?? '';
    expect(prompt).toContain('width: 100%');
    expect(prompt).toContain(`min-height: ${String(COMPOSER_PROMPT_MIN_HEIGHT)}px`);
    expect(prompt).toContain(`max-height: ${String(COMPOSER_PROMPT_MAX_HEIGHT)}px`);
    expect(prompt).toContain('line-height: 1.5');
    expect(prompt).toContain('overflow-y: auto');
    expect(prompt).toContain('var(--text)');

    const resize = functionBody(composerPromptSource, 'resizeComposerPrompt');
    expect(resize).toContain("prompt.style.height = 'auto'");
    expect(resize).toContain('prompt.scrollHeight');
    expect(resize).toContain('composerPromptHeight(');

    const build = functionBody(conversationSource, 'buildComposer');
    const inputListener = build.slice(build.indexOf("prompt.addEventListener('input'"));
    expect(inputListener).toContain('resizeComposerPrompt(prompt)');
    expect(functionBody(conversationSource, 'insertComposerNewline')).toContain(
      'resizeComposerPrompt(prompt)',
    );
    expect(functionBody(conversationSource, 'updateConversationComposer')).toContain(
      'resizeComposerPrompt(prompt)',
    );
    expect(functionBody(conversationSource, 'renderConversationPane')).toContain(
      'resizeComposerPrompt(',
    );
  });

  it('clamps the prompt height between the two-line floor and the eight-line ceiling', () => {
    expect(COMPOSER_PROMPT_MIN_HEIGHT).toBe(59);
    expect(COMPOSER_PROMPT_MAX_HEIGHT).toBe(176);
    expect(composerPromptHeight(0)).toBe(COMPOSER_PROMPT_MIN_HEIGHT);
    expect(composerPromptHeight(40)).toBe(COMPOSER_PROMPT_MIN_HEIGHT);
    expect(composerPromptHeight(80.2)).toBe(81);
    expect(composerPromptHeight(118)).toBe(118);
    expect(composerPromptHeight(900)).toBe(COMPOSER_PROMPT_MAX_HEIGHT);
    expect(composerPromptHeight(Number.NaN)).toBe(COMPOSER_PROMPT_MIN_HEIGHT);
  });

  it('grows the prompt element from its scroll height and clamps it to the ceiling', () => {
    const element = { style: { height: '' }, scrollHeight: 0 };

    resizeComposerPrompt(element);
    expect(element.style.height).toBe(`${String(COMPOSER_PROMPT_MIN_HEIGHT)}px`);

    element.scrollHeight = 118;
    resizeComposerPrompt(element);
    expect(element.style.height).toBe('118px');

    element.scrollHeight = 640;
    resizeComposerPrompt(element);
    expect(element.style.height).toBe(`${String(COMPOSER_PROMPT_MAX_HEIGHT)}px`);
  });
});

describe('Conversation styles', () => {
  it('styles the header meter, thread, cards, legacy block, composer, queue and steering chip with tokens', () => {
    for (const selector of [
      '.conversation-pane',
      '.conversation-header',
      '.conversation-meter',
      '.conversation-meter.incomplete',
      '.conversation-scroll',
      '.conversation-thread',
      '.conversation-bubble',
      '.conversation-bubble.human',
      '.conversation-who',
      '.conversation-time',
      '.conversation-text',
      '.conversation-silent',
      '.conversation-resolved',
      '.conversation-link',
      '.conversation-legacy',
      '.conversation-legacy-label',
      '.conversation-legacy-turn',
      '.conversation-empty',
      '.conversation-empty-title',
      '.conversation-working',
      '.conversation-card',
      '.conversation-pending-head',
      '.conversation-pill',
      '.conversation-pending-title',
      '.conversation-pending-note',
      '.conversation-pending-questions',
      '.conversation-card-action',
      '.conversation-composer',
      '.conversation-composer-box',
      '.conversation-prompt',
      '.conversation-composer-bar',
      '.conversation-hint',
      '.conversation-steer-chip',
      '.conversation-slash-menu',
      '.conversation-empty-body',
      '.conversation-queue-tray',
      '.conversation-queue-head',
      '.conversation-queue-pill',
      '.conversation-queue-title',
      '.conversation-queue-row',
      '.conversation-queue-text',
      '.conversation-queue-remove',
    ]) {
      expect(styleSource).toContain(selector);
    }
    const thread = /\.conversation-thread\s*\{([^}]*)\}/u.exec(styleSource)?.[1] ?? '';
    expect(thread).toContain('max-width: 680px');
    expect(styleSource).not.toContain('.conversation-detail-column');
    expect(styleSource).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*conversation-blink/u,
    );
    const composerBox = /\.conversation-composer-box\s*\{([^}]*)\}/u.exec(styleSource)?.[1] ?? '';
    expect(composerBox).toContain('var(--surface)');
    const prompt = /\.conversation-prompt\s*\{([^}]*)\}/u.exec(styleSource)?.[1] ?? '';
    expect(prompt).toContain('var(--text)');
    const conversationCss = styleSource.slice(styleSource.indexOf('/* Conversation Tab */'));
    expect(conversationCss).not.toMatch(/#[0-9a-fA-F]{3,8}\b/u);
    expect(conversationCss).not.toMatch(/\brgba?\(/u);
    expect(conversationCss).toContain('var(--accent)');
    expect(conversationCss).toContain('var(--amber)');
    expect(conversationCss).toContain('var(--green)');
    expect(conversationCss).toContain('var(--text-muted)');
  });
});

describe('Conversation snapshot fetch failures', () => {
  it('rejects IPC failures and malformed payloads instead of caching an empty snapshot', () => {
    const start = preloadSource.indexOf('async getConversationSnapshot(');
    expect(start).toBeGreaterThan(-1);
    const preload = preloadSource.slice(
      start,
      preloadSource.indexOf('async sendConversationMessage', start),
    );
    expect(preload).not.toContain('EMPTY_CONVERSATION_SNAPSHOT');
    expect(preload).toContain('parseConversationSnapshot(payload)');
    expect(preload).toContain('snapshot.sessionId.length === 0');
    expect(preload).toContain('throw new Error');
    expect(preload).not.toContain('catch');
    const apply = functionBody(rendererSource, 'applyConversationSnapshot');
    expect(apply).toContain('if (snapshot.sessionId.length === 0)');
  });
});

describe('Conversation preload exposure', () => {
  it('exposes the validated Conversation bridge methods', () => {
    expect(preloadSource).toContain('getConversationSnapshot(sessionId: string)');
    expect(preloadSource).toContain('sendConversationMessage(');
    expect(preloadSource).toContain('onConversationChanged(listener)');
    expect(preloadSource).toContain('parseConversationSnapshotRequest');
    expect(preloadSource).toContain('parseConversationSendRequest');
    expect(preloadSource).toContain('parseConversationSnapshot(');
  });
});
