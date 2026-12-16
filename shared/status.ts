import type { BoardPullRequest, Column, PullRequestFacts, WaitingOn } from './types.ts';

/**
 * Board column rules. Everything is derived from GitHub - nothing is stored or moved by hand.
 *
 * Why not just use GitHub's `reviewDecision`? It is only set when the base branch has a
 * required-review rule (dcc-frontend has none, so it's empty there), and it never says
 * whether the author has pushed fixes since changes were requested. So we work from the
 * per-reviewer verdicts instead, and use `reviewDecision` only where it adds information.
 *
 *   merged                                         -> merged
 *   draft                                          -> draft
 *   any CHANGES_REQUESTED, no commit since          -> changes_requested (waiting on author)
 *   any CHANGES_REQUESTED, author pushed since      -> in_review (re-review needed)
 *   approved (decision APPROVED, or no rule + >=1)  -> approved (waiting on merge)
 *   anyone commented without a verdict              -> in_review (waiting on reviewer)
 *   nothing yet                                     -> inbox (waiting on reviewer)
 *
 * A comment counts whether it was left in the PR conversation or as a review comment: someone
 * writing "why this constant?" in the conversation box has engaged with the PR just as much as
 * someone writing it on a diff line. `commenters` already excludes bots and the author, which
 * matters because CodeRabbit, github-actions and claude comment on nearly every PR.
 */
export function computeColumn(pr: PullRequestFacts): {
  column: Column;
  waitingOn: WaitingOn;
  reReviewNeeded: boolean;
  needsMoreApprovals: boolean;
} {
  if (pr.state === 'MERGED') {
    return { column: 'merged', waitingOn: null, reReviewNeeded: false, needsMoreApprovals: false };
  }
  if (pr.isDraft) {
    return { column: 'draft', waitingOn: 'author', reReviewNeeded: false, needsMoreApprovals: false };
  }

  const verdicts = pr.verdicts.filter((v) => v.reviewer.login !== pr.author.login);
  const changeRequests = verdicts.filter((v) => v.state === 'CHANGES_REQUESTED');
  const approvals = verdicts.filter((v) => v.state === 'APPROVED');

  if (changeRequests.length > 0) {
    const lastChangeRequest = latest(changeRequests.map((v) => v.submittedAt));
    const pushedSince = pr.lastCommitAt !== null && pr.lastCommitAt > lastChangeRequest;
    return pushedSince
      ? { column: 'in_review', waitingOn: 'reviewer', reReviewNeeded: true, needsMoreApprovals: false }
      : { column: 'changes_requested', waitingOn: 'author', reReviewNeeded: false, needsMoreApprovals: false };
  }

  if (approvals.length > 0) {
    if (pr.reviewDecision === 'REVIEW_REQUIRED') {
      return { column: 'in_review', waitingOn: 'reviewer', reReviewNeeded: false, needsMoreApprovals: true };
    }
    return { column: 'approved', waitingOn: 'merge', reReviewNeeded: false, needsMoreApprovals: false };
  }

  if (pr.commenters.length > 0) {
    return { column: 'in_review', waitingOn: 'reviewer', reReviewNeeded: false, needsMoreApprovals: false };
  }

  return { column: 'inbox', waitingOn: 'reviewer', reReviewNeeded: false, needsMoreApprovals: false };
}

const JIRA_KEY = /\b([A-Z][A-Z0-9]{1,9}-(?!0+\b)\d+)\b/;

/** First Jira key in the title, else in the branch name. PRIV-0000 placeholders are ignored. */
export function extractJiraKey(title: string, branch: string): string | null {
  return title.match(JIRA_KEY)?.[1] ?? branch.match(JIRA_KEY)?.[1] ?? null;
}

export function toBoardPullRequest(pr: PullRequestFacts): BoardPullRequest {
  return { ...pr, ...computeColumn(pr), jiraKey: extractJiraKey(pr.title, pr.branch), jira: null };
}

/**
 * Viewer-relative: does this PR need a review from `viewer` right now?
 * True when they are a requested reviewer (or gave a verdict that is now stale because
 * the author pushed), they are not the author, and the PR is open and not a draft.
 */
export function needsReviewFrom(pr: BoardPullRequest, viewer: string): boolean {
  if (pr.author.login === viewer || pr.column === 'merged' || pr.column === 'draft') return false;
  const mine = pr.verdicts.find((v) => v.reviewer.login === viewer);
  if (mine) {
    // Already reviewed: only needs them again if the author pushed after their verdict.
    return pr.lastCommitAt !== null && pr.lastCommitAt > mine.submittedAt && mine.state === 'CHANGES_REQUESTED';
  }
  return pr.requestedReviewers.includes(viewer);
}

function latest(isoDates: string[]): string {
  return isoDates.reduce((a, b) => (a > b ? a : b));
}
