// PR comment -> Teams DM notification logic.
//
// Plain JavaScript with no imports on purpose: `npm run build:notify` inlines this file into a
// single GitHub Actions workflow (actions/github-script), so each repo only needs one YAML file.
// Keep every top-level declaration a function or const - the build strips the `export` keywords.

export const MAX_EXCERPT = 400;

/**
 * Decides who a GitHub event should notify, and builds one message per recipient.
 *
 * Two kinds of recipient:
 *   - the PR author, for any comment or review on their PR;
 *   - anyone @-mentioned in the comment, the review body, or one of the review's inline comments.
 *     Mentions notify even when the PR author wrote the comment, so "@bob ready for another look"
 *     reaches bob.
 *
 * Handled events (one message per recipient each):
 *   - issue_comment.created on a PR    -> a comment in the PR conversation
 *   - pull_request_review.submitted    -> a review (approve / changes / comment), with the
 *                                         number of inline comments it contains. Single inline
 *                                         comments and thread replies also arrive this way, so
 *                                         pull_request_review_comment is deliberately ignored
 *                                         (it would send one DM per inline comment).
 *
 * @param {string} eventName  GITHUB_EVENT_NAME
 * @param {any} payload       the webhook payload (context.payload)
 * @param {Record<string,string>} emails  GitHub login -> work email; only these logins are notified
 * @param {{ body?: string, path?: string, html_url?: string }[]} inlineComments  the review's inline
 *        comments (empty for issue comments). A single inline comment or a thread reply arrives as
 *        a review with an empty body, so its text and link come from the first inline comment.
 * @returns {{ skip: string } | { notifications: { recipient: string, login: string,
 *           reason: 'author' | 'mention', payload: object }[] }}
 */
export function buildNotifications(eventName, payload, emails, inlineComments = [], { notifySelf = false } = {}) {
  let pr, actor, body, url, kind, file;
  let sources = []; // every text of this event that could hold an @-mention, with its own link
  const inlineCount = inlineComments.length;

  if (eventName === 'issue_comment') {
    if (payload.action !== 'created') return { skip: `issue_comment.${payload.action}` };
    if (!payload.issue?.pull_request) return { skip: 'comment is on an issue, not a PR' };
    pr = { number: payload.issue.number, title: payload.issue.title, author: payload.issue.user?.login, url: payload.issue.html_url };
    actor = payload.comment?.user;
    body = payload.comment?.body ?? '';
    url = payload.comment?.html_url ?? pr.url;
    kind = 'commented';
    sources = [{ body, url }];
  } else if (eventName === 'pull_request_review') {
    if (payload.action !== 'submitted') return { skip: `pull_request_review.${payload.action}` };
    const review = payload.review ?? {};
    pr = {
      number: payload.pull_request?.number,
      title: payload.pull_request?.title,
      author: payload.pull_request?.user?.login,
      url: payload.pull_request?.html_url,
    };
    actor = review.user;
    body = review.body ?? '';
    url = review.html_url ?? pr.url;
    const first = inlineComments[0];
    if (!body.trim() && first) {
      body = first.body ?? '';
      url = first.html_url ?? url;
      file = first.path;
    }
    sources = [
      ...(String(review.body ?? '').trim() ? [{ body: review.body, url: review.html_url ?? pr.url }] : []),
      ...inlineComments.map((c) => ({ body: c.body ?? '', url: c.html_url ?? pr.url, file: c.path })),
    ];
    const state = String(review.state ?? '').toLowerCase();
    kind = state === 'approved' ? 'approved' : state === 'changes_requested' ? 'changes_requested' : 'reviewed';
    if (kind === 'reviewed' && !body.trim() && inlineCount === 0) return { skip: 'empty review' };
  } else {
    return { skip: `unhandled event ${eventName}` };
  }

  if (!pr.author) return { skip: 'PR has no author' };
  if (!actor?.login) return { skip: 'comment has no author' };
  if (isBot(actor)) return { skip: `bot comment (${actor.login})` };

  const repo = payload.repository?.name ?? '';
  const notifications = [];
  const self = actor.login.toLowerCase() === pr.author.toLowerCase();
  const authorEmail = emails[pr.author.toLowerCase()];

  // 1. The PR author, unless they wrote the comment themselves.
  if ((!self || notifySelf) && authorEmail) {
    notifications.push({
      recipient: authorEmail,
      login: pr.author,
      reason: 'author',
      payload: teamsPayload({ recipient: authorEmail, repo, pr, actor: actor.login, kind, body, url, inlineComments: inlineCount, file }),
    });
  }

  // 2. Everyone @-mentioned, linked to the exact comment that mentions them. The PR author and the
  //    commenter are left out: the author already has a message above, and nobody DMs themselves.
  const covered = new Set([pr.author.toLowerCase(), actor.login.toLowerCase()]);
  for (const source of sources) {
    for (const login of extractMentions(source.body)) {
      if (covered.has(login)) continue;
      covered.add(login);
      const email = emails[login];
      if (!email) continue;
      notifications.push({
        recipient: email,
        login,
        reason: 'mention',
        payload: teamsPayload({
          recipient: email,
          repo,
          pr,
          actor: actor.login,
          kind: 'mentioned',
          body: source.body,
          url: source.url,
          inlineComments: 0,
          file: source.file,
        }),
      });
    }
  }

  if (notifications.length === 0) {
    if (self && !notifySelf) return { skip: 'author commented on their own PR, nobody mentioned' };
    if (!authorEmail) return { skip: `PR author ${pr.author} is not in the email map, nobody mentioned` };
    return { skip: 'nobody to notify' };
  }
  return { notifications };
}

/**
 * GitHub logins @-mentioned in a comment, lower-cased and de-duplicated.
 * Code and hidden HTML comments are stripped first, email addresses never match (the `@` has to
 * follow a space or punctuation), and `@org/team` mentions are skipped - these are DMs to people.
 */
export function extractMentions(body) {
  const text = String(body ?? '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]*`/g, ' ');
  const found = [];
  for (const m of text.matchAll(MENTION_RE)) found.push(m[2].toLowerCase());
  return [...new Set(found)];
}

// @login: 1-39 of [A-Za-z0-9], single inner hyphens, plus `_` for enterprise-managed logins.
const MENTION_RE = /(^|[^\w@/-])@([a-z\d_](?:[a-z\d_]|-(?=[a-z\d_])){0,38})(?![\w/-])/gi;

export function isBot(user) {
  return user?.type === 'Bot' || /\[bot\]$/.test(user?.login ?? '');
}

/** Parses the login -> email map (repo variable CMP_TEAMS_EMAILS). Logins are lower-cased (GitHub logins are case-insensitive). */
export function parseEmailMap(json) {
  if (!json || !json.trim()) throw new Error('CMP_TEAMS_EMAILS is empty');
  const map = JSON.parse(json);
  if (typeof map !== 'object' || Array.isArray(map) || map === null) throw new Error('CMP_TEAMS_EMAILS must be a JSON object');
  for (const [login, email] of Object.entries(map)) {
    if (typeof email !== 'string' || !email.includes('@')) throw new Error(`Bad email for ${login}`);
  }
  return Object.fromEntries(Object.entries(map).map(([login, email]) => [login.toLowerCase(), email]));
}

const HEADLINES = {
  commented: { icon: '💬', text: 'commented on your PR', color: 'Default' },
  reviewed: { icon: '💬', text: 'reviewed your PR', color: 'Default' },
  approved: { icon: '✅', text: 'approved your PR', color: 'Good' },
  changes_requested: { icon: '🔴', text: 'requested changes on your PR', color: 'Attention' },
  mentioned: { icon: '📣', text: 'mentioned you on a PR', color: 'Accent' },
};

/**
 * Body POSTed to the Power Automate "When a Teams webhook request is received" trigger.
 * Standard Teams-webhook shape (type + attachments[adaptive card]) plus two extra fields the
 * flow reads: `recipient` (who to DM) and `text` (plain fallback for a "Post message" action).
 */
export function teamsPayload({ recipient, repo, pr, actor, kind, body, url, inlineComments, file }) {
  const h = HEADLINES[kind];
  const excerpt = toExcerpt(body);
  const count = inlineComments > 0 ? `${inlineComments} inline comment${inlineComments === 1 ? '' : 's'}` : '';
  const inline = [file && `on ${file}`, inlineComments > 1 || !file ? count : ''].filter(Boolean).join(' · ');
  const headline = `${h.icon} ${actor} ${h.text}`;
  const owner = kind === 'mentioned' && pr.author && pr.author.toLowerCase() !== actor.toLowerCase() ? ` · ${pr.author}'s PR` : '';
  const prLine = `${repo} #${pr.number}: ${pr.title}${owner}`;

  const card = {
    $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
    type: 'AdaptiveCard',
    version: '1.4',
    body: [
      { type: 'TextBlock', text: headline, weight: 'Bolder', size: 'Medium', color: h.color, wrap: true },
      { type: 'TextBlock', text: prLine, wrap: true, spacing: 'Small', isSubtle: true },
      ...(excerpt ? [{ type: 'TextBlock', text: excerpt, wrap: true, spacing: 'Medium' }] : []),
      ...(inline ? [{ type: 'TextBlock', text: inline, wrap: true, isSubtle: true, spacing: 'Small' }] : []),
    ],
    actions: [{ type: 'Action.OpenUrl', title: 'Open in GitHub', url }],
  };

  const text = [`<b>${esc(headline)}</b>`, esc(prLine), excerpt && `<i>${esc(excerpt)}</i>`, inline, `<a href="${esc(url)}">Open in GitHub</a>`]
    .filter(Boolean)
    .join('<br>');

  return {
    type: 'message',
    recipient,
    summary: `${headline}: ${prLine}`,
    text,
    attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', contentUrl: null, content: card }],
  };
}

export function toExcerpt(body) {
  const clean = String(body ?? '')
    .replace(/<!--[\s\S]*?-->/g, '') // hidden HTML comments (templates, bots)
    .replace(/```[\s\S]*?```/g, '[code]')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > MAX_EXCERPT ? `${clean.slice(0, MAX_EXCERPT - 1)}…` : clean;
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** POSTs to the flow. Power Automate answers 202 Accepted when the run is queued. */
export async function sendToTeams(flowUrl, body, fetchImpl = fetch) {
  const res = await fetchImpl(flowUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Teams flow responded ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.status;
}
