# How it works

Node runs the TypeScript server as it is. The page is plain JavaScript modules with no build step.

| Part | What it does |
| --- | --- |
| `server/github.ts` | Loads PR lists every minute while the page is open. Caches each diff by commit. |
| `server/diff.ts` | Reads diffs, sorts files into reading order, and trims what Claude sees. |
| `server/guide.ts` | Makes tours and explains code. |
| `server/review.ts`, `server/copy.ts` | Run the review skills in Docent's own copy of the repository. |
| `server/policy.ts` | Decides what a review may do. See [review safety](review-safety.md). |
| `server/retro.ts` | Finds the Claude sessions behind a merged PR and opens `/retro` in the Claude app. |
| `web/` | The page. `code.js` draws the diff and notes, `flow.js` the data flow. |

Everything Docent saves is in `~/.docent`. You can delete that folder at any time. You lose saved tours, notes and reviews.

## Tokens

Docent uses your Claude plan. It removes API keys from Claude's environment, so it cannot switch to paid API use.

- A tour runs once for each commit, only when you open the PR. Bot and merged PRs never get one by themselves.
- An explanation is saved by the code it explains, so it stays free after a push that did not change that code.
- The small total at the bottom left shows today's use. Click it to set a daily limit.

## Retro

The Retro button shows on merged PRs. It opens a new session in the Claude app with the message filled in. Press Enter to start it. The session then moves itself to the "Retros" section, because a link cannot choose a section.
