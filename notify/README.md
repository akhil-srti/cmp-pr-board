# PR comment → Teams DM

Every comment or review on a CMP team member's PR sends **the PR author** a Teams message from Flow bot, and anyone **@-mentioned** in the comment gets one too.

```
GitHub comment/review ──▶ GitHub Action (in each repo) ──POST──▶ Power Automate flow ──▶ Teams chat with the author
                                                                                     └─▶ ... and with each @-mentioned person
```

| Event | Message |
|---|---|
| Comment in the PR conversation | 💬 *bob commented on your PR*, plus an excerpt |
| Review: approve | ✅ *bob approved your PR* |
| Review: request changes | 🔴 *bob requested changes on your PR*, plus "N inline comments" |
| Review: comment only, or a single inline comment / reply | 💬 *bob reviewed your PR* |
| `@carol` anywhere in any of the above | 📣 *bob mentioned you on a PR · alice's PR*, with that comment's text and link |

- Each review sends one message to the author, not one per inline comment. A single inline comment or thread reply is its own review on GitHub (checked on dcc-backend), so it still gets its own message, with the comment text, file and link.
- Skipped: bots (`[bot]` or `type: Bot`), empty reviews, and PRs whose author isn't in the email map. The author gets no message for their own comments — but anyone they @-mention still does.

### @-mentions

- A mention notifies whether it is in the PR conversation, a review body, or an inline comment, and the message links to that exact comment. Mentions in an inline comment of a review are found too, so a mention never depends on where it was written.
- **Mentions notify even when the PR author is the one commenting**, which is the common case: "@carol addressed your points, ready for another look".
- Only logins in `CMP_TEAMS_EMAILS` are DMed; `@org/team` mentions, mentions inside code or `<!-- comments -->`, and anything that is really an email address are ignored.
- Nobody is DMed twice for one comment: the mentioner never gets their own mention, and a mentioned PR author gets only the author message.
- A mention of a CMP person on **another team's PR does not notify** — the workflow's `if:` only starts a job for PRs whose author is in `CMP_TEAMS_EMAILS`, so other teams' PRs cost no Actions minutes. To cover those as well, delete the `contains(vars.CMP_TEAMS_EMAILS, ...)` line from the workflow's `if:`; every PR comment in that repo then starts a job.

## 1. Configure the flow (once, in Power Automate)

The flow you saved has the trigger **When a Teams webhook request is received**.

1. Set the trigger's **Who can trigger the flow** to **Anyone**. The URL itself is the secret, so treat it like a password.
2. Add the action **Microsoft Teams → Post card in a chat or channel** with these settings:
   - **Post as:** Flow bot
   - **Post in:** Chat with Flow bot
   - **Recipient:** an expression, `triggerBody()?['recipient']`
   - **Adaptive Card:** an expression, `string(first(triggerBody()?['attachments'])?['content'])`
3. Save, then copy the trigger's **HTTP URL**.

If the card action gives you trouble, you can use **Post message in a chat or channel** instead, with **Message** set to `triggerBody()?['text']`. The payload carries an HTML fallback for this case. The CMP flow currently uses Post message.

Keep exactly **one** Teams step, or every comment notifies twice.

Common pitfalls:
- **An expression pasted as plain text.** Enter it through **fx**, then check code view: the value must start with `@`, as in `"@triggerBody()?['recipient']"`.
- **`InvalidBotRequestMessageBody`:** the card field is plain text.
- **`GraphUserDetailNotFound ... 'triggerBody()...'`:** the recipient is plain text. If the people picker won't take an expression, add a **Compose** step with that expression and pick its **Outputs** as Recipient.
- **The message shows the literal text `triggerBody()?['text']`:** the Message field is plain text. Use a **Compose** step (Inputs = fx `triggerBody()?['text']`), then pick its **Outputs** in Message.
- **Hard-coded recipient emails:** these send every PR's notifications to the same people. Recipient must always be the expression.

## 2. Test it on yourself (no repo changes)

```bash
# put the flow URL in .env:  TEAMS_FLOW_URL=https://...
npm run notify:test -- you@company.com              # sends 5 sample messages, one of them a mention
npm run notify:test -- you@company.com --dry-run    # just prints the payloads
```

Check Teams → Chat → **Workflows** (Flow bot).

## 3. Roll out to a repo

```bash
npm run build:notify   # -> notify/generated/cmp-pr-comment-teams.yml
```

In each repo (`dcc-backend`, `dcc-frontend`, ...):

1. Add `notify/generated/cmp-pr-comment-teams.yml` as `.github/workflows/cmp-pr-comment-teams.yml` on the default branch, through a normal PR that the repo owners review.
2. Go to **Settings → Secrets and variables → Actions** and add:
   - secret `CMP_TEAMS_FLOW_URL`: the flow URL
   - variable `CMP_TEAMS_EMAILS`: `{"akhil-srti": "first.last@company.com", ...}`

   Use the email address people sign in to Teams with.

The job's `if:` only starts a runner when the PR author is in `CMP_TEAMS_EMAILS`. Other teams' PRs in shared repos use no Actions minutes.

## Notes

- PRs with merge conflicts have no merge commit, so reviews on them won't trigger the workflow. Conversation comments still notify.
- GitHub logins in `CMP_TEAMS_EMAILS` are matched case-insensitively.

- `issue_comment` workflows run from the default branch. `pull_request_review` workflows run from the PR's merge commit, so reviews only notify on PRs whose base branch already contains the workflow file. Other base branches, such as `dev-fra-2-common`, need the file too.
- The logic lives in `core.mjs`, is tested in `core.test.ts`, and is inlined into the workflow by `build.mjs`. Edit those files, then re-run `npm run build:notify`.
- Messages are sent as the flow owner's Flow bot. If the flow owner leaves, notifications stop, so move the flow to a shared or service account later.
