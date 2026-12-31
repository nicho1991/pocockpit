import { describe, expect, it } from 'vitest';

import {
  PROJECT_BRANCH_ANIMALS,
  PROJECT_BRANCH_CITIES,
  PROJECT_BRANCH_COLORS,
  generateProjectBranchName,
  isProjectBranch,
  suggestProjectBranch,
} from '../src/shared/project-branch';

describe('Project Branch generation', () => {
  it('generates feasible feat/<color>-<city>-<animal> names from the curated lists', () => {
    const pick = (index: number) => () => index;
    const name = generateProjectBranchName(pick(0));
    expect(name).toMatch(/^feat\/[a-z]+-[a-z]+-[a-z]+$/);
    expect(isProjectBranch(name)).toBe(true);
    const [color, city, animal] = name.slice('feat/'.length).split('-');
    expect(PROJECT_BRANCH_COLORS).toContain(color);
    expect(PROJECT_BRANCH_CITIES).toContain(city);
    expect(PROJECT_BRANCH_ANIMALS).toContain(animal);
  });

  it('retries until the suggested branch is not taken', () => {
    let seed = 0;
    const sequence = [0, 0.9, 0.5, 0.1, 0.2, 0.3, 0.4, 0.6, 0.7];
    const random = () => {
      const value = sequence[seed % sequence.length] ?? 0;
      seed += 1;
      return value;
    };
    const first = suggestProjectBranch({ random });
    if (first === null) {
      throw new Error('expected a branch name');
    }
    seed = 0;
    let attempts = 0;
    const second = suggestProjectBranch({
      random: () => {
        attempts += 1;
        return random();
      },
      takenBranches: [first],
    });
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
    expect(attempts).toBeGreaterThan(3);
  });

  it('returns null when every attempt collides and rejects malformed branches', () => {
    expect(
      suggestProjectBranch({
        random: () => 0,
        takenBranches: [generateProjectBranchName(() => 0)],
        maxAttempts: 2,
      }),
    ).toBeNull();
    for (const value of [
      'feat/Teal-kyoto-otter',
      'feature/teal-kyoto-otter',
      'feat/teal-kyoto',
      'main',
      '',
    ]) {
      expect(isProjectBranch(value)).toBe(false);
    }
  });
});
