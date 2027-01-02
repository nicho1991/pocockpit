import { accessSync, constants, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { functionBody } from './helpers/source';

const root = path.resolve(__dirname, '..');
const rendererSource = readFileSync(path.join(root, 'src/renderer/renderer.ts'), 'utf8');
const styleSource = readFileSync(path.join(root, 'src/renderer/style.css'), 'utf8');
const preloadSource = readFileSync(path.join(root, 'src/preload/index.ts'), 'utf8');

describe('Draft composer Voice Input wiring', () => {
  it('places a 30x30 icon-only mic button immediately left of Send', () => {
    expect(rendererSource).toContain("draftUi.micButton = createButton('', 'draft-mic idle');");
    expect(rendererSource).toContain("draftUi.micButton.id = 'draft-mic';");
    expect(rendererSource).toContain('draftUi.micButton.append(createMicIcon());');
    expect(rendererSource).toContain(
      'actions.append(draftUi.hint, draftUi.micButton, draftUi.sendButton);',
    );
    expect(functionBody(rendererSource, 'createMicIcon')).toContain(
      "document.createElementNS(SVG_NS, 'svg')",
    );
  });

  it('keeps the mic state in DraftUiState, the render snapshot and sameDraftRender', () => {
    expect(rendererSource).toMatch(
      /interface DraftUiState \{[\s\S]*micButton: HTMLButtonElement \| null;/,
    );
    expect(rendererSource).toMatch(
      /interface DraftRenderSnapshot \{[\s\S]*readonly voiceState: SpeechVoiceState;[\s\S]*readonly micVisible: boolean;/,
    );
    expect(rendererSource).toContain('previous.voiceState === next.voiceState');
    expect(rendererSource).toContain('previous.micVisible === next.micVisible');
    expect(functionBody(rendererSource, 'renderDraftPane')).toContain(
      'micVisible: composerVoiceProjection(speechModelStatus, draftUi.voiceState).visible,',
    );
    expect(rendererSource).toContain("activeId === 'draft-mic'");
  });

  it('derives the mic presentation, aria labels and hint from the shared renderer model', () => {
    const update = functionBody(rendererSource, 'updateDraftVoiceUi');
    expect(update).toContain('composerVoiceProjection(speechModelStatus, draftUi.voiceState)');
    expect(update).toContain('mic.hidden = !projection.visible;');
    expect(update).toContain('mic.disabled = projection.disabled;');
    expect(update).toContain("mic.setAttribute('aria-pressed', String(projection.pressed));");
    expect(update).toContain("mic.setAttribute('aria-label', projection.ariaLabel);");
    expect(functionBody(rendererSource, 'updateDraftSendState')).toContain(
      'projection.hintOverride ??',
    );
    expect(functionBody(rendererSource, 'updateDraftSendState')).toContain('draftComposerHint({');
    const pane = functionBody(rendererSource, 'renderDraftPane');
    expect(pane).toContain('updateDraftVoiceUi();');
    expect(pane).toContain("draftUi.hint.setAttribute('aria-live', 'polite');");
  });

  it('toggles start and stop through the preload bridge and ignores a disabled mic', () => {
    const toggle = functionBody(rendererSource, 'toggleSpeechVoiceInput');
    expect(toggle).toContain('if (!projection.visible || projection.disabled) {');
    expect(toggle).toContain('window.pocockpit.stopSpeechVoiceInput()');
    expect(toggle).toContain('window.pocockpit.startSpeechVoiceInput()');
  });

  it('inserts Dictation through the shared rule at the caret and restores focus', () => {
    const insert = functionBody(rendererSource, 'insertDictationIntoDraft');
    expect(insert).toContain('insertDictation(text, dictation, caret)');
    expect(insert).toContain('setDraftPromptValue(inserted.text);');
    expect(insert).toContain('prompt.focus();');
    expect(insert).toContain('prompt.setSelectionRange(inserted.caret, inserted.caret);');
    expect(insert).toContain('resizeComposerPrompt(prompt);');
    const apply = functionBody(rendererSource, 'applySpeechVoiceStatus');
    expect(apply).toContain('draftUi.voiceState = status.state;');
    expect(apply).toContain('insertDictationIntoDraft(');
    expect(apply).toContain('resolveDictationCaret(draftUi.voiceCaret, promptCaret, text.length)');
    expect(apply).toContain('draftUi.voiceCaret = prompt.selectionStart;');
    expect(apply).toContain("if (currentPaneMode() !== 'draft') {");
    expect(rendererSource).toContain(
      'window.pocockpit.onSpeechVoiceChanged(applySpeechVoiceStatus)',
    );
  });

  it('keeps the prompt caret across the voice-state composer rebuild', () => {
    const pane = functionBody(rendererSource, 'renderDraftPane');
    expect(pane).toContain('const previousCaret = draftUi.promptElement?.selectionStart ?? null;');
    expect(pane).toContain(
      'draftUi.promptElement.setSelectionRange(caret, previousSelectionEnd ?? caret);',
    );
    expect(pane).not.toContain('const end = draftUi.promptElement.value.length;');
  });

  it('cancels Voice Input silently when leaving the composer', () => {
    expect(functionBody(rendererSource, 'clearDraft')).toContain('leaveSpeechVoiceInput();');
    expect(functionBody(rendererSource, 'openSettingsPage')).toContain('leaveSpeechVoiceInput();');
    expect(functionBody(rendererSource, 'render')).toContain('leaveSpeechVoiceInput();');
    const leave = functionBody(rendererSource, 'leaveSpeechVoiceInput');
    expect(leave).toContain('shouldCancelVoiceOnLeave(draftUi.voiceState, draftUi.voicePending)');
    expect(leave).toContain('window.pocockpit.cancelSpeechVoiceInput()');
    expect(leave).not.toContain('toast');
    expect(rendererSource).toMatch(
      /beforeunload[\s\S]*window\.pocockpit\.cancelSpeechVoiceInput\(\)/,
    );
  });

  it('never asks the renderer for microphone access', () => {
    expect(rendererSource).not.toContain('getUserMedia');
    expect(rendererSource).not.toContain('mediaDevices');
    expect(preloadSource).not.toContain('getUserMedia');
  });

  it('styles the square mic button, recording halo and transcribing spinner ring', () => {
    for (const needle of [
      '.draft-mic {',
      '.draft-mic[hidden] {',
      'width: 30px;',
      'height: 30px;',
      '.draft-mic.recording',
      'background: var(--red);',
      '@keyframes draft-mic-halo',
      '.draft-mic.busy::after',
      'border-top-color: var(--accent);',
      '@keyframes draft-mic-spin',
    ]) {
      expect(styleSource).toContain(needle);
    }
  });
});

describe('bundled whisper.cpp engine assets', () => {
  const whisperDir = path.join(root, 'assets/whisper');

  it('commits whisper-cli with its four shared libraries and executable bits', () => {
    for (const file of [
      'whisper-cli',
      'libwhisper.so.1.9.6',
      'libggml.so.1.2.0',
      'libggml-cpu.so.1.2.0',
      'libggml-base.so.1.2.0',
    ]) {
      const target = path.join(whisperDir, file);
      expect(statSync(target).isFile()).toBe(true);
      expect(() => {
        accessSync(target, constants.X_OK);
      }).not.toThrow();
    }
    for (const link of [
      'libwhisper.so.1',
      'libggml.so.1',
      'libggml-cpu.so.1',
      'libggml-base.so.1',
    ]) {
      expect(statSync(path.join(whisperDir, link)).isFile()).toBe(true);
    }
  });

  it('does not commit a Speech Model under assets', () => {
    expect(() => statSync(path.join(root, 'assets/whisper/ggml-base.en.bin'))).toThrow();
  });
});
