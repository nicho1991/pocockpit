import type { Component } from '@earendil-works/pi-tui';

class QuietTranscriptRow implements Component {
  readonly #text: string;
  #cachedLines: readonly string[] | null = null;
  #cachedWidth = 0;

  constructor(text: string) {
    this.#text = text;
  }

  render(width: number): readonly string[] {
    if (this.#cachedLines !== null && this.#cachedWidth === width) {
      return this.#cachedLines;
    }
    const line =
      !Number.isFinite(width) || width <= 0 ? this.#text : this.#text.slice(0, Math.floor(width));
    this.#cachedWidth = width;
    this.#cachedLines = [line];
    return this.#cachedLines;
  }

  invalidate(): void {
    this.#cachedLines = null;
    this.#cachedWidth = 0;
  }
}

export function transcriptRow(text: string): Component {
  return new QuietTranscriptRow(text);
}
