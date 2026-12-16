import type { CiState, Person, PullRequestFacts, Verdict } from '../shared/types.ts';

const API = 'https://api.github.com';

export class GitHubClient {
  private token: string;

  constructor(token: string) {
    this.token = token;
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${API}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'cmp-pr-board',
        ...init?.headers,
      },
    });
    if (!res.ok) throw new Error(`GitHub ${res.status} on ${path}: ${(await res.text()).slice(0, 300)}`);
    return (await res.json()) as T;
  }

  async graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const body = await this.request<{ data?: T; errors?: { message: string }[] }>('/graphql', {
      method: 'POST',
      body: JSON.stringify({ query, variables }),
    });
    if (body.errors?.length) throw new Error(`GitHub GraphQL: ${body.errors.map((e) => e.message).join('; ')}`);
    return body.data as T;
  }

  async viewerLogin(): Promise<string> {
    return (await this.request<{ login: string }>('/user')).login;
  }

  async teamMembers(org: string, team: string): Promise<Person[]> {
    const members: Person[] = [];
    for (let page = 1; ; page++) {
      const batch = await this.request<{ login: string; avatar_url: string }[]>(
        `/orgs/${org}/teams/${team}/members?per_page=100&page=${page}`,
      );
      members.push(...batch.map((m) => ({ login: m.login, avatarUrl: m.avatar_url })));
      if (batch.length < 100) return members;
    }
  }

  /** Runs a PR search and follows pagination. GitHub search caps at 1000 results. */
  async searchPullRequests(searchQuery: string): Promise<PullRequestFacts[]> {
    const results: PullRequestFacts[] = [];
    let after: string | null = null;
    do {
      const data: SearchResponse = await this.graphql<SearchResponse>(SEARCH_QUERY, { q: searchQuery, after });
      for (const node of data.search.nodes) if (node?.number) results.push(toFacts(node));
      after = data.search.pageInfo.hasNextPage ? data.search.pageInfo.endCursor : null;
    } while (after);
    return results;
  }
}

const SEARCH_QUERY = /* GraphQL */ `
  query ($q: String!, $after: String) {
    search(type: ISSUE, query: $q, first: 50, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes {
        ... on PullRequest {
          id number title url isDraft state createdAt updatedAt mergedAt
          additions deletions changedFiles mergeable reviewDecision headRefName
          repository { name }
          author { login avatarUrl }
          # The authors decide the column (see humanCommenters below); the totalCounts stay exact
          # and feed the card's comment count. These two node selections are what makes this query
          # expensive: GitHub starts answering 502 the deeper a search paginates, and the depth it
          # survives scales with the size asked for here (at 50 it managed 2 pages of an unfiltered
          # repo-wide search, at 5 it managed 5). The board's own author-filtered searches are one
          # or two pages, so 50 is safe there - widen the search and this is the first thing to cut.
          comments(last: 50) { totalCount nodes { author { login __typename } } }
          commentReviews: reviews(states: COMMENTED, last: 50) { totalCount nodes { author { login __typename } } }
          latestOpinionatedReviews(first: 30) {
            nodes { state submittedAt author { login avatarUrl } }
          }
          reviewRequests(first: 30) {
            nodes { requestedReviewer { ... on User { login } } }
          }
          commits(last: 1) {
            nodes { commit { committedDate statusCheckRollup { state } } }
          }
        }
      }
    }
  }
`;

interface SearchResponse {
  search: {
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
    nodes: (RawPullRequest | null)[];
  };
}

interface RawPullRequest {
  id: string;
  number: number;
  title: string;
  url: string;
  isDraft: boolean;
  state: 'OPEN' | 'MERGED' | 'CLOSED';
  createdAt: string;
  updatedAt: string;
  mergedAt: string | null;
  additions: number;
  deletions: number;
  changedFiles: number;
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
  reviewDecision: PullRequestFacts['reviewDecision'] | '';
  headRefName: string;
  repository: { name: string };
  author: { login: string; avatarUrl: string } | null;
  comments: { totalCount: number; nodes: { author: RawActor | null }[] };
  commentReviews: { totalCount: number; nodes: { author: RawActor | null }[] };
  latestOpinionatedReviews: {
    nodes: { state: string; submittedAt: string | null; author: { login: string; avatarUrl: string } | null }[];
  };
  reviewRequests: { nodes: { requestedReviewer: { login?: string } | null }[] };
  commits: { nodes: { commit: { committedDate: string; statusCheckRollup: { state: CiState } | null } }[] };
}

interface RawActor {
  login: string;
  __typename: string;
}

const GHOST: Person = { login: 'ghost', avatarUrl: '' };

/**
 * Logins of real people who commented, minus the PR author - "has anyone engaged with this PR".
 * Bots are dropped: CodeRabbit, github-actions and claude comment on nearly every PR, so without
 * this every PR would look reviewed.
 */
export function humanCommenters(authorLogin: string, actors: (RawActor | null)[]): string[] {
  const author = authorLogin.toLowerCase();
  const logins = actors
    .filter((a): a is RawActor => Boolean(a) && !isBotActor(a!))
    .map((a) => a.login)
    .filter((login) => login.toLowerCase() !== author);
  return [...new Set(logins)];
}

function isBotActor(actor: RawActor): boolean {
  return actor.__typename === 'Bot' || actor.login.endsWith('[bot]');
}

function toFacts(raw: RawPullRequest): PullRequestFacts {
  const lastCommit = raw.commits.nodes[0]?.commit ?? null;
  const verdicts: Verdict[] = raw.latestOpinionatedReviews.nodes
    .filter((r) => (r.state === 'APPROVED' || r.state === 'CHANGES_REQUESTED') && r.author && r.submittedAt)
    .map((r) => ({
      reviewer: { login: r.author!.login, avatarUrl: r.author!.avatarUrl },
      state: r.state as Verdict['state'],
      submittedAt: r.submittedAt!,
    }));

  return {
    id: raw.id,
    repo: raw.repository.name,
    number: raw.number,
    title: raw.title,
    url: raw.url,
    branch: raw.headRefName,
    author: raw.author ?? GHOST,
    isDraft: raw.isDraft,
    state: raw.state,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    mergedAt: raw.mergedAt,
    additions: raw.additions,
    deletions: raw.deletions,
    changedFiles: raw.changedFiles,
    comments: raw.comments.totalCount,
    commentReviews: raw.commentReviews.totalCount,
    commenters: humanCommenters((raw.author ?? GHOST).login, [
      ...raw.comments.nodes.map((n) => n.author),
      ...raw.commentReviews.nodes.map((n) => n.author),
    ]),
    reviewDecision: raw.reviewDecision || null,
    verdicts,
    requestedReviewers: raw.reviewRequests.nodes.flatMap((n) => (n.requestedReviewer?.login ? [n.requestedReviewer.login] : [])),
    lastCommitAt: lastCommit?.committedDate ?? null,
    ci: lastCommit?.statusCheckRollup?.state ?? null,
    hasConflicts: raw.mergeable === 'CONFLICTING',
  };
}
