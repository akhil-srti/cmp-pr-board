import type { JiraTicket, Sprint } from '../shared/types.ts';

/** Minimal Jira Cloud client: active sprint of a board + bulk ticket lookup. */
export class JiraClient {
  private baseUrl: string;
  private auth: string;
  private sprintField: string;

  constructor(baseUrl: string, email: string, apiToken: string, sprintField: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.auth = `Basic ${Buffer.from(`${email}:${apiToken}`).toString('base64')}`;
    this.sprintField = sprintField;
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: { Authorization: this.auth, Accept: 'application/json', 'Content-Type': 'application/json', ...init?.headers },
    });
    if (!res.ok) throw new Error(`Jira ${res.status} on ${path.split('?')[0]}: ${(await res.text()).slice(0, 200)}`);
    return (await res.json()) as T;
  }

  /** The board's active sprint. If several are active, the one that started most recently. */
  async activeSprint(boardId: number): Promise<Sprint | null> {
    const body = await this.request<{ values: RawSprint[] }>(`/rest/agile/1.0/board/${boardId}/sprint?state=active`);
    const sprints = body.values.map(toSprint);
    sprints.sort((a, b) => (b.startDate ?? '').localeCompare(a.startDate ?? ''));
    return sprints[0] ?? null;
  }

  /**
   * Looks up tickets by key. Uses bulkfetch rather than a `key in (...)` JQL search because
   * JQL fails the whole query when any key doesn't exist (typos in PR titles are common).
   */
  async tickets(keys: string[], activeSprintId: number | null): Promise<Map<string, JiraTicket>> {
    const result = new Map<string, JiraTicket>();
    for (let i = 0; i < keys.length; i += 100) {
      const body = await this.request<{ issues: RawIssue[] }>('/rest/api/3/issue/bulkfetch', {
        method: 'POST',
        body: JSON.stringify({ issueIdsOrKeys: keys.slice(i, i + 100), fields: ['summary', 'status', this.sprintField] }),
      });
      for (const issue of body.issues ?? []) {
        const ticket = toTicket(issue, this.sprintField, activeSprintId);
        result.set(ticket.key, ticket);
      }
    }
    return result;
  }
}

interface RawSprint {
  id: number;
  name: string;
  state: string;
  startDate?: string;
  endDate?: string;
  goal?: string;
}

export interface RawIssue {
  key: string;
  fields: Record<string, unknown> & {
    summary?: string;
    status?: { name: string; statusCategory?: { key: string } };
  };
}

export function toSprint(raw: RawSprint): Sprint {
  return {
    id: raw.id,
    name: raw.name,
    state: raw.state as Sprint['state'],
    startDate: raw.startDate ?? null,
    endDate: raw.endDate ?? null,
    goal: raw.goal ?? '',
  };
}

export function toTicket(issue: RawIssue, sprintField: string, activeSprintId: number | null): JiraTicket {
  const sprints = Array.isArray(issue.fields[sprintField]) ? (issue.fields[sprintField] as RawSprint[]) : [];
  return {
    key: issue.key,
    summary: issue.fields.summary ?? '',
    status: issue.fields.status?.name ?? 'Unknown',
    statusCategory: issue.fields.status?.statusCategory?.key ?? 'indeterminate',
    inActiveSprint: activeSprintId !== null && sprints.some((s) => s.id === activeSprintId),
    sprintCount: sprints.length,
  };
}
