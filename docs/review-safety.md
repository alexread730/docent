# What reviews may do

Every tool call in a review passes through `server/policy.ts` before it runs. The check is a hook, so it comes before the rules saved in your Claude settings.

| | Your PR | Someone else's PR |
| --- | --- | --- |
| Read code, PRs and tickets | Yes | Yes |
| Edit files | Yes | Only drafts in `.pr-review/` |
| Commit, push to the PR branch | Yes | Never |
| Force-push, amend, merge, mark ready, close | Asks first | Never |
| Approve the PR | Asks first | Asks first |
| Change code through the GitHub API | Asks first | Never |
| Assign you to the PR | Claude's auto mode decides | Yes |
| Push to `main` | Never | Never |
| Comments and other GitHub commands | Claude's auto mode decides | Claude's auto mode decides |
| Create, edit, move or comment on Jira tickets | Yes | Yes |
| Delete in Jira, or write through another connector such as Slack | Asks first | Asks first |
| Write to HubSpot | Never | Never |
| Other commands | Claude's auto mode decides | Claude's auto mode decides |

Two more layers protect other people's PRs:

- The copy has a push address that does not exist.
- Claude settings and hooks from the PR's branch are not loaded.

Commands follow the same auto mode and saved rules as a normal Claude session, on every PR. The gate runs first, so a saved rule cannot skip a block or a question.

On someone else's PR, auto mode can run that PR's code on your Mac, for example its tests. It can also change files in Docent's copy through the shell. Those changes cannot reach the PR.

Docent does not show a comment for approval before it is posted. On someone else's PR, Claude is told to show you the text in the chat and wait for your yes. A click on an answer under Needs a decision counts as your yes to what that answer says.

A click on a suggested edit counts as your yes to commit that change and push it to your PR. The buttons show only on your own open PRs, and the server refuses them on any other PR.

The gate recognizes changes to other people's PRs by reading the command. If a command hides what it does, for example behind a variable, only auto mode checks it.

## Reviews in cmux

These run only on your own PRs, with the rules for your PR in the table above. Questions show in the terminal.

Docent writes the check to `.claude/settings.local.json` in its copy of the PR. It stays in place after cmux restarts, also when Docent is closed. If the check fails to run, the tool call is blocked. If the check takes longer than a minute, Claude may go on without it.

Claude may not edit or delete that file. As with the rest of the gate, a command that hides what it does can get past this.

If you change the gate, add the case to `test/policy.test.ts` first.

## Item workspaces

A workspace that you open from a Jira item is your own working folder: a worktree of your clone, or the Home Repo. It is where you build, so Docent adds no check there. A session in it follows your own Claude settings and auto mode, like a session that you start by hand. This also holds for `verify-diff` and `review-branch` started from an item.

Docent adds the worktree to your clone and changes nothing else in it. Reviews in the panel, suggested edits and Auto-fix still use Docent's own copy of the PR, with the check.
