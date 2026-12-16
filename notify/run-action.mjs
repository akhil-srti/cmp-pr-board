// Entry point when running inside actions/github-script. `github`, `context` and `core` are
// provided by github-script; everything else comes from core.mjs (inlined by the build).
// This file is NOT an ES module at runtime - the build pastes it after core.mjs.

const flowUrl = process.env.TEAMS_FLOW_URL;
if (!flowUrl) {
  core.setFailed('Secret CMP_TEAMS_FLOW_URL is not set');
  return;
}
const emails = parseEmailMap(process.env.TEAM_EMAILS);

let inlineComments = [];
if (context.eventName === 'pull_request_review' && context.payload.review?.id) {
  const comments = await github.paginate(github.rest.pulls.listCommentsForReview, {
    owner: context.repo.owner,
    repo: context.repo.repo,
    pull_number: context.payload.pull_request.number,
    review_id: context.payload.review.id,
    per_page: 100,
  });
  inlineComments = comments;
}

const notifySelf = process.env.NOTIFY_SELF === 'true';
const result = buildNotifications(context.eventName, context.payload, emails, inlineComments, { notifySelf });
if ('skip' in result) {
  core.info(`No notification: ${result.skip}`);
  return;
}
for (const n of result.notifications) {
  await sendToTeams(flowUrl, n.payload);
  core.info(`Notified ${n.login} in Teams (${n.reason})`);
}
