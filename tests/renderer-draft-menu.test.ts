import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { functionBody } from './helpers/source';

const root = path.resolve(__dirname, '..');
const rendererSource = readFileSync(path.join(root, 'src/renderer/renderer.ts'), 'utf8');
const conversationSource = readFileSync(path.join(root, 'src/renderer/conversation.ts'), 'utf8');
const conversationModelSource = readFileSync(
  path.join(root, 'src/renderer/conversation-model.ts'),
  'utf8',
);
const styleSource = readFileSync(path.join(root, 'src/renderer/style.css'), 'utf8');

describe('Draft slash menu grouped model wiring', () => {
  it('builds the Draft menu model from the shared grouping rules and current preferences', () => {
    expect(rendererSource).toContain('filterDraftCommandsForMenu,');
    const current = functionBody(rendererSource, 'currentSlashMenu');
    expect(current).toContain('filterDraftCommandsForMenu(draftUi.commands, query.query, {');
    expect(current).toContain('order: skillsOverview.preferences.order,');
    expect(current).toContain('disabledSkills: skillsOverview.preferences.disabledSkills,');
    expect(current).toContain('matches: model.matches,');
    expect(current).toContain('groups: model.groups,');
    expect(current).toContain('emptyLabel: model.emptyLabel,');
  });

  it('passes grouped rows and the shared empty label to the slash menu renderer', () => {
    const update = functionBody(rendererSource, 'updateSlashMenu');
    expect(update).toContain('renderSlashMenuContent(');
    expect(update).toContain('groups: menu.groups,');
    expect(update).toContain('emptyMessage: menu.emptyLabel');
    expect(update).not.toContain('Loading commands…');
    expect(update).not.toContain('No matching commands');
  });

  it('re-renders an open Draft menu when skill order or disabled skills change', () => {
    for (const name of [
      'refreshSkillsOverview',
      'reconcileSkillsOverview',
      'setSkillsOrder',
      'toggleSkill',
      'applySkillsChanged',
    ]) {
      expect(functionBody(rendererSource, name)).toContain('updateSlashMenu();');
    }
    expect(rendererSource).toContain('window.pocockpit.onSkillsChanged(applySkillsChanged);');
    expect(rendererSource).toContain('\nrefreshSkillsOverview();\n');
  });

  it('re-requests Draft commands after skill preferences change while a slash query is active', () => {
    const refresh = functionBody(rendererSource, 'refreshDraftCommandsForSkills');
    expect(refresh).toContain('resolveDraftPreparation(');
    expect(refresh).toContain("'skills'");
    expect(refresh).toContain('draftCommandsSkillSignature === skillsPresentationSignature()');
    expect(refresh).toContain('void requestDraftCommands(directory);');

    const signature = functionBody(rendererSource, 'skillsPresentationSignature');
    expect(signature).toContain('skillsOverview.preferences.order');
    expect(signature).toContain('skillsOverview.preferences.disabledSkills');
    expect(signature).not.toContain('skillsOverview.preferences.window');

    expect(functionBody(rendererSource, 'requestDraftCommands')).toContain(
      'draftCommandsSkillSignature = skillsPresentationSignature();',
    );
    for (const name of [
      'refreshSkillsOverview',
      'reconcileSkillsOverview',
      'setSkillsOrder',
      'toggleSkill',
      'applySkillsChanged',
    ]) {
      expect(functionBody(rendererSource, name)).toContain('refreshDraftCommandsForSkills();');
    }
    expect(functionBody(rendererSource, 'setSkillsWindow')).not.toContain(
      'refreshDraftCommandsForSkills',
    );
  });

  it('resolves Draft sends from the grouped selectable row order', () => {
    const resolve = functionBody(rendererSource, 'resolveDraftPromptForSend');
    expect(resolve).toContain('const menu = currentSlashMenu();');
    expect(resolve).toContain('matches: menu.matches');
    expect(resolve).toContain('resolveDraftSendPrompt({');
  });
});

describe('Draft slash menu keyboard and pointer semantics', () => {
  it('navigates only selectable rows and skips group headers', () => {
    const keydown = functionBody(rendererSource, 'handlePromptKeydown');
    expect(keydown).toContain('menu.matches.length');
    expect(keydown).toContain("event.key === 'ArrowDown' || event.key === 'ArrowUp'");
    expect(keydown).toContain(
      'const selected = menu.matches[selectedMenuIndex(menu.matches.length)];',
    );
    expect(keydown).not.toContain('groups');
    expect(keydown).not.toContain('slash-group-header');
  });

  it('keeps Escape dismissal, Tab/Enter completion and click completion without focus theft', () => {
    const keydown = functionBody(rendererSource, 'handlePromptKeydown');
    expect(keydown).toContain("event.key === 'Escape'");
    expect(keydown).toContain('draftUi.menuDismissedFor = draftUi.draft?.prompt ?? null;');
    expect(keydown).toContain("event.key === 'Tab'");
    expect(keydown).toContain('acceptSlashCompletion(selected);');

    const accept = functionBody(rendererSource, 'acceptSlashCompletion');
    expect(accept).toContain('completeDraftCommand(draftUi.draft.prompt, command)');
    expect(accept).toContain('draftUi.promptElement.focus();');
    expect(accept).toContain('setSelectionRange(completed.length, completed.length)');

    const shared = functionBody(conversationSource, 'renderSlashMenuContent');
    expect(shared).toContain("row.addEventListener('mousedown', (event) => {");
    expect(shared).toContain('event.preventDefault();');
    expect(shared).toContain('onAccept(command);');
  });
});

describe('shared slash menu grouped rendering', () => {
  it('renders labelled in-flow group headers before each group of rows', () => {
    const shared = functionBody(conversationSource, 'renderSlashMenuContent');
    expect(shared).toContain("createElement('div', 'slash-group-header', group.label)");
    expect(shared).toContain("header.setAttribute('role', 'presentation')");
    expect(shared).toContain('state.groups');
    expect(shared).toContain('state.emptyMessage ?? ');
  });

  it('keeps the Conversation composer slash menu flat and unchanged', () => {
    const build = functionBody(conversationSource, 'buildSlashMenu');
    expect(build).toContain(
      'renderSlashMenuContent(menu, composer.slashMenu, actions.onAcceptSlash)',
    );
    expect(build).not.toContain('groups');
    expect(conversationModelSource).not.toContain('filterDraftCommandsForMenu');
    expect(conversationModelSource).not.toContain('slash-group-header');
    expect(functionBody(conversationSource, 'renderSlashMenuContent')).toContain(
      'state.matches.forEach((command, index)',
    );
  });

  it('styles the grouped headers inside the slash menu without touching the Conversation float', () => {
    const header = /\.slash-menu \.slash-group-header\s*\{([^}]*)\}/u.exec(styleSource)?.[1] ?? '';
    expect(header).toContain('font-size: 11px');
    expect(header).toContain('font-weight: 600');
    expect(header).toContain('letter-spacing: 0.07em');
    expect(header).toContain('text-transform: uppercase');
    expect(header).toContain('color: var(--text-muted)');
    expect(header).toContain('user-select: none');
    const first =
      /\.slash-menu \.slash-group-header:first-child\s*\{([^}]*)\}/u.exec(styleSource)?.[1] ?? '';
    expect(first).toContain('padding-top: 2px');
  });
});
