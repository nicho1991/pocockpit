import { describe, expect, it } from 'vitest';

import {
  PROJECT_NAME_MAX_LENGTH,
  UNGROUPED_PROJECT_NAME,
  canMoveSessionToProject,
  checkProjectName,
  moveToProjectCompatibility,
  normalizeProjectName,
  projectNameLength,
} from '../src/shared/project';

describe('Project name normalization', () => {
  it('trims and collapses internal whitespace', () => {
    expect(normalizeProjectName('  Acme   Labs \n')).toBe('Acme Labs');
    expect(normalizeProjectName('Ungrouped')).toBe(UNGROUPED_PROJECT_NAME);
  });

  it('accepts duplicates, literal Ungrouped, and names up to 60 characters', () => {
    expect(normalizeProjectName('Acme')).toBe('Acme');
    expect(normalizeProjectName('a'.repeat(PROJECT_NAME_MAX_LENGTH))).toBe(
      'a'.repeat(PROJECT_NAME_MAX_LENGTH),
    );
  });

  it('rejects empty, whitespace-only and too-long names', () => {
    expect(normalizeProjectName('')).toBeNull();
    expect(normalizeProjectName('   \n\t ')).toBeNull();
    expect(normalizeProjectName('a'.repeat(PROJECT_NAME_MAX_LENGTH + 1))).toBeNull();
  });
});

describe('Shared Project name checks', () => {
  it('reports empty, too-long and normalized valid checks with a shared length', () => {
    expect(checkProjectName('  Acme   Labs ')).toEqual({ status: 'valid', name: 'Acme Labs' });
    expect(checkProjectName('  ')).toEqual({ status: 'empty' });
    expect(checkProjectName('a'.repeat(PROJECT_NAME_MAX_LENGTH + 1))).toEqual({
      status: 'too-long',
    });
    expect(projectNameLength('  Acme   Labs ')).toBe(9);
  });
});

describe('Move to Project compatibility', () => {
  const alphaProject = {
    id: 'p_alpha',
    name: 'Alpha',
    archived: false,
    directory: '/work/alpha',
    branch: 'feat/teal-kyoto-otter',
  };
  const legacyProject = {
    id: 'p_legacy',
    name: 'Legacy',
    archived: false,
    directory: null,
    branch: null,
  };
  const archivedProject = {
    id: 'p_archived',
    name: 'Archived',
    archived: true,
    directory: '/work/alpha',
    branch: 'feat/teal-kyoto-otter',
  };
  const moveProjects = [
    alphaProject,
    {
      id: 'p_beta',
      name: 'Beta',
      archived: false,
      directory: '/work/beta',
      branch: 'feat/amber-lisbon-otter',
    },
    legacyProject,
    archivedProject,
  ];

  it('allows only Projects whose Project Directory matches the Session Working Directory', () => {
    expect(canMoveSessionToProject(alphaProject, '/work/alpha')).toBe(true);
    expect(canMoveSessionToProject(alphaProject, '/work/alpha/')).toBe(true);
    expect(canMoveSessionToProject(alphaProject, '/work/beta')).toBe(false);
    expect(canMoveSessionToProject(legacyProject, '/work/alpha')).toBe(false);
    expect(canMoveSessionToProject(archivedProject, '/work/alpha')).toBe(false);
    expect(
      canMoveSessionToProject({ ...alphaProject, branch: null }, '/work/alpha'),
    ).toBe(false);
  });

  it('lists only compatible Projects and always allows Ungrouped', () => {
    const compatibility = moveToProjectCompatibility(moveProjects, {
      workingDirectory: '/work/alpha',
      projectId: null,
    });
    expect(compatibility.ungroupedAllowed).toBe(true);
    expect(compatibility.projects).toEqual([
      { id: 'p_alpha', name: 'Alpha', current: false, allowed: true },
    ]);
  });

  it('keeps a grandfathered current Project visible but marks a mismatched move disallowed', () => {
    const compatibility = moveToProjectCompatibility(moveProjects, {
      workingDirectory: '/work/elsewhere',
      projectId: 'p_legacy',
    });
    expect(compatibility.ungroupedAllowed).toBe(true);
    expect(compatibility.projects).toEqual([
      { id: 'p_legacy', name: 'Legacy', current: true, allowed: false },
    ]);
  });

  it('does not rewrite or offer a legacy Project as a new destination', () => {
    const compatibility = moveToProjectCompatibility(moveProjects, {
      workingDirectory: '/work/alpha',
      projectId: 'p_beta',
    });
    expect(compatibility.projects).toEqual([
      { id: 'p_alpha', name: 'Alpha', current: false, allowed: true },
      { id: 'p_beta', name: 'Beta', current: true, allowed: false },
    ]);
    expect(compatibility.projects.some((project) => project.id === 'p_legacy')).toBe(false);
    expect(
      moveToProjectCompatibility(moveProjects, {
        workingDirectory: '/work/legacy',
        projectId: null,
      }).projects,
    ).toEqual([]);
  });
});
