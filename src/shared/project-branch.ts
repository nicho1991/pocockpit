export const PROJECT_BRANCH_PREFIX = 'feat';

export const PROJECT_BRANCH_COLORS = [
  'teal',
  'amber',
  'coral',
  'indigo',
  'olive',
  'slate',
  'plum',
  'cobalt',
] as const;

export const PROJECT_BRANCH_CITIES = [
  'kyoto',
  'lisbon',
  'oslo',
  'quito',
  'lagos',
  'perth',
  'tunis',
  'osaka',
  'lima',
  'zurich',
] as const;

export const PROJECT_BRANCH_ANIMALS = [
  'otter',
  'heron',
  'badger',
  'lynx',
  'marmot',
  'panda',
  'tapir',
  'walrus',
  'gecko',
  'finch',
] as const;

const PROJECT_BRANCH_PATTERN = /^feat\/[a-z]+-[a-z]+-[a-z]+$/;

export const PROJECT_BRANCH_MAX_ATTEMPTS = 200;

export type RandomSource = () => number;

export function isProjectBranch(value: unknown): value is string {
  return typeof value === 'string' && PROJECT_BRANCH_PATTERN.test(value);
}

function pick<T>(words: readonly T[], random: RandomSource): T {
  const raw = random();
  const normalized = Number.isFinite(raw) ? raw : 0;
  const clamped = normalized >= 1 ? 1 - Number.EPSILON : normalized < 0 ? 0 : normalized;
  const index = Math.floor(clamped * words.length);
  return words[Math.min(Math.max(index, 0), words.length - 1)] as T;
}

export function generateProjectBranchName(random: RandomSource = Math.random): string {
  return [
    PROJECT_BRANCH_PREFIX,
    `${pick(PROJECT_BRANCH_COLORS, random)}-${pick(PROJECT_BRANCH_CITIES, random)}-${pick(PROJECT_BRANCH_ANIMALS, random)}`,
  ].join('/');
}

export interface ProjectBranchSuggestionOptions {
  readonly random?: RandomSource;
  readonly takenBranches?: Iterable<string>;
  readonly maxAttempts?: number;
}

export function suggestProjectBranch(options: ProjectBranchSuggestionOptions = {}): string | null {
  const random = options.random ?? Math.random;
  const taken = new Set(options.takenBranches ?? []);
  const maxAttempts = options.maxAttempts ?? PROJECT_BRANCH_MAX_ATTEMPTS;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const candidate = generateProjectBranchName(random);
    if (!taken.has(candidate)) {
      return candidate;
    }
  }
  return null;
}
