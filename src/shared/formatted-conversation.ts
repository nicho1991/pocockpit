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
const CODE_RUN = /^`+/u;

type InlineRuleResult =
  | { readonly kind: 'span'; readonly span: FormattedInlineSpan; readonly advance: number }
  | { readonly kind: 'literal'; readonly text: string; readonly advance: number };

type InlineRule = (line: string, index: number) => InlineRuleResult | null;

function codeRule(line: string, index: number): InlineRuleResult | null {
  if (line.charAt(index) !== '`') {
    return null;
  }
  // Fenced or double backticks are a disallowed code block and stay literal.
  const run = CODE_RUN.exec(line.slice(index))?.[0] ?? '`';
  const close = run.length === 1 ? line.indexOf('`', index + 1) : -1;
  if (close > index + 1) {
    return {
      kind: 'span',
      span: { kind: 'code', text: line.slice(index + 1, close) },
      advance: close + 1 - index,
    };
  }
  return { kind: 'literal', text: run, advance: run.length };
}

function emphasisRule(line: string, index: number): InlineRuleResult | null {
  const delimiter = line.startsWith('**', index) ? '**' : line.charAt(index) === '*' ? '*' : null;
  if (delimiter === null) {
    return null;
  }
  const close = line.indexOf(delimiter, index + delimiter.length);
  if (close > index + delimiter.length) {
    return {
      kind: 'span',
      span: {
        kind: delimiter === '**' ? 'bold' : 'italic',
        text: line.slice(index + delimiter.length, close),
      },
      advance: close + delimiter.length - index,
    };
  }
  return { kind: 'literal', text: delimiter, advance: delimiter.length };
}

function roleRule(line: string, index: number): InlineRuleResult | null {
  if (line.charAt(index) !== '{') {
    return null;
  }
  const open = ROLE_OPEN.exec(line.slice(index));
  const role = open?.[1] ?? '';
  if (!isSemanticColourRole(role)) {
    return { kind: 'literal', text: '{', advance: 1 };
  }
  const bodyStart = index + (open?.[0].length ?? 0);
  const closing = `{/${role}}`;
  const close = line.indexOf(closing, bodyStart);
  if (close > bodyStart) {
    return {
      kind: 'span',
      span: { kind: 'role', role, text: line.slice(bodyStart, close) },
      advance: close + closing.length - index,
    };
  }
  return { kind: 'literal', text: '{', advance: 1 };
}

const INLINE_RULES: readonly InlineRule[] = [codeRule, emphasisRule, roleRule];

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
    let matched = false;
    for (const rule of INLINE_RULES) {
      const result = rule(line, index);
      if (result === null) {
        continue;
      }
      matched = true;
      if (result.kind === 'span') {
        push(result.span);
      } else {
        literal += result.text;
      }
      index += result.advance;
      break;
    }
    if (!matched) {
      literal += line.charAt(index);
      index += 1;
    }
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
    if (bullet !== null) {
      if (current?.kind !== 'bulletList') {
        const list: MutableBlock = { kind: 'bulletList', items: [] };
        blocks.push(list);
        current = list;
      }
      current.items.push([...inlineSpans(bullet[1] ?? '')]);
      continue;
    }
    const numbered = NUMBER_ITEM.exec(line);
    if (numbered !== null) {
      if (current?.kind !== 'numberList') {
        const list: MutableBlock = { kind: 'numberList', items: [] };
        blocks.push(list);
        current = list;
      }
      current.items.push([...inlineSpans(numbered[1] ?? '')]);
      continue;
    }
    if (current?.kind !== 'paragraph') {
      const next: MutableBlock = { kind: 'paragraph', spans: [...inlineSpans(line)] };
      blocks.push(next);
      current = next;
      continue;
    }
    current.spans.push({ kind: 'lineBreak' }, ...inlineSpans(line));
  }
  return blocks;
}

export function formattedBlocksForEntry(
  entry: ConversationSnapshotEntry,
): readonly FormattedBlock[] | null {
  if (entry.kind !== 'agentMessage' || entry.format !== CONVERSATION_MESSAGE_FORMAT) {
    return null;
  }
  return parseFormattedConversationMessage(entry.text);
}
