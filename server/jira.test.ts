import { describe, expect, it } from 'vitest';
import { toSprint, toTicket, type RawIssue } from './jira.ts';

// Shapes copied from real securitiai.atlassian.net responses (customfield_10019 = Sprint).
const sprint1756 = {
  id: 1756,
  name: 'PRIV Sprint 1.156 - Dec 1st',
  state: 'active',
  boardId: 13,
  startDate: '2026-12-02T05:08:28.476Z',
  endDate: '2027-01-12T05:00:00.000Z',
  goal: '',
};
const sprint1755 = { ...sprint1756, id: 1755, name: 'PRIV Sprint 1.155 - Nov 3rd', state: 'closed' };

const issue = (sprints: unknown): RawIssue => ({
  key: 'PRIV-271440',
  fields: {
    summary: 'Bulk consent upload route',
    status: { name: 'Under Review', statusCategory: { key: 'indeterminate' } },
    customfield_10019: sprints,
  },
});

describe('jira mapping', () => {
  it('maps a sprint', () => {
    expect(toSprint(sprint1756)).toEqual({
      id: 1756,
      name: 'PRIV Sprint 1.156 - Dec 1st',
      state: 'active',
      startDate: '2026-12-02T05:08:28.476Z',
      endDate: '2027-01-12T05:00:00.000Z',
      goal: '',
    });
  });

  it('marks tickets in the active sprint and counts carry-overs', () => {
    expect(toTicket(issue([sprint1756, sprint1755]), 'customfield_10019', 1756)).toMatchObject({
      key: 'PRIV-271440',
      status: 'Under Review',
      inActiveSprint: true,
      sprintCount: 2,
    });
  });

  it('handles tickets with no sprint field and no active sprint', () => {
    expect(toTicket(issue(null), 'customfield_10019', 1756)).toMatchObject({ inActiveSprint: false, sprintCount: 0 });
    expect(toTicket(issue([sprint1756]), 'customfield_10019', null).inActiveSprint).toBe(false);
  });
});
