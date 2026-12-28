# What reviews may do

Every tool call in a review passes through `server/policy.ts` before it runs. The check is a hook, so it comes before the rules saved in your Claude settings.

| | Your PR | Someone else's PR |
| --- | --- | --- |
| Read code, PRs and tickets | Yes | Yes |
| Edit files | Yes | Only drafts in `.pr-review/` |
| Commit, push to the PR branch | Yes | Never |
| Force-push, amend, merge, mark ready, close | Asks first | Never |
| Assign you to the PR | Asks first | Asks first |
| Push to `main` | Never | Never |
| Post comments on GitHub | Asks first | Asks first |
| Create, edit, move or comment on Jira tickets | Yes | Yes |
| Delete in Jira, or write through another connector such as Slack | Asks first | Asks first |
| Write to HubSpot | Never | Never |
| A GitHub command that Docent cannot read | Claude's auto mode decides | Asks first |
| Other commands | Claude's auto mode decides | Claude's auto mode decides |

Two more layers protect other people's PRs:

- The copy has a push address that does not exist.
- Claude settings and hooks from the PR's branch are not loaded.

Commands follow the same auto mode and saved rules as a normal Claude session, on every PR. The gate runs first, so a saved rule cannot skip a block or a question.

On someone else's PR, auto mode can run that PR's code on your Mac, for example its tests. It can also change files in Docent's copy through the shell. Those changes cannot reach the PR.

If you change the gate, add the case to `test/policy.test.ts` first.
