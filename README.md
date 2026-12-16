# CMP PR Review Board

A Jira-style, read-only board of the CMP team's GitHub PRs. Every column is **computed from GitHub**.
Nobody drags cards; status changes happen in GitHub or Jira, and the board follows.

![The CMP PR Review Board: a Jira sprint header above Inbox, In Review, Changes Requested and
Approved columns, each card showing the repo, PR number, title, author, Jira status, CI, comment
count and who the PR is waiting on](docs/board.png)

## Run locally

```bash
npm install
npm run dev:local        # uses your `gh auth token`; open http://localhost:5173
```

Production-style (one process serves the API and the built UI):

```bash
npm run build
GITHUB_TOKEN=... npm start   # http://localhost:4000
```

See `.env.example` for config (org, team, repos, Jira URL).

## What's on the board

- **Scope:** open PRs, plus PRs merged in the last 7 days, *authored by* members of GitHub team
  `Veeam-Cloud/dcc-team-consent` in the configured repos. Team membership is re-read every sync.
- **Columns:** Inbox → In Review → Changes Requested → Approved. Draft and Merged can be toggled on.
  The rules are in [`shared/status.ts`](shared/status.ts) and tested in `shared/status.test.ts`.
  - `reviewDecision` is not relied on, because dcc-frontend has no required-review rule and leaves it empty.
    Per-reviewer verdicts are used instead.
  - A change request followed by a new commit moves the PR back to **In Review** with the label *Re-review needed*.
  - **A comment moves a PR to In Review**, whether it was left in the PR conversation or on a diff
    line — both mean someone is engaging with the PR. It has to be from a person other than the author:
    bots (CodeRabbit, github-actions, claude) comment on nearly every PR, and the author answering their
    own reviewers isn't a review. So a PR leaves **Inbox** only once someone else has actually looked.
    Only the 50 most recent comments and comment-reviews are examined.
- **Viewer-relative:** "Your PR", "Needs your review", and the *My PRs* / *Needs my review* filters depend
  on the user picked in the top-right menu, which is saved in localStorage.
- Search: `#123`, a PR URL, title text, author, Jira key, or `@me`. Press `/` to focus it.

## Sprint details (Jira)

When `JIRA_EMAIL` and `JIRA_API_TOKEN` are set, the server also reads Jira:

- **Header:** the active sprint of Jira board 13 (`PRIV Sprint 1.xxx`), its dates, days left, a progress
  bar for time elapsed, and how many team PRs belong to sprint tickets (open, ready, merged).
- **Cards:** the Jira chip shows the ticket's status. A `↻ N sprints` badge appears when the ticket has
  been carried over.
- **Filter:** *Current sprint only*.

Tickets are fetched with `POST /rest/api/3/issue/bulkfetch` rather than JQL `key in (...)`,
because JQL fails the whole query when any key doesn't exist. If Jira is down, the GitHub board keeps working.

Put them in `.env`, which is gitignored and loaded automatically by `npm run dev` and `npm start`. Don't put them in `.env.example`, which is committed:

```bash
cp .env.example .env   # then fill in JIRA_EMAIL / JIRA_API_TOKEN
```

## Architecture

```
web/     React + TS (Vite)   syncs on page load, "Sync now", and viewer change (no polling)
server/  Node + TS (no framework, native TS type-stripping)
         calls GitHub/Jira only on POST /api/sync (repeat calls within 15s reuse the last result)
shared/  types + status rules used by both
```

## Not done yet

- Login: there's no auth. The viewer is picked from a menu, and all data is read with one server token.
  The plan is GitHub OAuth plus a GitHub App or service-account token.
- Hosting: there's no Dockerfile or deploy target yet.
- PRs from outside the team that only *request* a CMP reviewer are excluded (about 170 of them, mostly noise
  from broad auto-requests).
- website-cookie-scanner: add it via `REPOS` once it's on GitHub.
