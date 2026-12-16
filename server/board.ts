import { toBoardPullRequest } from '../shared/status.ts';
import type { BoardPullRequest, BoardResponse, Person, SprintInfo } from '../shared/types.ts';
import { config } from './config.ts';
import type { GitHubClient } from './github.ts';
import type { JiraClient } from './jira.ts';

/**
 * Builds the GitHub search strings. Multiple `repo:` and `author:` qualifiers are OR-ed by
 * GitHub, so one query covers every team member across every repo.
 *
 * Scope: PRs *authored* by team members. Outside PRs that merely request a CMP reviewer
 * are excluded - the repos auto-request reviewers broadly and that would add ~170 cards.
 */
export function buildSearchQueries(org: string, repos: string[], authors: string[], mergedSince: string): string[] {
  const repoQ = repos.map((r) => `repo:${org}/${r}`).join(' ');
  const authorQ = authors.map((a) => `author:${a}`).join(' ');
  return [
    `is:pr is:open archived:false ${repoQ} ${authorQ}`,
    `is:pr is:merged merged:>=${mergedSince} ${repoQ} ${authorQ}`,
  ];
}

/** Holds the last good snapshot in memory and refreshes it on a timer / on demand. */
export class BoardStore {
  private gh: GitHubClient;
  private jira: JiraClient | null;
  private state: BoardResponse;
  private inFlight: Promise<void> | null = null;
  private lastSyncStartedAt = 0;

  constructor(gh: GitHubClient, jira: JiraClient | null) {
    this.gh = gh;
    this.jira = jira;
    this.state = {
      org: config.org,
      repos: config.repos,
      jiraBaseUrl: config.jiraBaseUrl,
      members: [],
      tokenOwner: '',
      syncedAt: null,
      syncing: false,
      error: null,
      sprint: {
        active: null,
        boardUrl: `${config.jiraBaseUrl}/secure/RapidBoard.jspa?rapidView=${config.jiraBoardId}`,
        configured: jira !== null,
        error: null,
      },
      pullRequests: [],
    };
  }

  snapshot(): BoardResponse {
    return { ...this.state, syncing: this.inFlight !== null };
  }

  /** Starts a sync unless one is running or one started very recently. Returns when it settles. */
  sync(force = false): Promise<void> {
    if (this.inFlight) return this.inFlight;
    if (!force && Date.now() - this.lastSyncStartedAt < config.minSyncGapMs) return Promise.resolve();
    this.lastSyncStartedAt = Date.now();
    this.inFlight = this.doSync().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async doSync(): Promise<void> {
    const started = Date.now();
    try {
      const [tokenOwner, members] = await Promise.all([
        this.state.tokenOwner ? Promise.resolve(this.state.tokenOwner) : this.gh.viewerLogin(),
        this.gh.teamMembers(config.org, config.team),
      ]);
      if (members.length === 0) throw new Error(`Team ${config.org}/${config.team} has no visible members`);

      const mergedSince = new Date(Date.now() - config.mergedWindowDays * 86_400_000).toISOString().slice(0, 10);
      const queries = buildSearchQueries(
        config.org,
        config.repos,
        members.map((m: Person) => m.login),
        mergedSince,
      );
      const batches = await Promise.all(queries.map((q) => this.gh.searchPullRequests(q)));

      const byId = new Map(batches.flat().map((pr) => [pr.id, pr]));
      const pullRequests = [...byId.values()].map(toBoardPullRequest);
      const sprint = await this.enrichWithJira(pullRequests);
      this.state = {
        ...this.state,
        tokenOwner,
        members: members.sort((a, b) => a.login.localeCompare(b.login)),
        pullRequests,
        sprint,
        syncedAt: new Date().toISOString(),
        error: null,
      };
      console.log(`[sync] ${byId.size} PRs for ${members.length} members in ${Date.now() - started}ms`);
    } catch (err) {
      // Keep the last good data on screen; surface the error alongside it.
      this.state = { ...this.state, error: err instanceof Error ? err.message : String(err) };
      console.error('[sync] failed:', this.state.error);
    }
  }

  /**
   * Adds the active sprint and per-ticket Jira data. Jira failures never block the GitHub
   * board: on error the PRs keep the previous sync's Jira data and the header shows the error.
   */
  private async enrichWithJira(pullRequests: BoardPullRequest[]): Promise<SprintInfo> {
    const previous = this.state.sprint;
    if (!this.jira) return previous;
    try {
      const active = await this.jira.activeSprint(config.jiraBoardId);
      const keys = [...new Set(pullRequests.flatMap((pr) => (pr.jiraKey ? [pr.jiraKey] : [])))];
      const tickets = await this.jira.tickets(keys, active?.id ?? null);
      for (const pr of pullRequests) pr.jira = pr.jiraKey ? (tickets.get(pr.jiraKey) ?? null) : null;
      return { ...previous, active, error: null };
    } catch (err) {
      const prevJira = new Map(this.state.pullRequests.map((pr) => [pr.id, pr.jira]));
      for (const pr of pullRequests) pr.jira = prevJira.get(pr.id) ?? null;
      const error = err instanceof Error ? err.message : String(err);
      console.error('[sync] jira failed:', error);
      return { ...previous, error };
    }
  }
}
