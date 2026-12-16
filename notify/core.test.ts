import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JS module without types
import { buildNotifications, extractMentions, parseEmailMap, toExcerpt } from './core.mjs';

const emails = { alice: 'alice@example.com' };

type Notification = { recipient: string; login: string; reason: string; payload: any };
/** The notifications a result holds, or [] when it skipped. */
const notes = (r: { skip?: string; notifications?: Notification[] }): Notification[] => r.notifications ?? [];
/** The single notification a result must hold. */
const one = (r: { skip?: string; notifications?: Notification[] }): Notification => {
  expect(r.skip, `unexpected skip: ${r.skip}`).toBeUndefined();
  expect(notes(r)).toHaveLength(1);
  return notes(r)[0];
};
const repository = { name: 'dcc-backend' };
const pr = { number: 7, title: 'PRIV-1 thing', user: { login: 'alice' }, html_url: 'https://github.com/o/r/pull/7' };
const bob = { login: 'bob', type: 'User' };

const comment = (overrides: object = {}) => ({
  action: 'created',
  repository,
  issue: { ...pr, pull_request: {} },
  comment: { user: bob, body: 'Looks good', html_url: 'https://github.com/o/r/pull/7#c1' },
  ...overrides,
});
const review = (state: string, body = '', overrides: object = {}) => ({
  action: 'submitted',
  repository,
  pull_request: pr,
  review: { user: bob, state, body, html_url: 'https://github.com/o/r/pull/7#r1' },
  ...overrides,
});

describe('buildNotifications', () => {
  it('DMs the PR author on a conversation comment', () => {
    const n = one(buildNotifications('issue_comment', comment(), emails));
    expect(n.recipient).toBe('alice@example.com');
    expect(n.reason).toBe('author');
    expect(n.payload.recipient).toBe('alice@example.com');
    expect(n.payload.summary).toBe('💬 bob commented on your PR: dcc-backend #7: PRIV-1 thing');
    expect(n.payload.attachments[0].content.actions[0].url).toBe('https://github.com/o/r/pull/7#c1');
  });

  it('labels review verdicts and counts inline comments', () => {
    const changes = one(buildNotifications('pull_request_review', review('CHANGES_REQUESTED', 'fix it'), emails, [{ body: 'c' }, { body: 'c' }, { body: 'c' }]));
    expect(changes.payload.summary).toContain('requested changes');
    expect(changes.payload.text).toContain('3 inline comments');
    expect(one(buildNotifications('pull_request_review', review('APPROVED'), emails)).payload.summary).toContain('approved');
    expect(one(buildNotifications('pull_request_review', review('COMMENTED'), emails, [{ body: 'c' }])).payload.summary).toContain('reviewed');
  });

  it('uses the inline comment text and link for a single inline comment or reply', () => {
    const inline = [{ body: 'Nil check missing here', path: 'pkg/consent/upload.go', html_url: 'https://github.com/o/r/pull/7#discussion_r9' }];
    const n = one(buildNotifications('pull_request_review', review('COMMENTED'), emails, inline));
    expect(n.payload.text).toContain('Nil check missing here');
    expect(n.payload.text).toContain('on pkg/consent/upload.go');
    expect(n.payload.text).not.toContain('1 inline comment');
    expect(n.payload.attachments[0].content.actions[0].url).toBe('https://github.com/o/r/pull/7#discussion_r9');
  });

  it('matches PR authors case-insensitively', () => {
    const r = buildNotifications('issue_comment', comment({ issue: { ...pr, user: { login: 'Alice' }, pull_request: {} } }), parseEmailMap('{"ALICE":"alice@example.com"}'));
    expect(one(r).recipient).toBe('alice@example.com');
  });

  it('skips noise', () => {
    const skip = (r: { skip?: string }) => r.skip;
    expect(skip(buildNotifications('issue_comment', comment({ issue: { ...pr } }), emails))).toMatch(/not a PR/);
    expect(skip(buildNotifications('issue_comment', comment({ action: 'edited' }), emails))).toBeTruthy();
    expect(skip(buildNotifications('issue_comment', comment({ comment: { user: { login: 'alice' }, body: 'x' } }), emails))).toMatch(/own PR/);
    expect(skip(buildNotifications('issue_comment', comment({ comment: { user: { login: 'ci', type: 'Bot' }, body: 'x' } }), emails))).toMatch(/bot/);
    expect(skip(buildNotifications('issue_comment', comment({ comment: { user: { login: 'sonarqube[bot]' }, body: 'x' } }), emails))).toMatch(/bot/);
    expect(skip(buildNotifications('pull_request_review', review('COMMENTED'), emails, []))).toMatch(/empty/);
    expect(skip(buildNotifications('issue_comment', comment(), { carol: 'c@example.com' }))).toMatch(/not in the email map/);
    expect(skip(buildNotifications('pull_request_review_comment', {}, emails))).toMatch(/unhandled/);
  });

  it('notifies authors about their own comments only when notifySelf is on (testing)', () => {
    const own = comment({ comment: { user: { login: 'alice', type: 'User' }, body: 'x', html_url: 'u' } });
    expect(buildNotifications('issue_comment', own, emails).skip).toMatch(/own PR/);
    expect(one(buildNotifications('issue_comment', own, emails, [], { notifySelf: true })).recipient).toBe('alice@example.com');
  });

  it('escapes HTML in the plain-text fallback', () => {
    const n = one(buildNotifications('issue_comment', comment({ comment: { user: bob, body: '<script>x</script>', html_url: 'u' } }), emails));
    expect(n.payload.text).not.toContain('<script>');
  });
});

describe('@-mentions', () => {
  const team = { alice: 'alice@example.com', carol: 'carol@example.com', dave: 'dave@example.com' };

  it('DMs a mentioned person as well as the PR author', () => {
    const r = buildNotifications('issue_comment', comment({ comment: { user: bob, body: '@carol does this match the SDK?', html_url: 'u' } }), team);
    expect(notes(r).map((n) => [n.login, n.reason])).toEqual([
      ['alice', 'author'],
      ['carol', 'mention'],
    ]);
    const mention = notes(r)[1];
    expect(mention.recipient).toBe('carol@example.com');
    expect(mention.payload.summary).toContain('📣 bob mentioned you on a PR');
    expect(mention.payload.summary).toContain("alice's PR");
    expect(mention.payload.text).toContain('does this match the SDK?');
  });

  it('DMs mentions even when the PR author comments on their own PR', () => {
    const own = comment({ comment: { user: { login: 'alice', type: 'User' }, body: '@carol ready for another look', html_url: 'u' } });
    const r = buildNotifications('issue_comment', own, team);
    expect(notes(r).map((n) => n.login)).toEqual(['carol']);
    expect(notes(r)[0].payload.summary).toContain('alice mentioned you');
    expect(notes(r)[0].payload.summary).not.toContain("alice's PR"); // the mentioner is the author
  });

  it('picks up mentions in a review body and in each inline comment, with that comment\'s link', () => {
    const inline = [
      { body: 'this one is fine', path: 'a.go', html_url: 'https://github.com/o/r/pull/7#discussion_r1' },
      { body: '@dave you wrote this loader - safe to drop?', path: 'b.go', html_url: 'https://github.com/o/r/pull/7#discussion_r2' },
    ];
    const r = buildNotifications('pull_request_review', review('CHANGES_REQUESTED', 'cc @carol'), team, inline);
    expect(notes(r).map((n) => n.login)).toEqual(['alice', 'carol', 'dave']);
    const dave = notes(r)[2];
    expect(dave.payload.attachments[0].content.actions[0].url).toBe('https://github.com/o/r/pull/7#discussion_r2');
    expect(dave.payload.text).toContain('safe to drop?');
    expect(dave.payload.text).toContain('on b.go');
    expect(dave.payload.text).not.toContain('inline comment'); // the review's count is the author's news, not dave's
  });

  it('never double-DMs: the PR author, the commenter and repeats are left out', () => {
    const body = '@alice @bob @carol @carol thoughts?';
    const r = buildNotifications('issue_comment', comment({ comment: { user: bob, body, html_url: 'u' } }), team);
    expect(notes(r).map((n) => n.login)).toEqual(['alice', 'carol']);
    expect(notes(r)[0].reason).toBe('author'); // alice is mentioned, but her message is the author one
  });

  it('ignores mentions of people outside the email map', () => {
    const r = buildNotifications('issue_comment', comment({ comment: { user: bob, body: '@outsider ping', html_url: 'u' } }), team);
    expect(notes(r).map((n) => n.login)).toEqual(['alice']);
  });

  it('skips when the only mention is unknown and the author wrote the comment', () => {
    const own = comment({ comment: { user: { login: 'alice', type: 'User' }, body: '@outsider ping', html_url: 'u' } });
    expect(buildNotifications('issue_comment', own, team).skip).toMatch(/own PR/);
  });
});

describe('helpers', () => {
  it('finds logins, not email addresses, teams or code', () => {
    expect(extractMentions('hi @Carol and @dave-k, cc @carol')).toEqual(['carol', 'dave-k']);
    expect(extractMentions('@name_org uses an enterprise login')).toEqual(['name_org']);
    expect(extractMentions('mail alice@example.com or see docs@v2')).toEqual([]);
    expect(extractMentions('@acme/platform please look')).toEqual([]);
    expect(extractMentions('`@carol` and ```\n@dave\n```')).toEqual([]);
    expect(extractMentions('<!-- @carol -->')).toEqual([]);
    expect(extractMentions('[@carol](https://github.com/carol) at the start')).toEqual(['carol']);
    expect(extractMentions('@carol: and (@dave) and @carol.')).toEqual(['carol', 'dave']);
    expect(extractMentions(undefined)).toEqual([]);
  });

  it('trims excerpts and hides HTML comments and code blocks', () => {
    expect(toExcerpt('a <!-- hidden --> b\n\n```js\nx\n```')).toBe('a b [code]');
    expect(toExcerpt('x'.repeat(1000))).toHaveLength(400);
  });

  it('validates the email map', () => {
    expect(parseEmailMap('{"A":"a@x.com"}')).toEqual({ a: 'a@x.com' });
    expect(() => parseEmailMap('')).toThrow();
    expect(() => parseEmailMap('["a"]')).toThrow();
    expect(() => parseEmailMap('{"a":"nope"}')).toThrow();
  });
});
