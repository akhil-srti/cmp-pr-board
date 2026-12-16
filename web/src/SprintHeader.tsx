import type { BoardPullRequest, SprintInfo } from '../../shared/types.ts';

const DAY = 86_400_000;

const fmt = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** Active-sprint summary shown in the header: name, dates, time left, and the team's sprint PRs. */
export function SprintHeader({ sprint, prs }: { sprint: SprintInfo; prs: BoardPullRequest[] }) {
  if (!sprint.configured) {
    return (
      <div className="sprint sprint--muted" title="Set JIRA_EMAIL and JIRA_API_TOKEN on the server to show sprint details">
        Sprint: Jira not connected
      </div>
    );
  }
  if (!sprint.active) {
    return (
      <div className={`sprint sprint--muted${sprint.error ? ' sprint--error' : ''}`} title={sprint.error ?? undefined}>
        {sprint.error ? '⚠ Sprint unavailable' : 'No active sprint'}
      </div>
    );
  }

  const { name, startDate, endDate, goal } = sprint.active;
  const now = Date.now();
  const start = startDate ? Date.parse(startDate) : null;
  const end = endDate ? Date.parse(endDate) : null;
  const pct = start && end && end > start ? Math.min(100, Math.max(0, ((now - start) / (end - start)) * 100)) : null;
  const daysLeft = end ? Math.ceil((end - now) / DAY) : null;

  const open = prs.filter((pr) => pr.jira?.inActiveSprint && pr.column !== 'merged');
  const ready = open.filter((pr) => pr.column === 'approved').length;
  const merged = prs.filter((pr) => pr.jira?.inActiveSprint && pr.column === 'merged').length;

  return (
    <div className="sprint" title={goal ? `Goal: ${goal}` : undefined}>
      <div className="sprint__line">
        <a className="sprint__name" href={sprint.boardUrl} target="_blank" rel="noopener noreferrer">
          {name}
        </a>
        {sprint.error && (
          <span className="sprint__warn" title={sprint.error}>
            ⚠
          </span>
        )}
      </div>
      <div className="sprint__line sprint__meta">
        {startDate && endDate && (
          <span>
            {fmt(startDate)} → {fmt(endDate)}
          </span>
        )}
        {daysLeft !== null && (
          <span className={daysLeft <= 3 ? 'sprint__urgent' : undefined}>
            {daysLeft > 0 ? `${daysLeft}d left` : daysLeft === 0 ? 'ends today' : `ended ${-daysLeft}d ago`}
          </span>
        )}
        {pct !== null && (
          <span className="sprint__bar" aria-label={`${Math.round(pct)}% of sprint elapsed`}>
            <span style={{ width: `${pct}%` }} />
          </span>
        )}
        <span title="Team PRs whose Jira ticket is in this sprint">
          {open.length} open · {ready} ready · {merged} merged
        </span>
      </div>
    </div>
  );
}
