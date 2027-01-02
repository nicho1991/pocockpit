import { describe, expect, it } from 'vitest';

import {
  formattedBlocksForEntry,
  parseFormattedConversationMessage,
} from '../src/shared/formatted-conversation';
import type {
  FormattedBlock,
  FormattedInlineSpan,
  SemanticColourRole,
} from '../src/shared/formatted-conversation';

const CREATED_AT = '2026-12-30T10:00:00.000Z';

function paragraph(...spans: FormattedInlineSpan[]): FormattedBlock {
  return { kind: 'paragraph', spans };
}

function text(value: string): FormattedInlineSpan {
  return { kind: 'text', text: value };
}

function role(kind: SemanticColourRole, value: string): FormattedInlineSpan {
  return { kind: 'role', role: kind, text: value };
}

const lineBreak: FormattedInlineSpan = { kind: 'lineBreak' };

describe('parseFormattedConversationMessage blocks', () => {
  it('parses a single paragraph and blank-line separated paragraphs', () => {
    expect(parseFormattedConversationMessage('One line.')).toEqual([paragraph(text('One line.'))]);
    expect(parseFormattedConversationMessage('First paragraph.\n\nSecond paragraph.')).toEqual([
      paragraph(text('First paragraph.')),
      paragraph(text('Second paragraph.')),
    ]);
  });

  it('keeps line breaks inside one paragraph', () => {
    expect(parseFormattedConversationMessage('First line\nSecond line')).toEqual([
      paragraph(text('First line'), lineBreak, text('Second line')),
    ]);
  });

  it('parses bullet lists and numbered lists', () => {
    expect(parseFormattedConversationMessage('- one\n- two')).toEqual([
      { kind: 'bulletList', items: [[text('one')], [text('two')]] },
    ]);
    expect(parseFormattedConversationMessage('1. first\n2. second')).toEqual([
      { kind: 'numberList', items: [[text('first')], [text('second')]] },
    ]);
    expect(parseFormattedConversationMessage('* star bullet')).toEqual([
      { kind: 'bulletList', items: [[text('star bullet')]] },
    ]);
  });

  it('separates a list from surrounding paragraphs on blank lines', () => {
    expect(parseFormattedConversationMessage('Intro:\n\n- one\n\nDone.')).toEqual([
      paragraph(text('Intro:')),
      { kind: 'bulletList', items: [[text('one')]] },
      paragraph(text('Done.')),
    ]);
  });

  it('returns no blocks for blank input', () => {
    expect(parseFormattedConversationMessage('')).toEqual([]);
    expect(parseFormattedConversationMessage('   \n\n  ')).toEqual([]);
  });
});

describe('parseFormattedConversationMessage inline spans', () => {
  it('parses bold, italic and inline code', () => {
    expect(parseFormattedConversationMessage('**bold** and *italic* and `code`')).toEqual([
      paragraph(
        { kind: 'bold', text: 'bold' },
        text(' and '),
        { kind: 'italic', text: 'italic' },
        text(' and '),
        { kind: 'code', text: 'code' },
      ),
    ]);
  });

  it('parses all five semantic colour roles', () => {
    expect(
      parseFormattedConversationMessage(
        '{accent}A{/accent} {success}S{/success} {warning}W{/warning} {danger}D{/danger} {muted}M{/muted}',
      ),
    ).toEqual([
      paragraph(
        role('accent', 'A'),
        text(' '),
        role('success', 'S'),
        text(' '),
        role('warning', 'W'),
        text(' '),
        role('danger', 'D'),
        text(' '),
        role('muted', 'M'),
      ),
    ]);
  });

  it('parses inline spans inside list items', () => {
    expect(parseFormattedConversationMessage('- use `npm run check`\n- **bold** item')).toEqual([
      {
        kind: 'bulletList',
        items: [
          [text('use '), { kind: 'code', text: 'npm run check' }],
          [{ kind: 'bold', text: 'bold' }, text(' item')],
        ],
      },
    ]);
  });
});

describe('formattedBlocksForEntry', () => {
  it('formats only agent messages that carry the format marker', () => {
    const formatted = {
      id: 'm1',
      kind: 'agentMessage' as const,
      text: '**Done**',
      createdAt: CREATED_AT,
      format: 'formatted' as const,
    };
    expect(formattedBlocksForEntry(formatted)).toEqual([paragraph({ kind: 'bold', text: 'Done' })]);
    expect(
      formattedBlocksForEntry({
        id: 'm2',
        kind: 'agentMessage',
        text: '**Done**',
        createdAt: CREATED_AT,
      }),
    ).toBeNull();
    expect(
      formattedBlocksForEntry({
        id: 'm3',
        kind: 'humanMessage',
        text: '**Done**',
        createdAt: CREATED_AT,
      }),
    ).toBeNull();
    expect(
      formattedBlocksForEntry({
        id: 'm4',
        kind: 'silentTurn',
        text: 'Silent turn.',
        createdAt: CREATED_AT,
      }),
    ).toBeNull();
    expect(
      formattedBlocksForEntry({
        id: 'q1',
        kind: 'resolvedQuestionnaire',
        status: 'Answered',
        questionCount: 2,
        resolvedAt: CREATED_AT,
      }),
    ).toBeNull();
  });
});

describe('parseFormattedConversationMessage literal fallbacks', () => {
  it('keeps unknown and malformed colour markers literal', () => {
    expect(parseFormattedConversationMessage('{info}note{/info}')).toEqual([
      paragraph(text('{info}note{/info}')),
    ]);
    expect(parseFormattedConversationMessage('{accent}unclosed')).toEqual([
      paragraph(text('{accent}unclosed')),
    ]);
    expect(parseFormattedConversationMessage('{accent}mismatch{/muted}')).toEqual([
      paragraph(text('{accent}mismatch{/muted}')),
    ]);
  });

  it('keeps unmatched inline delimiters literal', () => {
    expect(parseFormattedConversationMessage('**bold')).toEqual([paragraph(text('**bold'))]);
    expect(parseFormattedConversationMessage('*italic')).toEqual([paragraph(text('*italic'))]);
    expect(parseFormattedConversationMessage('`code')).toEqual([paragraph(text('`code'))]);
  });

  it('keeps double-backtick spans literal instead of treating them as inline code', () => {
    expect(parseFormattedConversationMessage('``code``')).toEqual([paragraph(text('``code``'))]);
    expect(parseFormattedConversationMessage('``**bold**``')).toEqual([
      paragraph(text('``'), { kind: 'bold', text: 'bold' }, text('``')),
    ]);
  });

  it('keeps disallowed constructs literal without dropping text', () => {
    for (const literal of [
      '# Heading',
      '```\ncode\n```',
      '| a | b |',
      '![alt](image.png)',
      '[link](https://example.test)',
      '<b>raw html</b>',
    ]) {
      const blocks = parseFormattedConversationMessage(literal);
      const flat = blocks
        .flatMap((block) => (block.kind === 'paragraph' ? [block.spans] : block.items))
        .flat()
        .map((span) => ('text' in span ? span.text : '\n'))
        .join('');
      expect(flat).toBe(literal);
    }
  });

  it('never drops text around malformed markers', () => {
    expect(parseFormattedConversationMessage('before {accent} kept {bad} after')).toEqual([
      paragraph(text('before {accent} kept {bad} after')),
    ]);
    expect(parseFormattedConversationMessage('**a** {nope} tail')).toEqual([
      paragraph({ kind: 'bold', text: 'a' }, text(' {nope} tail')),
    ]);
  });
});
