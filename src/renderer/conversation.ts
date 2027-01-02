import { CONVERSATION_COPY } from '../shared/conversation';
import type { DraftCommand } from '../shared/draft-command';
import type { QueueKind } from '../shared/queue';
import { createButton, createElement } from './dom';
import { resizeComposerPrompt } from './composer-prompt';
import { translateConversationComposerKey } from './conversation-model';
import type {
  ConversationCardAction,
  ConversationComposerModel,
  ConversationLegacyModel,
  ConversationSendAction,
  ConversationViewItem,
  ConversationViewModel,
} from './conversation-model';

export interface ConversationPaneActions {
  readonly onCardAction: (action: ConversationCardAction) => void;
  readonly onSend: (text: string, mode: ConversationSendAction) => void;
  readonly onRemoveQueued: (kind: QueueKind, index: number, text: string) => void;
  readonly onComposerInput: (value: string) => void;
  readonly onSlashMenuKey: (event: KeyboardEvent) => boolean;
  readonly onAcceptSlash: (command: DraftCommand) => void;
}

function buildHeader(view: ConversationViewModel): HTMLElement {
  const header = createElement('div', 'conversation-header');
  const meter = createElement('div', 'conversation-meter');
  if (view.meter !== null) {
    if (view.meter.incomplete) {
      meter.classList.add('incomplete');
    }
    meter.append(
      createElement('span', 'conversation-meter-context', view.meter.contextText),
      createElement('span', 'conversation-meter-session', view.meter.sessionText),
    );
  }
  header.append(meter);
  return header;
}

function buildLegacy(legacy: ConversationLegacyModel): HTMLElement {
  const block = createElement('div', 'conversation-legacy');
  block.dataset['kind'] = 'legacy';
  const label = createElement('div', 'conversation-legacy-label', legacy.label);
  label.setAttribute('role', 'note');
  block.append(label);
  for (const turn of legacy.turns) {
    block.append(
      createElement('p', `conversation-legacy-turn ${turn.role}`, `${turn.label}: ${turn.text}`),
    );
  }
  return block;
}

function buildMessage(item: ConversationViewItem): HTMLElement {
  const right = item.kind === 'humanMessage';
  const row = createElement('div', `conversation-row${right ? ' right' : ''}`);
  row.dataset['kind'] = item.kind;
  const bubble = createElement('div', `conversation-bubble ${right ? 'human' : 'agent'}`);
  const who = createElement('div', 'conversation-who');
  if (!right) {
    const dot = createElement('span', 'conversation-who-dot');
    dot.setAttribute('aria-hidden', 'true');
    who.append(dot);
  }
  who.append(createElement('span', 'conversation-who-label', item.label ?? ''));
  if (item.timestamp !== null) {
    who.append(createElement('span', 'conversation-time', item.timestamp));
  }
  bubble.append(who, createElement('p', 'conversation-text', item.text));
  row.append(bubble);
  return row;
}

function buildSilent(item: ConversationViewItem): HTMLElement {
  const row = createElement('div', 'conversation-silent', item.text);
  row.dataset['kind'] = 'silentTurn';
  row.setAttribute('role', 'note');
  return row;
}

function buildResolved(item: ConversationViewItem, actions: ConversationPaneActions): HTMLElement {
  const row = createElement('div', 'conversation-resolved');
  row.dataset['kind'] = 'resolvedQuestionnaire';
  const dot = createElement('span', 'conversation-resolved-dot');
  dot.setAttribute('aria-hidden', 'true');
  row.append(dot, createElement('span', 'conversation-resolved-text', item.text));
  if (item.action !== undefined) {
    const action = item.action;
    const button = createButton(action.label, 'conversation-link');
    button.addEventListener('click', () => {
      actions.onCardAction(action);
    });
    row.append(button);
  }
  return row;
}

function buildPendingCard(
  item: ConversationViewItem,
  actions: ConversationPaneActions,
): HTMLElement {
  const retro = item.kind === 'pendingRetro';
  const card = createElement(
    'div',
    `conversation-card conversation-pending ${retro ? 'retro' : 'questionnaire'}`,
  );
  card.dataset['kind'] = item.kind;
  const head = createElement('div', 'conversation-pending-head');
  head.append(
    createElement(
      'span',
      `conversation-pill ${retro ? 'amber' : 'accent'}`,
      retro ? 'Retro' : 'Questionnaire',
    ),
    createElement('span', 'conversation-pending-title', item.header ?? ''),
  );
  card.append(head);
  if (item.meta !== undefined) {
    card.append(createElement('p', 'conversation-pending-note', item.meta));
  }
  if (item.questions !== undefined && item.questions.length > 0) {
    const list = createElement('ol', 'conversation-pending-questions');
    for (const question of item.questions) {
      list.append(createElement('li', '', question));
    }
    card.append(list);
  }
  if (item.action !== undefined) {
    const action = item.action;
    const button = createButton(item.action.label, 'btn btn-primary conversation-card-action');
    button.addEventListener('click', () => {
      actions.onCardAction(action);
    });
    card.append(button);
  }
  return card;
}

function buildItem(item: ConversationViewItem, actions: ConversationPaneActions): HTMLElement {
  switch (item.kind) {
    case 'humanMessage':
    case 'agentMessage':
      return buildMessage(item);
    case 'silentTurn':
      return buildSilent(item);
    case 'resolvedQuestionnaire':
      return buildResolved(item, actions);
    case 'pendingQuestionnaire':
    case 'pendingRetro':
      return buildPendingCard(item, actions);
  }
}

export function createSlashMenuElement(className = 'slash-menu'): HTMLElement {
  const menu = createElement('div', className);
  menu.setAttribute('role', 'listbox');
  menu.setAttribute('aria-label', 'Slash commands');
  menu.hidden = true;
  return menu;
}

export interface SlashMenuGroupRenderState {
  readonly label: string;
  readonly commands: readonly DraftCommand[];
}

export interface SlashMenuRenderState {
  readonly matches: readonly DraftCommand[];
  readonly loading: boolean;
  readonly visible: boolean;
  readonly selectedIndex: number;
  readonly groups?: readonly SlashMenuGroupRenderState[];
  readonly emptyMessage?: string;
}

export function renderSlashMenuContent(
  menu: HTMLElement,
  state: SlashMenuRenderState | null,
  onAccept: (command: DraftCommand) => void,
): void {
  if (state?.visible !== true) {
    menu.hidden = true;
    menu.replaceChildren();
    return;
  }
  menu.hidden = false;
  if (state.loading) {
    const status = createElement('div', 'slash-menu-status', 'Loading commands…');
    status.setAttribute('role', 'status');
    menu.replaceChildren(status);
    return;
  }
  if (state.matches.length === 0) {
    const status = createElement(
      'div',
      'slash-menu-status',
      state.emptyMessage ?? 'No matching commands',
    );
    status.setAttribute('role', 'status');
    menu.replaceChildren(status);
    return;
  }
  const rows: HTMLElement[] = [];
  const appendRow = (command: DraftCommand, index: number): void => {
    const selected = index === state.selectedIndex;
    const row = createElement('button', `slash-command${selected ? ' selected' : ''}`);
    row.type = 'button';
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', String(selected));
    row.dataset['command'] = command.name;
    row.append(createElement('span', 'slash-command-name', `/${command.name}`));
    if (command.argumentHint !== undefined && command.argumentHint.length > 0) {
      row.append(createElement('span', 'slash-command-hint', command.argumentHint));
    }
    if (command.description !== undefined && command.description.length > 0) {
      row.append(createElement('span', 'slash-command-desc', command.description));
    }
    row.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });
    row.addEventListener('click', () => {
      onAccept(command);
    });
    rows.push(row);
  };
  if (state.groups !== undefined && state.groups.length > 0) {
    let rowIndex = 0;
    for (const group of state.groups) {
      if (group.commands.length === 0) {
        continue;
      }
      const header = createElement('div', 'slash-group-header', group.label);
      header.setAttribute('role', 'presentation');
      rows.push(header);
      for (const command of group.commands) {
        appendRow(command, rowIndex);
        rowIndex += 1;
      }
    }
  } else {
    state.matches.forEach((command, index) => {
      appendRow(command, index);
    });
  }
  menu.replaceChildren(...rows);
}

function buildSlashMenu(
  composer: ConversationComposerModel,
  actions: ConversationPaneActions,
): HTMLElement {
  const menu = createSlashMenuElement('slash-menu conversation-slash-menu');
  renderSlashMenuContent(menu, composer.slashMenu, actions.onAcceptSlash);
  return menu;
}

function insertComposerNewline(
  prompt: HTMLTextAreaElement,
  actions: ConversationPaneActions,
): void {
  const start = prompt.selectionStart;
  const end = prompt.selectionEnd;
  prompt.setRangeText('\n', start, end, 'end');
  resizeComposerPrompt(prompt);
  actions.onComposerInput(prompt.value);
}

function attachComposerKeyboard(
  prompt: HTMLTextAreaElement,
  composer: ConversationComposerModel,
  actions: ConversationPaneActions,
): void {
  prompt.addEventListener('keydown', (event) => {
    if (event.isComposing) {
      return;
    }
    if (actions.onSlashMenuKey(event)) {
      return;
    }
    const action = translateConversationComposerKey({
      key: event.key,
      shiftKey: event.shiftKey,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      composing: event.isComposing,
      generating: composer.mode === 'queue-steer',
      slashMenuOpen: composer.slashMenu?.visible === true,
      slashMenuLoading: composer.slashMenu?.loading === true,
      slashMenuHasMatches: (composer.slashMenu?.matches.length ?? 0) > 0,
    });
    if (action === 'none') {
      return;
    }
    event.preventDefault();
    if (action === 'newline') {
      insertComposerNewline(prompt, actions);
      return;
    }
    actions.onSend(prompt.value, action);
  });
}

function buildQueueTray(
  view: ConversationViewModel,
  actions: ConversationPaneActions,
): HTMLElement | null {
  if (!view.steeringSent && view.queue.count === 0) {
    return null;
  }
  const tray = createElement('div', 'conversation-queue-tray');
  tray.setAttribute('aria-live', 'polite');
  if (view.steeringSent) {
    const chip = createElement('div', 'conversation-steer-chip', 'Steering sent');
    chip.setAttribute('role', 'status');
    tray.append(chip);
  }
  if (view.queue.count > 0) {
    const head = createElement('div', 'conversation-queue-head');
    head.append(
      createElement('span', 'conversation-queue-pill', view.queue.label ?? ''),
      createElement('span', 'conversation-queue-title', 'Queued messages'),
    );
    tray.append(head);
    for (const item of view.queue.items) {
      const row = createElement('div', 'conversation-queue-row');
      row.append(createElement('span', 'conversation-queue-text', item.text));
      const remove = createButton('Remove', 'conversation-queue-remove');
      remove.addEventListener('click', () => {
        actions.onRemoveQueued(item.kind, item.index, item.text);
      });
      row.append(remove);
      tray.append(row);
    }
  }
  return tray;
}

function buildComposer(
  view: ConversationViewModel,
  actions: ConversationPaneActions,
): HTMLElement | null {
  const composer = view.composer;
  if (composer === null) {
    return null;
  }
  const host = createElement('div', 'conversation-composer');
  const inner = createElement('div', 'conversation-composer-inner');
  const tray = buildQueueTray(view, actions);
  if (tray !== null) {
    inner.append(tray);
  }
  const field = createElement('div', 'conversation-composer-field');
  field.append(buildSlashMenu(composer, actions));
  const box = createElement('div', 'conversation-composer-box');
  const prompt = createElement('textarea', 'conversation-prompt');
  prompt.id = 'conversation-prompt';
  prompt.rows = 1;
  prompt.placeholder = composer.placeholder;
  prompt.setAttribute('aria-label', 'Message the agent');
  prompt.value = composer.value;
  prompt.addEventListener('input', () => {
    resizeComposerPrompt(prompt);
    actions.onComposerInput(prompt.value);
  });
  attachComposerKeyboard(prompt, composer, actions);
  box.append(prompt);
  const bar = createElement('div', 'conversation-composer-bar');
  bar.append(createElement('span', 'conversation-hint', composer.hint));
  const send = createButton('Send', 'btn btn-primary conversation-send');
  send.disabled = composer.value.trim().length === 0;
  send.addEventListener('click', () => {
    actions.onSend(prompt.value, composer.mode === 'queue-steer' ? 'queue' : 'send');
  });
  bar.append(send);
  box.append(bar);
  field.append(box);
  inner.append(field);
  host.append(inner);
  return host;
}

const SCROLL_BOTTOM_TOLERANCE = 8;

function isPendingCard(item: ConversationViewItem): boolean {
  return item.kind === 'pendingQuestionnaire' || item.kind === 'pendingRetro';
}

function threadSignature(view: ConversationViewModel): string {
  const items = view.items
    .map(
      (item) =>
        `${item.kind}:${item.id}:${item.queued === true ? 'queued' : 'active'}:${item.meta ?? ''}:${item.text}`,
    )
    .join('|');
  return `${view.state}|${view.working ? 'working' : 'idle'}|${items}|${String(
    view.legacy?.turns.length ?? 0,
  )}`;
}

export function updateConversationComposer(
  container: HTMLElement,
  view: ConversationViewModel,
  actions: ConversationPaneActions,
): void {
  const composer = view.composer;
  if (composer === null) {
    return;
  }
  const field = container.querySelector<HTMLElement>('.conversation-composer-field');
  const box = container.querySelector<HTMLElement>('.conversation-composer-box');
  const prompt = container.querySelector<HTMLTextAreaElement>('#conversation-prompt');
  if (field === null || box === null || prompt === null) {
    return;
  }
  if (prompt.value !== composer.value) {
    prompt.value = composer.value;
  }
  resizeComposerPrompt(prompt);
  const menu = buildSlashMenu(composer, actions);
  const currentMenu = field.querySelector('.conversation-slash-menu');
  if (currentMenu !== null) {
    currentMenu.replaceWith(menu);
  } else {
    field.prepend(menu);
  }
  const send = box.querySelector<HTMLButtonElement>('.conversation-send');
  if (send !== null) {
    send.disabled = composer.value.trim().length === 0;
  }
  const hint = box.querySelector<HTMLElement>('.conversation-hint');
  if (hint !== null) {
    hint.textContent = composer.hint;
  }
}

export function renderConversationPane(
  container: HTMLElement,
  view: ConversationViewModel,
  actions: ConversationPaneActions,
): void {
  container.hidden = false;
  container.classList.add('conversation-pane');
  const previousScroll = container.querySelector<HTMLElement>('.conversation-scroll');
  const previousTop = previousScroll?.scrollTop ?? null;
  const wasAtBottom =
    previousScroll !== null &&
    previousScroll.scrollTop + previousScroll.clientHeight >=
      previousScroll.scrollHeight - SCROLL_BOTTOM_TOLERANCE;
  const signature = threadSignature(view);
  const signatureChanged = container.dataset['threadSignature'] !== signature;
  const scroll = createElement('div', 'conversation-scroll');
  const thread = createElement('div', 'conversation-thread');
  if (view.state === 'empty') {
    const empty = createElement('div', 'conversation-empty');
    empty.append(
      createElement('h2', 'conversation-empty-title', view.emptyTitle ?? CONVERSATION_COPY.empty),
    );
    if (view.emptyBody !== null) {
      empty.append(createElement('p', 'conversation-empty-body', view.emptyBody));
    }
    thread.append(empty);
  }
  if (view.legacy !== null) {
    thread.append(buildLegacy(view.legacy));
  }
  for (const item of view.items) {
    if (!isPendingCard(item) && !(view.working && item.queued === true)) {
      thread.append(buildItem(item, actions));
    }
  }
  if (view.working) {
    const working = createElement('div', 'conversation-working');
    working.setAttribute('role', 'status');
    const dots = createElement('span', 'conversation-working-dots');
    dots.setAttribute('aria-hidden', 'true');
    for (let index = 0; index < 3; index += 1) {
      dots.append(createElement('i'));
    }
    working.append(dots, createElement('span', '', view.workingLabel));
    thread.append(working);
  }
  for (const item of view.items) {
    if (!isPendingCard(item) && view.working && item.queued === true) {
      thread.append(buildItem(item, actions));
    }
  }
  for (const item of view.items) {
    if (isPendingCard(item)) {
      thread.append(buildItem(item, actions));
    }
  }
  scroll.append(thread);
  const composer = buildComposer(view, actions);
  const children: HTMLElement[] = [buildHeader(view), scroll];
  if (composer !== null) {
    children.push(composer);
  }
  container.dataset['threadSignature'] = signature;
  container.replaceChildren(...children);
  const prompt = container.querySelector<HTMLTextAreaElement>('#conversation-prompt');
  if (prompt !== null) {
    resizeComposerPrompt(prompt);
  }
  if (previousTop === null || wasAtBottom || signatureChanged) {
    scroll.scrollTop = scroll.scrollHeight;
  } else {
    scroll.scrollTop = previousTop;
  }
}
