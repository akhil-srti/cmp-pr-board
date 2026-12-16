import { useEffect, useMemo, useRef, useState } from 'react';
import { needsReviewFrom } from '../../shared/status.ts';
import type { BoardPullRequest, Column } from '../../shared/types.ts';
import { PrCard } from './PrCard.tsx';
import { SprintHeader } from './SprintHeader.tsx';
import { timeAgo } from './time.ts';
import { useBoard } from './useBoard.ts';

const COLUMNS: { id: Column; title: string; color: string; optional?: 'drafts' | 'merged' }[] = [
  { id: 'draft', title: 'Draft', color: '#9ca3af', optional: 'drafts' },
  { id: 'inbox', title: 'Inbox', color: '#9ca3af' },
  { id: 'in_review', title: 'In Review', color: '#2563eb' },
  { id: 'changes_requested', title: 'Changes Requested', color: '#dc2626' },
  { id: 'approved', title: 'Approved', color: '#16a34a' },
  { id: 'merged', title: 'Merged', color: '#7c3aed', optional: 'merged' },
];

type Scope = 'all' | 'mine' | 'needs-me';

function usePersisted<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    const raw = localStorage.getItem(key);
    return raw === null ? initial : (JSON.parse(raw) as T);
  });
  useEffect(() => localStorage.setItem(key, JSON.stringify(value)), [key, value]);
  return [value, setValue] as const;
}

export function App() {
  const { board, fetchError, syncing, syncNow } = useBoard();
  const [viewerChoice, setViewer] = usePersisted<string>('cmp-pr-board.viewer', '');
  const [scope, setScope] = usePersisted<Scope>('cmp-pr-board.scope', 'all');
  const [repo, setRepo] = usePersisted<string>('cmp-pr-board.repo', '');
  const [showDrafts, setShowDrafts] = usePersisted('cmp-pr-board.drafts', false);
  const [showMerged, setShowMerged] = usePersisted('cmp-pr-board.merged', false);
  const [sprintOnly, setSprintOnly] = usePersisted('cmp-pr-board.sprintOnly', false);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const [, tick] = useState(0);

  // Re-render every 30s so "synced Xs ago" / "5m ago" stay fresh.
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, []);

  // "/" focuses search, like the reference board.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && document.activeElement?.tagName !== 'INPUT') {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const viewer = viewerChoice || board?.tokenOwner || '';

  const visible = useMemo(() => {
    if (!board) return [];
    const q = query.trim().toLowerCase();
    return board.pullRequests.filter((pr) => {
      if (repo && pr.repo !== repo) return false;
      if (sprintOnly && board.sprint.active && !pr.jira?.inActiveSprint) return false;
      if (scope === 'mine' && pr.author.login !== viewer) return false;
      if (scope === 'needs-me' && !needsReviewFrom(pr, viewer)) return false;
      return q ? matches(pr, q, viewer) : true;
    });
  }, [board, query, repo, scope, viewer, sprintOnly]);

  const columns = COLUMNS.filter(
    (c) => !c.optional || (c.optional === 'drafts' && showDrafts) || (c.optional === 'merged' && showMerged),
  );

  const error = fetchError ?? board?.error ?? null;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand__logo" aria-hidden>
            ▮▮▮
          </span>
          CMP PR Review Board
        </div>

        {board && <SprintHeader sprint={board.sprint} prs={board.pullRequests} />}

        <input
          ref={searchRef}
          className="search"
          placeholder="Search PRs: number, link, title, author, Jira key, or @me   ( / )"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && (setQuery(''), e.currentTarget.blur())}
        />

        <div className="topbar__right">
          {error && (
            <span className="error" title={error}>
              ⚠ Sync error
            </span>
          )}
          <span className="muted">
            {syncing ? 'Syncing…' : board?.syncedAt ? `Synced ${timeAgo(board.syncedAt)}` : 'Not synced yet'}
          </span>
          <button className="btn" onClick={() => void syncNow()} disabled={syncing}>
            Sync now
          </button>
          <select className="viewer" value={viewer}             onChange={(e) => {
              setViewer(e.target.value);
              void syncNow();
            }}
            title="Viewing as"
          >
            {!board?.members.some((m) => m.login === viewer) && viewer && <option value={viewer}>@{viewer}</option>}
            {board?.members.map((m) => (
              <option key={m.login} value={m.login}>
                @{m.login}
              </option>
            ))}
          </select>
        </div>
      </header>

      <nav className="filters">
        {(
          [
            ['all', 'All team PRs'],
            ['mine', 'My PRs'],
            ['needs-me', 'Needs my review'],
          ] as const
        ).map(([id, label]) => (
          <button key={id} className={`chip${scope === id ? ' chip--on' : ''}`} onClick={() => setScope(id)}>
            {label}
          </button>
        ))}
        <span className="filters__sep" />
        <select className="select" value={repo} onChange={(e) => setRepo(e.target.value)}>
          <option value="">All repos</option>
          {board?.repos.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
        {board?.sprint.active && (
          <label className="toggle">
            <input type="checkbox" checked={sprintOnly} onChange={(e) => setSprintOnly(e.target.checked)} /> Current
            sprint only
          </label>
        )}
        <label className="toggle">
          <input type="checkbox" checked={showDrafts} onChange={(e) => setShowDrafts(e.target.checked)} /> Drafts
        </label>
        <label className="toggle">
          <input type="checkbox" checked={showMerged} onChange={(e) => setShowMerged(e.target.checked)} /> Merged (7d)
        </label>
      </nav>

      {(!board || !board.syncedAt) && !fetchError && <div className="empty">Loading PRs from GitHub…</div>}

      <main className="board">
        {columns.map((col) => {
          const prs = sortForColumn(
            visible.filter((pr) => pr.column === col.id),
            viewer,
          );
          return (
            <section key={col.id} className="column">
              <h2 className="column__head">
                <span className="column__dot" style={{ background: col.color }} />
                {col.title}
                <span className="column__count">{prs.length}</span>
              </h2>
              <div className="column__body">
                {prs.map((pr) => (
                  <PrCard
                    key={pr.id}
                    pr={pr}
                    viewer={viewer}
                    needsMe={needsReviewFrom(pr, viewer)}
                    jiraBaseUrl={board!.jiraBaseUrl}
                  />
                ))}
                {prs.length === 0 && <div className="column__empty">Nothing here</div>}
              </div>
            </section>
          );
        })}
      </main>
    </div>
  );
}

function matches(pr: BoardPullRequest, q: string, viewer: string): boolean {
  if (q === '@me') return pr.author.login === viewer || pr.requestedReviewers.includes(viewer);
  if (/^#?\d+$/.test(q)) return String(pr.number) === q.replace('#', '');
  if (q.includes('/pull/')) return q.replace(/\/+$/, '').endsWith(pr.url.toLowerCase().replace(/^https?:\/\//, ''));
  const needle = q.replace(/^@/, '');
  return [pr.title, pr.author.login, pr.jiraKey ?? '', pr.branch, pr.repo].some((s) => s.toLowerCase().includes(needle));
}

/** PRs waiting on the viewer float to the top; then most recently updated. */
function sortForColumn(prs: BoardPullRequest[], viewer: string): BoardPullRequest[] {
  return [...prs].sort((a, b) => {
    const needA = needsReviewFrom(a, viewer) ? 0 : 1;
    const needB = needsReviewFrom(b, viewer) ? 0 : 1;
    if (needA !== needB) return needA - needB;
    const timeA = a.mergedAt ?? a.updatedAt;
    const timeB = b.mergedAt ?? b.updatedAt;
    return timeB.localeCompare(timeA);
  });
}
