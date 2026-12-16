import { describe, expect, it } from 'vitest';
import { computeColumn, extractJiraKey, needsReviewFrom, toBoardPullRequest } from './status.ts';
import type { PullRequestFacts, Verdict } from './types.ts';

const person = (login: string) => ({ login, avatarUrl: '' });

function pr(overrides: Partial<PullRequestFacts> = {}): PullRequestFacts {
  return {
    id: 'PR_1',
    repo: 'dcc-backend',
    number: 1,
    title: 'PRIV-123 something',
    url: 'https://github.com/x/y/pull/1',
    branch: 'PRIV-123-something',
    author: person('alice'),
    isDraft: false,
    state: 'OPEN',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    mergedAt: null,
    additions: 1,
    deletions: 1,
    changedFiles: 1,
    comments: 0,
    commentReviews: 0,
    commenters: [],
    reviewDecision: null,
    verdicts: [],
    requestedReviewers: [],
    lastCommitAt: '2026-12-01T00:00:00Z',
    ci: 'SUCCESS',
    hasConflicts: false,
    ...overrides,
  };
}

const verdict = (login: string, state: Verdict['state'], submittedAt: string): Verdict => ({
  reviewer: person(login),
  state,
  submittedAt,
});

describe('computeColumn', () => {
  it('puts untouched PRs in the inbox', () => {
    expect(computeColumn(pr())).toMatchObject({ column: 'inbox', waitingOn: 'reviewer' });
  });

  it('puts drafts and merged PRs in their own columns', () => {
    expect(computeColumn(pr({ isDraft: true })).column).toBe('draft');
    expect(computeColumn(pr({ state: 'MERGED', isDraft: true })).column).toBe('merged');
  });

  it('moves a PR to in_review as soon as someone comments, with no verdict', () => {
    // A conversation comment and a review comment both land here: `commenters` holds either.
    expect(computeColumn(pr({ comments: 1, commenters: ['bob'] })).column).toBe('in_review');
    expect(computeColumn(pr({ commentReviews: 2, commenters: ['bob'] })).column).toBe('in_review');
    expect(computeColumn(pr({ comments: 1, commenters: ['bob'] }))).toMatchObject({ waitingOn: 'reviewer' });
  });

  it('stays in the inbox when the only comments are the author\'s or a bot\'s', () => {
    // `commenters` is empty in both cases - the server drops bots and the author before this.
    expect(computeColumn(pr({ comments: 12, commentReviews: 3, commenters: [] })).column).toBe('inbox');
  });

  it('approves with no required-review rule when one approval exists', () => {
    const r = computeColumn(pr({ verdicts: [verdict('bob', 'APPROVED', '2026-12-02T00:00:00Z')] }));
    expect(r).toMatchObject({ column: 'approved', waitingOn: 'merge' });
  });

  it('keeps it in review when GitHub still requires more approvals', () => {
    const r = computeColumn(
      pr({ reviewDecision: 'REVIEW_REQUIRED', verdicts: [verdict('bob', 'APPROVED', '2026-12-02T00:00:00Z')] }),
    );
    expect(r).toMatchObject({ column: 'in_review', needsMoreApprovals: true });
  });

  it('changes requested beats approvals', () => {
    const r = computeColumn(
      pr({
        verdicts: [
          verdict('bob', 'APPROVED', '2026-12-02T00:00:00Z'),
          verdict('carol', 'CHANGES_REQUESTED', '2026-12-02T00:00:00Z'),
        ],
      }),
    );
    expect(r).toMatchObject({ column: 'changes_requested', waitingOn: 'author' });
  });

  it('flags re-review when the author pushed after changes were requested', () => {
    const r = computeColumn(
      pr({
        lastCommitAt: '2026-12-03T00:00:00Z',
        verdicts: [verdict('carol', 'CHANGES_REQUESTED', '2026-12-02T00:00:00Z')],
      }),
    );
    expect(r).toMatchObject({ column: 'in_review', reReviewNeeded: true, waitingOn: 'reviewer' });
  });

  it("ignores the author's own verdicts", () => {
    expect(computeColumn(pr({ verdicts: [verdict('alice', 'APPROVED', '2026-12-02T00:00:00Z')] })).column).toBe(
      'inbox',
    );
  });
});

describe('extractJiraKey', () => {
  it('prefers the title, falls back to the branch, skips placeholders', () => {
    expect(extractJiraKey('[PRIV-265342] Wizard tweaks', 'x')).toBe('PRIV-265342');
    expect(extractJiraKey('Fix things', 'RW-4353-stride')).toBe('RW-4353');
    expect(extractJiraKey('[PRIV-0000] Merge dev', 'merge-dev')).toBeNull();
  });
});

describe('needsReviewFrom', () => {
  it('is true for a requested reviewer who has not reviewed', () => {
    expect(needsReviewFrom(toBoardPullRequest(pr({ requestedReviewers: ['bob'] })), 'bob')).toBe(true);
  });

  it('is false for the author and for drafts', () => {
    expect(needsReviewFrom(toBoardPullRequest(pr({ requestedReviewers: ['alice'] })), 'alice')).toBe(false);
    expect(needsReviewFrom(toBoardPullRequest(pr({ isDraft: true, requestedReviewers: ['bob'] })), 'bob')).toBe(false);
  });

  it('is true again when the author pushed after my change request', () => {
    const p = pr({
      lastCommitAt: '2026-12-03T00:00:00Z',
      verdicts: [verdict('bob', 'CHANGES_REQUESTED', '2026-12-02T00:00:00Z')],
    });
    expect(needsReviewFrom(toBoardPullRequest(p), 'bob')).toBe(true);
  });
});
