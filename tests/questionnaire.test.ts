import { describe, expect, it } from 'vitest';

import {
  QUESTIONNAIRE_ANSWER_MAX_LENGTH,
  QUESTIONNAIRE_CONTEXT_MAX_LENGTH,
  QUESTIONNAIRE_MAX_QUESTIONS,
  QUESTIONNAIRE_MIN_QUESTIONS,
  QUESTIONNAIRE_PROMPT_MAX_LENGTH,
  QUESTIONNAIRE_RECOMMENDATION_MAX_LENGTH,
  QUESTIONNAIRE_REMARKS_MAX_LENGTH,
  QUESTIONNAIRES_STATE_VERSION,
  createQuestionnaireDraft,
  draftSubmission,
  fillDraftRecommendation,
  orderQuestionnaires,
  parsePendingQuestionnaire,
  parseQuestionnaireRecord,
  parseQuestionnairesState,
  pendingQuestionnaireOf,
  questionnaireAnswerCount,
  questionnaireDismissedTranscriptRow,
  questionnairePendingTranscriptRow,
  questionnaireResultText,
  questionnaireStaleTranscriptRow,
  questionnaireSubmittedTranscriptRow,
  questionnaireToolDetails,
  resolveQuestionnaireRecord,
  serializeQuestionnairesState,
  setDraftAnswer,
  setDraftRemarks,
  staleQuestionnaireRecord,
  toPendingQuestionnaire,
  validateQuestionnaireParams,
} from '../src/shared/questionnaire';
import type {
  PendingQuestionnaire,
  QuestionnaireQuestion,
  QuestionnaireRecord,
  QuestionnairesState,
} from '../src/shared/questionnaire';

const CREATED_AT = '2026-12-30T10:00:00.000Z';
const RESOLVED_AT = '2026-12-30T10:05:00.000Z';
const LATER_AT = '2026-12-30T10:10:00.000Z';

const TWO_QUESTIONS: readonly QuestionnaireQuestion[] = [
  { prompt: 'Which database should we use?', recommendation: 'PostgreSQL' },
  { prompt: 'Which deployment target?' },
];

function makePending(
  overrides: {
    readonly id?: string;
    readonly context?: string;
    readonly questions?: readonly QuestionnaireQuestion[];
    readonly createdAt?: string;
  } = {},
): QuestionnaireRecord {
  return {
    id: overrides.id ?? 'q-1',
    status: 'Pending',
    ...(overrides.context !== undefined ? { context: overrides.context } : {}),
    questions: overrides.questions ?? TWO_QUESTIONS,
    createdAt: overrides.createdAt ?? CREATED_AT,
  };
}

function makeAnswered(
  overrides: {
    readonly id?: string;
    readonly answers?: readonly string[];
    readonly createdAt?: string;
    readonly resolvedAt?: string;
  } = {},
): QuestionnaireRecord {
  const pending = makePending({
    ...(overrides.id !== undefined ? { id: overrides.id } : {}),
    ...(overrides.createdAt !== undefined ? { createdAt: overrides.createdAt } : {}),
  });
  return resolveQuestionnaireRecord(
    pending,
    {
      outcome: 'Answered',
      ...(overrides.answers !== undefined ? { answers: overrides.answers } : {}),
    },
    overrides.resolvedAt ?? RESOLVED_AT,
  );
}

function makeDismissed(id: string, resolvedAt: string): QuestionnaireRecord {
  return resolveQuestionnaireRecord(makePending({ id }), { outcome: 'Dismissed' }, resolvedAt);
}

function makeStale(id: string, resolvedAt: string): QuestionnaireRecord {
  return staleQuestionnaireRecord(
    makePending({ id, createdAt: '2026-12-30T09:00:00.000Z' }),
    resolvedAt,
  );
}

describe('questionnaire constants', () => {
  it('exposes the settled limits and state version', () => {
    expect(QUESTIONNAIRE_MIN_QUESTIONS).toBe(2);
    expect(QUESTIONNAIRE_MAX_QUESTIONS).toBe(20);
    expect(QUESTIONNAIRE_PROMPT_MAX_LENGTH).toBe(4000);
    expect(QUESTIONNAIRE_RECOMMENDATION_MAX_LENGTH).toBe(2000);
    expect(QUESTIONNAIRE_CONTEXT_MAX_LENGTH).toBe(500);
    expect(QUESTIONNAIRE_ANSWER_MAX_LENGTH).toBe(20000);
    expect(QUESTIONNAIRE_REMARKS_MAX_LENGTH).toBe(20000);
    expect(QUESTIONNAIRES_STATE_VERSION).toBe(1);
  });
});

describe('validateQuestionnaireParams', () => {
  it('accepts two trimmed Questions with optional context and recommendation', () => {
    expect(
      validateQuestionnaireParams({
        context: '  We need to lock down the schema.  ',
        questions: [
          { prompt: '  Which database should we use?  ', recommendation: '  PostgreSQL  ' },
          { prompt: 'Which deployment target?' },
        ],
      }),
    ).toEqual({
      ok: true,
      value: {
        context: 'We need to lock down the schema.',
        questions: [
          { prompt: 'Which database should we use?', recommendation: 'PostgreSQL' },
          { prompt: 'Which deployment target?' },
        ],
      },
    });
  });

  it('omits an absent context and absent recommendations', () => {
    expect(
      validateQuestionnaireParams({
        questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
      }),
    ).toEqual({
      ok: true,
      value: {
        questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
      },
    });
  });

  it('accepts exactly 20 Questions and rejects 21', () => {
    const twenty = Array.from({ length: QUESTIONNAIRE_MAX_QUESTIONS }, (_, index) => ({
      prompt: `Question ${String(index + 1)}?`,
    }));
    const accepted = validateQuestionnaireParams({ questions: twenty });
    expect(accepted.ok).toBe(true);
    if (accepted.ok) {
      expect(accepted.value.questions).toHaveLength(QUESTIONNAIRE_MAX_QUESTIONS);
    }

    const twentyOne = [
      ...twenty,
      { prompt: `Question ${String(QUESTIONNAIRE_MAX_QUESTIONS + 1)}?` },
    ];
    expect(validateQuestionnaireParams({ questions: twentyOne })).toEqual({
      ok: false,
      error: 'A Questionnaire can have at most 20 Questions.',
    });
  });

  it('rejects zero or one Question with the single-question guidance', () => {
    const singleQuestionError =
      'A Questionnaire needs at least two Questions; ask a single question in chat instead.';
    expect(validateQuestionnaireParams({ questions: [] })).toEqual({
      ok: false,
      error: singleQuestionError,
    });
    expect(validateQuestionnaireParams({ questions: [{ prompt: 'Only one?' }] })).toEqual({
      ok: false,
      error: singleQuestionError,
    });
  });

  it('rejects non-object payloads and non-array questions', () => {
    for (const value of [null, undefined, 'questionnaire', 42, []]) {
      expect(validateQuestionnaireParams(value)).toEqual({
        ok: false,
        error: 'Questionnaire details must be an object.',
      });
    }
    expect(validateQuestionnaireParams({ questions: 'nope' })).toEqual({
      ok: false,
      error: 'Questionnaire questions must be an array.',
    });
    expect(validateQuestionnaireParams({})).toEqual({
      ok: false,
      error: 'Questionnaire questions must be an array.',
    });
  });

  it('rejects malformed Question entries and blank prompts', () => {
    expect(
      validateQuestionnaireParams({ questions: ['not an object', { prompt: 'Second?' }] }),
    ).toEqual({
      ok: false,
      error: 'Question 1 must be an object.',
    });
    for (const prompt of ['', '   ', 42, null]) {
      expect(
        validateQuestionnaireParams({
          questions: [{ prompt: 'First?' }, { prompt }],
        }),
      ).toEqual({
        ok: false,
        error: 'Question 2 prompt must be a non-empty string.',
      });
    }
  });

  it('rejects blank or non-string recommendations and context', () => {
    for (const recommendation of ['', '   ', 42]) {
      expect(
        validateQuestionnaireParams({
          questions: [{ prompt: 'First?', recommendation }, { prompt: 'Second?' }],
        }),
      ).toEqual({
        ok: false,
        error: 'Question 1 recommendation must be a non-empty string when provided.',
      });
    }
    for (const context of ['', '   ', 42]) {
      expect(
        validateQuestionnaireParams({
          context,
          questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
        }),
      ).toEqual({
        ok: false,
        error: 'Questionnaire context must be a non-empty string when provided.',
      });
    }
  });

  it('enforces prompt, recommendation, and context length caps after trimming', () => {
    const maxPrompt = 'p'.repeat(QUESTIONNAIRE_PROMPT_MAX_LENGTH);
    const maxRecommendation = 'r'.repeat(QUESTIONNAIRE_RECOMMENDATION_MAX_LENGTH);
    const maxContext = 'c'.repeat(QUESTIONNAIRE_CONTEXT_MAX_LENGTH);

    expect(
      validateQuestionnaireParams({
        context: `  ${maxContext}  `,
        questions: [
          { prompt: `  ${maxPrompt}  `, recommendation: `  ${maxRecommendation}  ` },
          { prompt: 'Second?' },
        ],
      }).ok,
    ).toBe(true);

    expect(
      validateQuestionnaireParams({
        questions: [{ prompt: `${maxPrompt}p` }, { prompt: 'Second?' }],
      }),
    ).toEqual({
      ok: false,
      error: 'Question 1 prompt must be at most 4000 characters.',
    });
    expect(
      validateQuestionnaireParams({
        questions: [
          { prompt: 'First?', recommendation: `${maxRecommendation}r` },
          { prompt: 'Second?' },
        ],
      }),
    ).toEqual({
      ok: false,
      error: 'Question 1 recommendation must be at most 2000 characters.',
    });
    expect(
      validateQuestionnaireParams({
        context: `${maxContext}c`,
        questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
      }),
    ).toEqual({
      ok: false,
      error: 'Questionnaire context must be at most 500 characters.',
    });
  });
});

describe('parseQuestionnaireRecord', () => {
  it('parses an Answered record, trims text, and keeps blank answers', () => {
    expect(
      parseQuestionnaireRecord({
        id: 'q-1',
        status: 'Answered',
        context: '  Why we are asking  ',
        questions: [
          { prompt: '  First?  ', recommendation: '  First rec  ', answer: '  First answer  ' },
          { prompt: 'Second?', answer: '   ' },
        ],
        remarks: '  Human remarks  ',
        createdAt: CREATED_AT,
        resolvedAt: RESOLVED_AT,
        ignored: true,
      }),
    ).toEqual({
      id: 'q-1',
      status: 'Answered',
      context: 'Why we are asking',
      questions: [
        { prompt: 'First?', recommendation: 'First rec', answer: 'First answer' },
        { prompt: 'Second?', answer: '' },
      ],
      remarks: 'Human remarks',
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    });
  });

  it('preserves Pending status for live IPC snapshots', () => {
    expect(parseQuestionnaireRecord(makePending())).toEqual(makePending());
    expect(parseQuestionnaireRecord({ ...makePending(), resolvedAt: RESOLVED_AT })).toEqual({
      ...makePending(),
      resolvedAt: RESOLVED_AT,
    });
  });

  it('drops blank or wrong-typed optional fields without discarding the record', () => {
    expect(
      parseQuestionnaireRecord({
        id: 'q-2',
        status: 'Dismissed',
        context: '   ',
        questions: [
          { prompt: 'First?', recommendation: '   ' },
          { prompt: 'Second?', recommendation: 42, answer: 9 },
        ],
        remarks: '   ',
        createdAt: CREATED_AT,
        resolvedAt: RESOLVED_AT,
      }),
    ).toEqual({
      id: 'q-2',
      status: 'Dismissed',
      questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    });
    expect(
      parseQuestionnaireRecord({
        id: 'q-3',
        status: 'Dismissed',
        context: 7,
        questions: [{ prompt: 'First?', recommendation: 'First rec' }, { prompt: 'Second?' }],
        remarks: 12,
        createdAt: CREATED_AT,
        resolvedAt: RESOLVED_AT,
      }),
    ).toEqual({
      id: 'q-3',
      status: 'Dismissed',
      questions: [{ prompt: 'First?', recommendation: 'First rec' }, { prompt: 'Second?' }],
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    });
  });

  it('rejects malformed records', () => {
    const base = {
      id: 'q-1',
      status: 'Answered',
      questions: [
        { prompt: 'First?', answer: 'A' },
        { prompt: 'Second?', answer: '' },
      ],
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    };
    for (const value of [
      null,
      undefined,
      'questionnaire',
      [],
      {},
      { ...base, id: '' },
      { ...base, id: 42 },
      { ...base, status: 'Pending?' },
      { ...base, createdAt: '' },
      { ...base, questions: 'nope' },
      { ...base, questions: [] },
      { ...base, questions: [{ prompt: 'Only one?', answer: '' }] },
      {
        ...base,
        questions: [
          { prompt: 'First?', answer: 'A' },
          { prompt: '   ', answer: '' },
        ],
      },
      { ...base, questions: [{ prompt: 'First?', answer: 'A' }, 'Second?'] },
    ]) {
      expect(parseQuestionnaireRecord(value)).toBeNull();
    }
  });
});

describe('parsePendingQuestionnaire', () => {
  it('parses a Pending Questionnaire, trims text, and ignores extra fields', () => {
    expect(
      parsePendingQuestionnaire({
        id: 'q-1',
        context: '  Why we are asking  ',
        questions: [
          { prompt: '  First?  ', recommendation: '  First rec  ', answer: 'ignored' },
          { prompt: 'Second?', answer: 'ignored' },
        ],
        createdAt: CREATED_AT,
        status: 'Answered',
        resolvedAt: RESOLVED_AT,
      }),
    ).toEqual({
      id: 'q-1',
      context: 'Why we are asking',
      questions: [{ prompt: 'First?', recommendation: 'First rec' }, { prompt: 'Second?' }],
      createdAt: CREATED_AT,
    });
  });

  it('omits an absent context and absent recommendations', () => {
    expect(
      parsePendingQuestionnaire({
        id: 'q-2',
        questions: [{ prompt: 'First?', recommendation: 'First rec' }, { prompt: 'Second?' }],
        createdAt: CREATED_AT,
      }),
    ).toEqual({
      id: 'q-2',
      questions: [{ prompt: 'First?', recommendation: 'First rec' }, { prompt: 'Second?' }],
      createdAt: CREATED_AT,
    });
  });

  it('accepts exactly 20 Questions and rejects 21', () => {
    const twenty = Array.from({ length: QUESTIONNAIRE_MAX_QUESTIONS }, (_, index) => ({
      prompt: `Question ${String(index + 1)}?`,
    }));
    expect(
      parsePendingQuestionnaire({ id: 'q-1', questions: twenty, createdAt: CREATED_AT })?.questions,
    ).toHaveLength(QUESTIONNAIRE_MAX_QUESTIONS);
    expect(
      parsePendingQuestionnaire({
        id: 'q-1',
        questions: [...twenty, { prompt: 'One too many?' }],
        createdAt: CREATED_AT,
      }),
    ).toBeNull();
  });

  it('rejects malformed Pending Questionnaires', () => {
    const base = {
      id: 'q-1',
      questions: [{ prompt: 'First?' }, { prompt: 'Second?' }],
      createdAt: CREATED_AT,
    };
    for (const value of [
      null,
      undefined,
      'questionnaire',
      [],
      {},
      { ...base, id: '' },
      { ...base, id: '   ' },
      { ...base, id: 42 },
      { ...base, createdAt: '' },
      { ...base, createdAt: '   ' },
      { ...base, createdAt: 42 },
      { ...base, context: '' },
      { ...base, context: '   ' },
      { ...base, context: 42 },
      { ...base, questions: 'nope' },
      { ...base, questions: [] },
      { ...base, questions: [{ prompt: 'Only one?' }] },
      { ...base, questions: [{ prompt: 'First?' }, 'Second?'] },
      { ...base, questions: [{ prompt: 'First?' }, { prompt: '   ' }] },
      { ...base, questions: [{ prompt: 'First?' }, { prompt: 7 }] },
      { ...base, questions: [{ prompt: 'First?', recommendation: '' }, { prompt: 'Second?' }] },
      {
        ...base,
        questions: [{ prompt: 'First?', recommendation: '   ' }, { prompt: 'Second?' }],
      },
      {
        ...base,
        questions: [{ prompt: 'First?', recommendation: 7 }, { prompt: 'Second?' }],
      },
    ]) {
      expect(parsePendingQuestionnaire(value)).toBeNull();
    }
  });
});

describe('parseQuestionnairesState', () => {
  it('parses version 1 state, skips malformed entries and Sessions, and dedupes record ids', () => {
    const answered = makeAnswered({ id: 'q-2', answers: ['PostgreSQL', ''] });
    const pending = makePending({ id: 'q-3', createdAt: '2026-12-30T10:01:00.000Z' });
    const duplicate = makeAnswered({ id: 'q-2', answers: ['Other', 'Other'] });

    expect(
      parseQuestionnairesState({
        version: QUESTIONNAIRES_STATE_VERSION,
        extra: true,
        sessions: {
          s1: [answered, { id: 'broken' }, pending, duplicate],
          s2: 'not an array',
          s3: [{ id: 'bad-status', status: 'Nope' }],
          '': [answered],
        },
      }),
    ).toEqual({
      version: 1,
      sessions: {
        s1: [answered, { ...pending, status: 'Stale', resolvedAt: pending.createdAt }],
      },
    });
  });

  it('rejects values that are not a version 1 state with a sessions map', () => {
    for (const value of [
      null,
      undefined,
      [],
      'state',
      {},
      { version: 2, sessions: {} },
      { version: '1', sessions: {} },
      { version: 1 },
      { version: 1, sessions: [] },
    ]) {
      expect(parseQuestionnairesState(value)).toBeNull();
    }
    expect(parseQuestionnairesState({ version: 1, sessions: {} })).toEqual({
      version: 1,
      sessions: {},
    });
  });
});

describe('serializeQuestionnairesState', () => {
  it('returns a plain JSON object copy of the versioned state', () => {
    const state: QuestionnairesState = {
      version: 1,
      sessions: {
        s1: [makeAnswered({ id: 'q-1', answers: ['PostgreSQL', ''] })],
        s2: [],
      },
    };
    const serialized = serializeQuestionnairesState(state);
    expect(serialized).toEqual(state);
    expect(serialized).not.toBe(state);
    expect(JSON.parse(JSON.stringify(serialized))).toEqual(state);
  });
});

describe('questionnaire record transitions', () => {
  it('resolves an Answered record with trimmed answers, blank skips, and remarks', () => {
    const pending = makePending({ context: 'Why we are asking' });
    const resolved = resolveQuestionnaireRecord(
      pending,
      {
        outcome: 'Answered',
        answers: ['  PostgreSQL  ', '   ', 'extra ignored'],
        remarks: '  Ready when you are  ',
      },
      RESOLVED_AT,
    );

    expect(resolved).toEqual({
      id: 'q-1',
      status: 'Answered',
      context: 'Why we are asking',
      questions: [
        {
          prompt: 'Which database should we use?',
          recommendation: 'PostgreSQL',
          answer: 'PostgreSQL',
        },
        { prompt: 'Which deployment target?', answer: '' },
      ],
      remarks: 'Ready when you are',
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    });
    expect(pending.status).toBe('Pending');
  });

  it('treats missing answers and blank remarks as blank and omitted', () => {
    expect(
      resolveQuestionnaireRecord(
        makePending(),
        { outcome: 'Answered', answers: ['PostgreSQL'], remarks: '   ' },
        RESOLVED_AT,
      ),
    ).toEqual({
      id: 'q-1',
      status: 'Answered',
      questions: [
        {
          prompt: 'Which database should we use?',
          recommendation: 'PostgreSQL',
          answer: 'PostgreSQL',
        },
        { prompt: 'Which deployment target?', answer: '' },
      ],
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    });
    expect(resolveQuestionnaireRecord(makePending(), { outcome: 'Answered' }, RESOLVED_AT)).toEqual(
      {
        id: 'q-1',
        status: 'Answered',
        questions: [
          { prompt: 'Which database should we use?', recommendation: 'PostgreSQL', answer: '' },
          { prompt: 'Which deployment target?', answer: '' },
        ],
        createdAt: CREATED_AT,
        resolvedAt: RESOLVED_AT,
      },
    );
  });

  it('resolves a Dismissed record without answers or remarks', () => {
    const pending = makePending({ context: 'Why we are asking' });
    expect(
      resolveQuestionnaireRecord(
        pending,
        { outcome: 'Dismissed', answers: ['ignored'], remarks: 'ignored' },
        RESOLVED_AT,
      ),
    ).toEqual({
      id: 'q-1',
      status: 'Dismissed',
      context: 'Why we are asking',
      questions: [
        { prompt: 'Which database should we use?', recommendation: 'PostgreSQL' },
        { prompt: 'Which deployment target?' },
      ],
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    });
  });

  it('leaves already-resolved records unchanged when resolving again', () => {
    const answered = makeAnswered({ answers: ['PostgreSQL', ''] });
    expect(resolveQuestionnaireRecord(answered, { outcome: 'Dismissed' }, LATER_AT)).toBe(answered);
  });

  it('stales a Pending record and leaves already-resolved records unchanged', () => {
    const answered = makeAnswered({ answers: ['PostgreSQL', ''] });
    expect(staleQuestionnaireRecord(answered, LATER_AT)).toBe(answered);
    expect(staleQuestionnaireRecord(makePending(), LATER_AT)).toEqual({
      ...makePending(),
      status: 'Stale',
      resolvedAt: LATER_AT,
    });
  });

  it('builds the Pending overlay payload and returns null for resolved records', () => {
    const pending = makePending({ context: 'Why we are asking' });
    expect(toPendingQuestionnaire(pending)).toEqual({
      id: 'q-1',
      context: 'Why we are asking',
      questions: [
        { prompt: 'Which database should we use?', recommendation: 'PostgreSQL' },
        { prompt: 'Which deployment target?' },
      ],
      createdAt: CREATED_AT,
    });
    expect(toPendingQuestionnaire(makeAnswered({ answers: ['PostgreSQL', ''] }))).toBeNull();
  });
});

describe('questionnaireResultText', () => {
  it('formats an Answered Questionnaire with context, recommendations, answers, and remarks', () => {
    const record: QuestionnaireRecord = {
      id: 'q-1',
      status: 'Answered',
      context: 'We need to lock down the schema.',
      questions: [
        {
          prompt: 'Which database should we use?',
          recommendation: 'PostgreSQL',
          answer: 'PostgreSQL',
        },
        { prompt: 'Which deployment target?', recommendation: 'Kubernetes', answer: '' },
        { prompt: 'Which release window?', answer: 'Next Tuesday' },
      ],
      remarks: 'Prefer managed hosting.',
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    };

    expect(questionnaireResultText(record)).toBe(
      [
        'Questionnaire answered.',
        '',
        'Context: We need to lock down the schema.',
        '',
        'Question 1: Which database should we use?',
        'Recommendation: PostgreSQL',
        'Answer: PostgreSQL',
        '',
        'Question 2: Which deployment target?',
        'Recommendation: Kubernetes',
        'Answer: Left blank',
        '',
        'Question 3: Which release window?',
        'Answer: Next Tuesday',
        '',
        'Remarks: Prefer managed hosting.',
      ].join('\n'),
    );
  });

  it('omits optional sections from an Answered Questionnaire', () => {
    const record: QuestionnaireRecord = {
      id: 'q-1',
      status: 'Answered',
      questions: [
        { prompt: 'First?', answer: '' },
        { prompt: 'Second?', answer: 'Done' },
      ],
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    };
    expect(questionnaireResultText(record)).toBe(
      [
        'Questionnaire answered.',
        '',
        'Question 1: First?',
        'Answer: Left blank',
        '',
        'Question 2: Second?',
        'Answer: Done',
      ].join('\n'),
    );
  });

  it('states that a Dismissed Questionnaire was dismissed without answering', () => {
    expect(questionnaireResultText(makeDismissed('q-1', RESOLVED_AT))).toBe(
      'Questionnaire dismissed: the human dismissed it without answering.',
    );
  });

  it('states that a Stale Questionnaire ended while pending with no answers', () => {
    expect(questionnaireResultText(makeStale('q-1', RESOLVED_AT))).toBe(
      'Questionnaire stale: the Session ended while it was pending and no answers were received.',
    );
  });

  it('states that a Pending Questionnaire has no answers yet', () => {
    expect(questionnaireResultText(makePending())).toBe(
      'Questionnaire pending: no answers have been received yet.',
    );
  });
});

describe('questionnaireToolDetails', () => {
  it('returns structured details for an Answered record', () => {
    expect(
      questionnaireToolDetails({
        id: 'q-1',
        status: 'Answered',
        context: 'Why we are asking',
        questions: [
          { prompt: 'First?', recommendation: 'First rec', answer: 'First answer' },
          { prompt: 'Second?', answer: '' },
        ],
        remarks: 'Human remarks',
        createdAt: CREATED_AT,
        resolvedAt: RESOLVED_AT,
      }),
    ).toEqual({
      id: 'q-1',
      status: 'Answered',
      context: 'Why we are asking',
      questions: [
        { prompt: 'First?', recommendation: 'First rec', answer: 'First answer' },
        { prompt: 'Second?', answer: '' },
      ],
      remarks: 'Human remarks',
    });
  });

  it('omits absent optional fields', () => {
    expect(questionnaireToolDetails(makePending())).toEqual({
      id: 'q-1',
      status: 'Pending',
      questions: [
        { prompt: 'Which database should we use?', recommendation: 'PostgreSQL' },
        { prompt: 'Which deployment target?' },
      ],
    });
  });
});

describe('transcript row helpers', () => {
  it('formats the pending transcript row', () => {
    expect(questionnairePendingTranscriptRow(2)).toBe(
      '[questionnaire] 1 pending · 2 questions · terminal input paused',
    );
    expect(questionnairePendingTranscriptRow(7)).toBe(
      '[questionnaire] 1 pending · 7 questions · terminal input paused',
    );
  });

  it('formats submitted rows for full and partial answers', () => {
    const allAnswered: QuestionnaireRecord = {
      id: 'q-1',
      status: 'Answered',
      questions: [
        { prompt: 'First?', answer: 'One' },
        { prompt: 'Second?', answer: '  Two  ' },
      ],
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    };
    const partial: QuestionnaireRecord = {
      id: 'q-2',
      status: 'Answered',
      questions: [
        { prompt: 'First?', answer: 'One' },
        { prompt: 'Second?', answer: '   ' },
      ],
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    };
    const noneAnswered: QuestionnaireRecord = {
      id: 'q-3',
      status: 'Answered',
      questions: [{ prompt: 'First?', answer: '' }, { prompt: 'Second?' }],
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    };

    expect(questionnaireSubmittedTranscriptRow(allAnswered)).toBe(
      '[questionnaire] 2 answers submitted · continuing',
    );
    expect(questionnaireSubmittedTranscriptRow(partial)).toBe(
      '[questionnaire] 1 of 2 answers answered · continuing',
    );
    expect(questionnaireSubmittedTranscriptRow(noneAnswered)).toBe(
      '[questionnaire] 0 of 2 answers answered · continuing',
    );
  });

  it('formats the dismissed and stale transcript rows', () => {
    expect(questionnaireDismissedTranscriptRow()).toBe('[questionnaire] dismissed · continuing');
    expect(questionnaireStaleTranscriptRow()).toBe('[questionnaire] superseded');
  });
});

describe('history helpers', () => {
  it('orders pending Questionnaires first and resolved ones newest first', () => {
    const pendingOld = makePending({ id: 'p-old', createdAt: '2026-12-30T09:00:00.000Z' });
    const pendingNew = makePending({ id: 'p-new', createdAt: '2026-12-30T09:30:00.000Z' });
    const answered = makeAnswered({
      id: 'a-1',
      answers: ['PostgreSQL', ''],
      createdAt: '2026-12-30T08:00:00.000Z',
      resolvedAt: '2026-12-30T09:05:00.000Z',
    });
    const dismissed = makeDismissed('d-1', '2026-12-30T09:04:00.000Z');
    const stale = makeStale('s-1', '2026-12-30T09:03:00.000Z');
    const input = [stale, answered, pendingOld, dismissed, pendingNew];

    expect(orderQuestionnaires(input).map((record) => record.id)).toEqual([
      'p-new',
      'p-old',
      'a-1',
      'd-1',
      's-1',
    ]);
    expect(input.map((record) => record.id)).toEqual(['s-1', 'a-1', 'p-old', 'd-1', 'p-new']);
  });

  it('breaks timestamp ties stably by original order', () => {
    const first = makeDismissed('first', '2026-12-30T09:05:00.000Z');
    const second = makeDismissed('second', '2026-12-30T09:05:00.000Z');
    const third = makeDismissed('third', '2026-12-30T09:05:00.000Z');
    expect(orderQuestionnaires([second, first, third]).map((record) => record.id)).toEqual([
      'second',
      'first',
      'third',
    ]);
  });

  it('extracts the pending Questionnaire record or null', () => {
    const pending = makePending({ id: 'p-1' });
    const answered = makeAnswered({ id: 'a-1', answers: ['PostgreSQL', ''] });
    expect(pendingQuestionnaireOf([answered, pending])).toBe(pending);
    expect(pendingQuestionnaireOf([answered])).toBeNull();
    expect(pendingQuestionnaireOf([])).toBeNull();
  });

  it('counts non-blank trimmed answers', () => {
    const record: QuestionnaireRecord = {
      id: 'q-1',
      status: 'Answered',
      questions: [
        { prompt: 'First?', answer: '  One  ' },
        { prompt: 'Second?', answer: '' },
        { prompt: 'Third?', answer: '   ' },
        { prompt: 'Fourth?', answer: 'Two' },
      ],
      createdAt: CREATED_AT,
      resolvedAt: RESOLVED_AT,
    };
    expect(questionnaireAnswerCount(record)).toBe(2);
    expect(questionnaireAnswerCount(makePending())).toBe(0);
  });
});

describe('Questionnaire drafts', () => {
  const pending: PendingQuestionnaire = {
    id: 'q-1',
    questions: [
      { prompt: 'Which database should we use?', recommendation: 'PostgreSQL' },
      { prompt: 'Which deployment target?' },
    ],
    createdAt: CREATED_AT,
  };

  it('creates an empty draft with one blank answer per Question', () => {
    const draft = createQuestionnaireDraft(pending);
    expect(draft).toEqual({ answers: ['', ''], remarks: '' });
  });

  it('sets answers and remarks immutably', () => {
    const draft = createQuestionnaireDraft(pending);
    const answered = setDraftAnswer(draft, 1, 'Vercel');
    const withRemarks = setDraftRemarks(answered, '  Ship it  ');

    expect(answered).toEqual({ answers: ['', 'Vercel'], remarks: '' });
    expect(withRemarks).toEqual({ answers: ['', 'Vercel'], remarks: '  Ship it  ' });
    expect(draft).toEqual({ answers: ['', ''], remarks: '' });
    expect(answered).not.toBe(draft);
    expect(withRemarks).not.toBe(answered);
    expect(setDraftAnswer(draft, 2, 'ignored')).toBe(draft);
    expect(setDraftAnswer(draft, -1, 'ignored')).toBe(draft);
  });

  it('fills a recommendation into the matching answer without mutating the draft', () => {
    const draft = createQuestionnaireDraft(pending);
    const filled = fillDraftRecommendation(draft, pending, 0);

    expect(filled).toEqual({ answers: ['PostgreSQL', ''], remarks: '' });
    expect(draft).toEqual({ answers: ['', ''], remarks: '' });
    expect(fillDraftRecommendation(draft, pending, 1)).toBe(draft);
    expect(fillDraftRecommendation(draft, pending, 2)).toBe(draft);
    expect(fillDraftRecommendation(draft, pending, -1)).toBe(draft);
  });

  it('ignores blank recommendations and accepts full Questionnaire records', () => {
    const record = makeAnswered({ answers: ['PostgreSQL', ''] });
    const draft = createQuestionnaireDraft(record);
    const filled = fillDraftRecommendation(draft, record, 0);
    expect(filled).toEqual({ answers: ['PostgreSQL', ''], remarks: '' });

    const blankRecommendation: PendingQuestionnaire = {
      id: 'q-2',
      questions: [{ prompt: 'First?', recommendation: '   ' }, { prompt: 'Second?' }],
      createdAt: CREATED_AT,
    };
    expect(fillDraftRecommendation(draft, blankRecommendation, 0)).toBe(draft);
  });

  it('trims answers and remarks for submission', () => {
    const draft = { answers: ['  PostgreSQL  ', '   ', '  Vercel'], remarks: '  ready  ' };
    expect(draftSubmission(draft)).toEqual({
      answers: ['PostgreSQL', '', 'Vercel'],
      remarks: 'ready',
    });
    expect(draft).toEqual({ answers: ['  PostgreSQL  ', '   ', '  Vercel'], remarks: '  ready  ' });
  });
});
