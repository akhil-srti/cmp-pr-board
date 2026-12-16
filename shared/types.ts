// Types shared by the server (which builds them) and the web app (which renders them).

export type Column = 'draft' | 'inbox' | 'in_review' | 'changes_requested' | 'approved' | 'merged';

export type ReviewVerdict = 'APPROVED' | 'CHANGES_REQUESTED';

export type WaitingOn = 'reviewer' | 'author' | 'merge' | null;

export type CiState = 'SUCCESS' | 'FAILURE' | 'ERROR' | 'PENDING' | 'EXPECTED' | null;

export interface Person {
  login: string;
  avatarUrl: string;
}

export interface Verdict {
  reviewer: Person;
  state: ReviewVerdict;
  submittedAt: string;
}

/** Raw-ish PR facts pulled from GitHub; everything needed to compute the column. */
export interface PullRequestFacts {
  id: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  branch: string;
  author: Person;
  isDraft: boolean;
  state: 'OPEN' | 'MERGED' | 'CLOSED';
  createdAt: string;
  updatedAt: string;
  mergedAt: string | null;
  additions: number;
  deletions: number;
  changedFiles: number;
  comments: number;
  /** Count of COMMENTED reviews (someone looked but gave no verdict). */
  commentReviews: number;
  /**
   * Logins of people who commented without giving a verdict - in the PR conversation or as a
   * COMMENTED review (inline comments and thread replies are COMMENTED reviews on GitHub).
   * Bots and the PR author's own comments are left out, so this means "a human has engaged".
   */
  commenters: string[];
  /** GitHub's reviewDecision; null when the branch has no required-review rule. */
  reviewDecision: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null;
  /** Latest APPROVED / CHANGES_REQUESTED review per reviewer (DISMISSED excluded). */
  verdicts: Verdict[];
  /** Logins of users with a pending review request. */
  requestedReviewers: string[];
  lastCommitAt: string | null;
  ci: CiState;
  hasConflicts: boolean;
}

export interface BoardPullRequest extends PullRequestFacts {
  column: Column;
  waitingOn: WaitingOn;
  /** Changes were requested, but the author pushed afterwards. */
  reReviewNeeded: boolean;
  /** Approvals exist but GitHub still says REVIEW_REQUIRED (needs more approvals). */
  needsMoreApprovals: boolean;
  jiraKey: string | null;
  /** Jira details for `jiraKey`; null when Jira isn't configured or the key wasn't found. */
  jira: JiraTicket | null;
}

export interface Sprint {
  id: number;
  name: string;
  state: 'active' | 'closed' | 'future';
  startDate: string | null;
  endDate: string | null;
  goal: string;
}

export interface JiraTicket {
  key: string;
  summary: string;
  status: string;
  /** Jira status category: new | indeterminate | done. */
  statusCategory: string;
  /** Ticket is in the board's active sprint. */
  inActiveSprint: boolean;
  /** How many sprints the ticket has been in (including the current one). >1 = carried over. */
  sprintCount: number;
}

export interface SprintInfo {
  /** Active sprint of the configured Jira board, or null if none / Jira not configured. */
  active: Sprint | null;
  boardUrl: string;
  /** Set when Jira credentials are missing - the UI shows a hint instead of the sprint. */
  configured: boolean;
  error: string | null;
}

export interface BoardResponse {
  org: string;
  repos: string[];
  jiraBaseUrl: string;
  members: Person[];
  /** Login of the account behind the server's token; default viewer in the UI. */
  tokenOwner: string;
  syncedAt: string | null;
  syncing: boolean;
  error: string | null;
  sprint: SprintInfo;
  pullRequests: BoardPullRequest[];
}
