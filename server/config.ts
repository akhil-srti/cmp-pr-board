const list = (value: string | undefined, fallback: string[]) =>
  value ? value.split(',').map((s) => s.trim()).filter(Boolean) : fallback;

export const config = {
  port: Number(process.env.PORT ?? 4000),
  /** Localhost only by default: there is no login yet and the data comes from private repos. */
  host: process.env.HOST ?? '127.0.0.1',
  githubToken: process.env.GITHUB_TOKEN ?? '',
  org: process.env.GITHUB_ORG ?? 'Veeam-Cloud',
  /** Team whose members' PRs are shown. Members are read from GitHub on every sync. */
  team: process.env.GITHUB_TEAM ?? 'dcc-team-consent',
  repos: list(process.env.REPOS, ['dcc-backend', 'dcc-frontend', 'dcc-consent-mobile-sdk-android']),
  jiraBaseUrl: process.env.JIRA_BASE_URL ?? 'https://securitiai.atlassian.net',
  /** Jira API access (Basic auth with an Atlassian API token). Sprint info is skipped when unset. */
  jiraEmail: process.env.JIRA_EMAIL ?? '',
  jiraApiToken: process.env.JIRA_API_TOKEN ?? '',
  /** Board 13 = the PRIV board that owns "PRIV Sprint 1.xxx". */
  jiraBoardId: Number(process.env.JIRA_BOARD_ID ?? 13),
  /** Custom field holding an issue's sprints on this Jira site. */
  jiraSprintField: process.env.JIRA_SPRINT_FIELD ?? 'customfield_10019',
  /** Sync requests (page loads / "Sync now") closer together than this reuse the last result. */
  minSyncGapMs: 15_000,
  mergedWindowDays: Number(process.env.MERGED_WINDOW_DAYS ?? 7),
};
