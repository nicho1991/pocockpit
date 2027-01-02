import { CONVERSATION_MESSAGE_FORMAT } from './conversation';
import type { ConversationSnapshotEntry } from './conversation';

export const SEMANTIC_COLOUR_ROLES = ['accent', 'success', 'warning', 'danger', 'muted'] as const;

export type SemanticColourRole = (typeof SEMANTIC_COLOUR_ROLES)[number];

export type FormattedInlineSpan =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'lineBreak' }
  | { readonly kind: 'bold'; readonly text: string }
  | { readonly kind: 'italic'; readonly text: string }
  | { readonly kind: 'code'; readonly text: string }
  | { readonly kind: 'role'; readonly role: SemanticColourRole; readonly text: string };

export type FormattedBlock =
  | { readonly kind: 'paragraph'; readonly spans: readonly FormattedInlineSpan[] }
  | { readonly kind: 'bulletList'; readonly items: readonly (readonly FormattedInlineSpan[])[] }
  | { readonly kind: 'numberList'; readonly items: readonly (readonly FormattedInlineSpan[])[] };

function isSemanticColourRole(value: string): value is SemanticColourRole {
  return SEMANTIC_COLOUR_ROLES.some((role) => role === value);
}

const ROLE_OPEN = /^\{([a-z]+)\}/u;

function inlineSpans(line: string): readonly FormattedInlineSpan[] {
  const spans: FormattedInlineSpan[] = [];
  let literal = '';
  const flushLiteral = (): void => {
    if (literal.length > 0) {
      spans.push({ kind: 'text', text: literal });
      literal = '';
    }
  };
  const push = (span: FormattedInlineSpan): void => {
    flushLiteral();
    spans.push(span);
  };
  let index = 0;
  while (index < line.length) {
    const char = line.charAt(index);
    if (char === '`') {
      // Fenced or double backticks are a disallowed code block and stay literal.
      const run = /^`+/u.exec(line.slice(index))?.[0] ?? '`';
      const close = run.length === 1 ? line.indexOf('`', index + 1) : -1;
      if (close > index + 1) {
        push({ kind: 'code', text: line.slice(index + 1, close) });
        index = close + 1;
        continue;
      }
      literal += run;
      index += run.length;
      continue;
    }
    if (line.startsWith('**', index)) {
      const close = line.indexOf('**', index + 2);
      if (close > index + 2) {
        push({ kind: 'bold', text: line.slice(index + 2, close) });
        index = close + 2;
        continue;
      }
      literal += '**';
      index += 2;
      continue;
    }
    if (char === '*') {
      const close = line.indexOf('*', index + 1);
      if (close > index + 1) {
        push({ kind: 'italic', text: line.slice(index + 1, close) });
        index = close + 1;
        continue;
      }
      literal += char;
      index += 1;
      continue;
    }
    if (char === '{') {
      const open = ROLE_OPEN.exec(line.slice(index));
      const role = open?.[1] ?? '';
      if (isSemanticColourRole(role)) {
        const afterOpen = index + (open?.[0].length ?? 0);
        const closing = `{/${role}}`;
        const close = line.indexOf(closing, afterOpen);
        if (close > afterOpen) {
          push({ kind: 'role', role, text: line.slice(afterOpen, close) });
          index = close + closing.length;
          continue;
        }
      }
      literal += char;
      index += 1;
      continue;
    }
    literal += char;
    index += 1;
  }
  flushLiteral();
  return spans;
}

const BULLET_ITEM = /^\s*[-*]\s+(.*)$/u;
const NUMBER_ITEM = /^\s*\d+[.)]\s+(.*)$/u;

type MutableBlock =
  | { readonly kind: 'paragraph'; readonly spans: FormattedInlineSpan[] }
  | { readonly kind: 'bulletList'; readonly items: FormattedInlineSpan[][] }
  | { readonly kind: 'numberList'; readonly items: FormattedInlineSpan[][] };

export function parseFormattedConversationMessage(text: string): readonly FormattedBlock[] {
  const blocks: MutableBlock[] = [];
  let current: MutableBlock | null = null;
  for (const line of text.split(/\r?\n/u)) {
    if (line.trim().length === 0) {
      current = null;
      continue;
    }
    const bullet = BULLET_ITEM.exec(line);
    const number = NUMBER_ITEM.exec(line);
    if (bullet !== null || number !== null) {
      const itemKind = bullet !== null ? 'bulletList' : 'numberList';
      if (current === null || current.kind !== itemKind) {
        const list: MutableBlock =
          bullet !== null
            ? { kind: 'bulletList', items: [] }
            : { kind: 'numberList', items: [] };
        blocks.push(list);
        current = list;
      }
      const content = bullet?.[1] ?? number?.[1] ?? '';
      if (current.kind === 'bulletList' || current.kind === 'numberList') {
        current.items.push([...inlineSpans(content)]);
      }
      continue;
    }
    if (current === null || current.kind !== 'paragraph') {
      const next: MutableBlock = { kind: 'paragraph', spans: [...inlineSpans(line)] };
      blocks.push(next);
      current = next;
      continue;
    }
    current.spans.push({ kind: 'lineBreak' }, ...inlineSpans(line));
  }
  return blocks;
}

export function formatConversationEntry(
  entry: ConversationSnapshotEntry,
): readonly FormattedBlock[] | null {
  if (entry.kind !== 'agentMessage' || entry.format !== CONVERSATION_MESSAGE_FORMAT) {
    return null;
  }
  return parseFormattedConversationMessage(entry.text);
}
