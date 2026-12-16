import type { BoardPullRequest, Verdict } from '../../shared/types.ts';
import { daysSince, timeAgo } from './time.ts';

const STALE_DAYS = 3;

interface Props {
  pr: BoardPullRequest;
  viewer: string;
  needsMe: boolean;
  jiraBaseUrl: string;
}

export function PrCard({ pr, viewer, needsMe, jiraBaseUrl }: Props) {
  const isMine = pr.author.login === viewer;
  const stale = pr.column !== 'merged' && daysSince(pr.updatedAt) > STALE_DAYS;
  const open = () => window.open(pr.url, '_blank', 'noopener');

  return (
    <article
      className={`card${needsMe ? ' card--needs-me' : ''}${stale ? ' card--stale' : ''}`}
      onClick={open}
      onKeyDown={(e) => e.key === 'Enter' && open()}
      tabIndex={0}
      title={`${pr.repo} #${pr.number} - open in GitHub`}
    >
      <div className="card__top">
        <span className="card__ref">
          {pr.repo} <b>#{pr.number}</b>
        </span>
        <span className="card__diff">
          <span className="add">+{pr.additions}</span> <span className="del">−{pr.deletions}</span>
        </span>
      </div>

      <div className="card__title">{pr.title}</div>

      <div className="card__meta">
        <Avatar login={pr.author.login} url={pr.author.avatarUrl} />
        <span>{pr.author.login}</span>
        <span className="dot">·</span>
        <span title={`Updated ${pr.updatedAt}`}>{timeAgo(pr.column === 'merged' && pr.mergedAt ? pr.mergedAt : pr.updatedAt)}</span>
      </div>

      <div className="card__badges">
        {pr.jiraKey && (
          <a
            className="badge badge--jira"
            href={`${jiraBaseUrl}/browse/${pr.jiraKey}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            title={pr.jira ? `${pr.jira.summary}\nStatus: ${pr.jira.status}` : 'Open in Jira'}
          >
            {pr.jiraKey}
            {pr.jira && <span className={`jira-status jira-status--${pr.jira.statusCategory}`}>{pr.jira.status}</span>}
          </a>
        )}
        {pr.jira?.inActiveSprint && pr.jira.sprintCount > 1 && (
          <span className="badge badge--stale" title={`Ticket has been in ${pr.jira.sprintCount} sprints`}>
            ↻ {pr.jira.sprintCount} sprints
          </span>
        )}
        {isMine && <span className="badge badge--mine">Your PR</span>}
        {needsMe && <span className="badge badge--needs-me">Needs your review</span>}
        {pr.hasConflicts && <span className="badge badge--danger">Conflicts</span>}
        {pr.ci && <CiBadge state={pr.ci} />}
        {stale && <span className="badge badge--stale">Stale {Math.floor(daysSince(pr.updatedAt))}d</span>}
      </div>

      <Footer pr={pr} />
    </article>
  );
}

function Footer({ pr }: { pr: BoardPullRequest }) {
  const changes = pr.verdicts.filter((v) => v.state === 'CHANGES_REQUESTED');
  const approvals = pr.verdicts.filter((v) => v.state === 'APPROVED');
  const comments = pr.comments + pr.commentReviews;
  const commentText = comments > 0 ? `${comments} comment${comments === 1 ? '' : 's'}` : null;

  let pill: { cls: string; text: string } | null = null;
  let who: Verdict[] = [];
  let note: string | null = null;

  switch (pr.column) {
    case 'changes_requested':
      pill = { cls: 'pill--red', text: 'Request changes' };
      who = changes;
      note = `Posted ${timeAgo(newest(changes))} · waiting on author`;
      break;
    case 'approved':
      pill = { cls: 'pill--green', text: 'Approved' };
      who = approvals;
      note = `Posted ${timeAgo(newest(approvals))} · ready to merge`;
      break;
    case 'in_review':
      if (pr.reReviewNeeded) {
        pill = { cls: 'pill--blue', text: 'Re-review needed' };
        who = changes;
        note = 'New commits since review · waiting on reviewer';
      } else if (pr.needsMoreApprovals) {
        pill = { cls: 'pill--blue', text: `${approvals.length} approval${approvals.length === 1 ? '' : 's'}` };
        who = approvals;
        note = 'More approvals required';
      } else {
        const commenter = pr.commenters.length === 1 ? pr.commenters[0] : `${pr.commenters.length} people`;
        note = pr.commenters.length ? `${commenter} commented · waiting on reviewer` : 'Commented · waiting on reviewer';
      }
      break;
    case 'inbox':
      note = pr.requestedReviewers.length
        ? `${pr.requestedReviewers.length} reviewer${pr.requestedReviewers.length === 1 ? '' : 's'} requested · no review yet`
        : 'No reviewers requested';
      break;
    case 'draft':
      note = 'Draft · not ready for review';
      break;
    case 'merged':
      note = pr.mergedAt ? `Merged ${timeAgo(pr.mergedAt)}` : 'Merged';
      break;
  }

  return (
    <div className="card__footer">
      <div className="card__footer-row">
        {pill && <span className={`pill ${pill.cls}`}>{pill.text}</span>}
        {who.map((v) => (
          <Avatar key={v.reviewer.login} login={v.reviewer.login} url={v.reviewer.avatarUrl} />
        ))}
        {commentText && <span className="muted">{commentText}</span>}
      </div>
      {note && <div className="card__note">{note}</div>}
    </div>
  );
}

function CiBadge({ state }: { state: NonNullable<BoardPullRequest['ci']> }) {
  if (state === 'SUCCESS') return <span className="badge badge--ci-ok">CI ✓</span>;
  if (state === 'FAILURE' || state === 'ERROR') return <span className="badge badge--danger">CI ✗</span>;
  return <span className="badge badge--ci-pending">CI …</span>;
}

function Avatar({ login, url }: { login: string; url: string }) {
  return url ? <img className="avatar" src={`${url}${url.includes('?') ? '&' : '?'}s=40`} alt={login} title={login} /> : null;
}

function newest(verdicts: Verdict[]): string {
  return verdicts.map((v) => v.submittedAt).reduce((a, b) => (a > b ? a : b), '1970-01-01T00:00:00Z');
}
