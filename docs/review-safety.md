# What reviews may do

Every tool call in a review passes through `server/policy.ts` before it runs. The check is a hook, so it comes before the rules saved in your Claude settings.

| | Your PR | Someone else's PR |
| --- | --- | --- |
| Read code, PRs and tickets | Yes | Yes |
| Edit files | In Docent's copy | Only drafts in `.pr-review/` |
| Commit, push | Asks first | Never |
| Push to `main` | Never | Never |
| Post comments | Asks first | Asks first |
| Other commands | Asks first | Asks first |

Two more layers protect other people's PRs:

- The copy has a push address that does not exist.
- Claude settings and hooks from the PR's branch are not loaded.

The gate allows a shell command only when it can read all of it and every part only reads. If you change the gate, add the case to `test/policy.test.ts` first.
