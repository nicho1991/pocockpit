// 13px font at 1.5 line-height plus the textarea's 20px block padding: a two-line floor,
// an eight-line ceiling and internal scrolling past that.
export const COMPOSER_PROMPT_MIN_HEIGHT = 59;
export const COMPOSER_PROMPT_MAX_HEIGHT = 176;

export interface ComposerPromptBox {
  readonly style: { height: string };
  readonly scrollHeight: number;
}

export function composerPromptHeight(contentHeight: number): number {
  const rounded = Math.ceil(contentHeight);
  if (!Number.isFinite(rounded)) {
    return COMPOSER_PROMPT_MIN_HEIGHT;
  }
  return Math.min(Math.max(rounded, COMPOSER_PROMPT_MIN_HEIGHT), COMPOSER_PROMPT_MAX_HEIGHT);
}

export function resizeComposerPrompt(prompt: ComposerPromptBox): void {
  prompt.style.height = 'auto';
  prompt.style.height = `${String(composerPromptHeight(prompt.scrollHeight))}px`;
}
