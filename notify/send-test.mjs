// Sends real-looking notifications to YOUR Teams via the flow, without touching any repo.
//   node --env-file=.env notify/send-test.mjs you@company.com            # all 5 message kinds
//   node --env-file=.env notify/send-test.mjs you@company.com --dry-run  # print, don't send
import { buildNotifications, sendToTeams } from './core.mjs';

const [to, ...flags] = process.argv.slice(2);
const dryRun = flags.includes('--dry-run');
if (!to?.includes('@')) {
  console.error('usage: node --env-file=.env notify/send-test.mjs <your work email> [--dry-run]');
  process.exit(1);
}
const flowUrl = process.env.TEAMS_FLOW_URL;
if (!flowUrl && !dryRun) {
  console.error('Set TEAMS_FLOW_URL in .env (the URL from your Power Automate trigger).');
  process.exit(1);
}

const emails = { 'test-author': to, 'test-mentioned': to };
const repository = { name: 'dcc-backend' };
const reviewer = { login: 'test-reviewer', type: 'User' };
const pr = { number: 2342, title: 'PRIV-239523: Cookie Consent domain revamp (test notification)', user: { login: 'test-author' }, html_url: 'https://github.com/Veeam-Cloud/dcc-backend/pull/2342' };

const cases = [
  ['issue_comment', { action: 'created', repository, issue: { ...pr, pull_request: {} }, comment: { user: reviewer, body: 'Can we add a test for the migration rollback path?', html_url: pr.html_url } }, []],
  ['pull_request_review', { action: 'submitted', repository, pull_request: pr, review: { user: reviewer, state: 'changes_requested', body: 'A few blocking issues, see inline.', html_url: pr.html_url } }, [{ body: 'a' }, { body: 'b' }, { body: 'c' }]],
  ['pull_request_review', { action: 'submitted', repository, pull_request: pr, review: { user: reviewer, state: 'commented', body: '', html_url: pr.html_url } }, [{ body: 'Nil check missing before reading the CSV header.', path: 'pkg/consent/upload.go', html_url: pr.html_url }]],
  ['pull_request_review', { action: 'submitted', repository, pull_request: pr, review: { user: reviewer, state: 'approved', body: 'LGTM 🚀', html_url: pr.html_url } }, []],
  // An @-mention: the PR author pings someone, who gets their own message even though the author
  // commented on their own PR. `test-mentioned` maps to the same mailbox for this test.
  ['issue_comment', { action: 'created', repository, issue: { ...pr, pull_request: {} }, comment: { user: pr.user, body: '@test-mentioned addressed your points, ready for another look.', html_url: pr.html_url } }, []],
];

let sent = 0;
for (const [event, payload, inline] of cases) {
  const result = buildNotifications(event, payload, emails, inline);
  if ('skip' in result) throw new Error(`unexpected skip: ${result.skip}`);
  for (const n of result.notifications) {
    sent++;
    if (dryRun) {
      console.log(JSON.stringify(n.payload, null, 2));
      continue;
    }
    const status = await sendToTeams(flowUrl, n.payload);
    console.log(`${status}  ${n.payload.summary}`);
  }
}
if (!dryRun) console.log(`\nSent ${sent} test messages to ${to}. Check Teams -> Chat -> Workflows / Flow bot.`);
