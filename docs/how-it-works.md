# How it works

Node runs the TypeScript server as it is. The page is plain JavaScript modules with no build step.

| Part | What it does |
| --- | --- |
| `server/jira.ts` | Loads your sprint from Jira every minute while the page is open. It only reads. |
| `server/workspace.ts` | Opens a Jira item in cmux: its folder, its workspace, its group and its color. |
| `server/github.ts` | Loads PR lists every minute while the page is open. Caches each diff by commit. |
| `server/diff.ts` | Reads diffs, sorts files into reading order, and trims what Claude sees. |
| `server/guide.ts` | Makes tours and explains code. |
| `server/review.ts`, `server/copy.ts` | Run the review skills in Docent's own copy of the repository. |
| `server/policy.ts` | Decides what a review may do. See [review safety](review-safety.md). |
| `server/terminal.ts`, `server/cmux.ts` | Open reviews of your own PRs in cmux. |
| `server/gate.ts` | The safety check for reviews in cmux. Claude runs it as a hook. |
| `server/autofix.ts` | Watches PRs with Auto-fix on, and starts a fix when one is due. |
| `server/reviewed.ts` | Lists the coworkers' PRs you reviewed. |
| `server/retro.ts` | Finds the Claude sessions behind a merged PR and opens `/retro` in the Claude app. |
| `web/` | The page. `sprint.js` draws the Sprint board and the item pages, `code.js` the diff and notes, `flow.js` the data flow. |
| `app/` | The Mac app: a window around the same server and page, and the peek panel. |

Everything Docent saves is in `~/.docent`. You can delete that folder at any time. You lose saved tours, notes and reviews.

## Sprint

The Sprint board is the first page. It copies your Jira board: To Do, In Progress, Ready for Acceptance, Done. It shows the items assigned to you in the open sprint, and every Dev Task under your Stories, also the ones of other people. Jira moves the cards. Docent never changes Jira.

- A letter in a color marks the type: green **S** for a Story, blue **T** for a Dev Task, red **B** for a Bug, purple **F** for a Feature.
- A Dev Task sits in its own column, under the key of its Story.
- A card shows the Dev Tasks that are done, the number of PRs, where those PRs stand with their reviewers, the review dot, and a cmux sign when its workspace is open.
- A Closed item is greyed and does not count as a task.
- The PR board of before is the **PRs** page.

### Jira token

Docent reads Jira with an Atlassian API token from the macOS Keychain. Add it once:

1. Make a token at <https://id.atlassian.com/manage-profile/security/api-tokens>, and copy it.
2. With the token on the clipboard, run `security add-generic-password -U -s docent-jira -a <your Atlassian email> -w "$(pbpaste)"`.

The command reads the token from the clipboard. Do not use the password prompt of `security`: it keeps only the first 128 characters, and a token is longer.

Docent finds it within a minute. To remove it, run `security delete-generic-password -s docent-jira`. Without a token the Sprint board shows these steps, and everything else works. `DOCENT_JIRA` names another Jira site.

### Item pages

Click a card to open the item. The page shows its acceptance criteria and description from Jira, its Dev Tasks, and its pull requests with their state, review status, review dot and Auto-fix checkbox. A Story also lists the PRs of its Dev Tasks. A Feature lists its Stories and Bugs in the sprint.

- A PR belongs to the item whose Jira key is in the PR title.
- Click a PR to open its tour. On the PR, the Jira key leads back to the item.
- Docent asks GitHub for PRs that its lists do not hold, such as a coworker's, when you open the item.

### Items in cmux

Each item page has a cmux box. **Open workspace** makes one workspace for the item, or switches to it. **Start Claude** opens a new tab with a new Claude session that reads the ticket and waits for you. An item with an open PR of yours in its repository also offers `verify-diff` and `review-branch`, each in a new tab. The box shows the item's folder as a link. The link opens a new tab with a plain terminal in that folder. For a Dev Task, the tab goes into the open workspace of its Story, or else into its own workspace. With neither, the link makes the item's workspace. It also makes the worktree when there is none.

- Docent finds a workspace by the Jira key at the start of its name, so you can rename the rest.
- The workspace has the color of its type: green, blue, red or purple.
- A Dev Task goes into the sidebar group of its Story. The first workspace of that group is the Story itself. A Bug, or a Story with no Dev Task open, stands alone.
- An item whose title starts with a repository that you have a clone of, such as `reports-frontend: …`, works in a git worktree beside that clone: `<repository>-<KEY>`. Docent makes it the first time.
  - With a PR, the worktree has the PR's branch. If another folder already has that branch, Docent uses that folder, because git allows a branch in one folder only.
  - With no PR, the worktree starts at the newest `main` with no branch. Name the branch in your session.
- Any other item, such as a Story, works in the Home Repo: the folder that holds your clones (`DOCENT_REPOS_ROOT`).
- Docent never removes a worktree. Remove one with `git worktree remove <folder>` in the clone.
- On a PR in its item's repository, the cmux button opens this menu. Other PRs keep their own workspace in the `PRs` group.
- These sessions run without Docent's safety check. See [review safety](review-safety.md#item-workspaces).
- Start Docent from a cmux tab, as for reviews in cmux.

## The app

`pnpm app` builds `dist/Docent.app` the first time, then opens it. Docent then has its own window, Dock icon and place in the app switcher. The browser still works: `pnpm start` and `http://localhost:4400` are unchanged.

- The app is Electron with Docent's name and icon. It holds no Docent code and loads `app/main.js` from this folder, so `git pull` updates it. A new Electron version or a moved folder makes `pnpm app` build it again.
- You can drag `dist/Docent.app` to the Dock and open it from there.
- When a Docent server already runs, the app uses it and leaves it running at quit. When none runs, the app starts one and stops it at quit.
- The red button hides the window. Auto-fix goes on until you quit with ⌘Q.
- For reviews in cmux, the server must come from a cmux tab. Run `pnpm app` in a cmux tab, or keep `pnpm start` in one and open the app from the Dock.

### Peek

A link to another site, such as the PR on GitHub or the Jira ticket, opens in a panel over the window. Docent stays in view at both sides.

- **One sign-in.** Every peek uses the same saved session. Sign in to GitHub or Jira once in a peek, and later peeks are signed in, also after a restart. The session is in `~/Library/Application Support/Docent`. Delete that folder to sign out everywhere.
- Sign in with the site's own name and password. Google refuses to sign in inside an app like this one, so "Continue with Google" does not work in a peek.
- The session is separate from your browser, so the first peek of a site asks you to sign in. There are no browser extensions in a peek, so no password manager fills the form.
- The bar has back, forward, reload, "open in your browser", and close. The shortcuts are ⌘[, ⌘], ⌘R, ⇧⌘O and ⌘W. A click beside the panel also closes it.
- ⌘-click a link to open it in your browser with no peek.
- A site may open a small window to sign in. It uses the same session.

## Tokens

Docent uses your Claude plan. It removes API keys from Claude's environment, so it cannot switch to paid API use.

- A tour runs only when you pick "Make a tour", and once for each commit. Opening a PR uses no tokens.
- An explanation is saved by the code it explains, so it stays free after a push that did not change that code.
- The small total at the bottom left shows today's use. Click it to set a daily limit.
- A review loads only the claude.ai connectors it uses: Atlassian for the ticket, and CircleCI for Auto-fix. Each of the others would add its tool list to every review and helper. Docent learns the connector names from each review, so a new connector is left out from the review after its first.
- A review that goes on after a reply counts only its new tokens.

## Reviews in cmux

The cmux button shows on your own open and draft PRs. It runs `verify-diff` or `review-branch` in a [cmux](https://cmux.com) terminal instead of the panel.

- Start Docent from a cmux tab: run `pnpm start` there. cmux takes commands only from programs that it started. Quitting cmux also stops Docent and Auto-fix.
- Each PR gets one workspace, named after the repository and the PR number.
- A new workspace goes to the end of the sidebar group named `PRs`. Docent finds that group in any cmux window, and makes it in its own window when there is none.
- Docent finds that workspace in any cmux window, so you can move it to another window.
- The branch name beside the ticket opens a plain terminal tab in that workspace, in Docent's copy of the PR with the branch checked out. Use it to run that version of the app.
- Each review opens a new tab in that workspace, with a new Claude session. Earlier tabs keep their reports.
- The first time, Claude asks if you trust the folder. The review starts after you answer.
- Findings stay in the terminal. Tokens used there are not in Docent's total, and Claude uses the sign-in of your own shell.
- The terminal and the panel share one folder. While the workspace is open, the panel, suggested edits and Auto-fix do not work on that PR. Close the workspace to use them again.

## Auto-fix

The checkbox shows on your own open and draft PRs, and on their cards. While it is on, Docent looks at the PR every minute, even with the page closed. Looking uses no tokens. Docent must be running.

It starts a fix for a failed check, a merge conflict, or an open review comment from the organization or a bot. Claude fixes the code, commits, and pushes to the PR branch. It does not post comments, resolve threads, or merge.

- Each failed check is tried once for each commit, and each comment once.
- After three fixes in a row it pauses. Turn the checkbox off and on to start again.
- It does not start past your daily limit.
- It does not start when Docent's copy has changes that are not on GitHub.
- It turns itself off when the PR is merged or closed.

"Needs you" means that something is left for you, such as a comment to answer. Point at it to see why. Open Review to read the report.

## PRs

A PR stays in Draft or In progress until it is merged, also after you review it. Done this week shows the PRs that merged in the last seven days: your own, and the ones you reviewed.

## Review status

Cards, sidebar rows and PR pages show where a PR stands: approved, changes requested, or awaiting approval. Docent follows GitHub's decision. Where the base branch needs no review, it uses the reviews themselves. The statuses load just after the lists, and update every minute while Docent is open in a browser.

## Review dot

Cards and sidebar rows show a dot for Docent's own reviews and fixes. Point at it to see which one it is.

- **Blinking blue**: it is in progress.
- **Yellow**: it needs you. It finished or failed and you have not opened the report, or it waits for your approval.

The dot goes away when you open the report. A review that you stop leaves no dot.

## Findings

A report ends with a list of its findings. Each one has a label: Fix for a problem to solve, Check for something to confirm, and Finding for a remark. Click one to see it beside its line in the tour.

On your own open PRs, a finding in the tour also shows suggested edits as buttons. A click asks Claude to make that change, commit it, and push it to the PR branch. This uses tokens. When Claude reports that the change is pushed, the finding leaves the list. If the change does not work out, the finding stays, and the report says why.

- One edit runs at a time.
- Other people's PRs show no edits, because Docent never changes their code.
- Reports from before this feature have no edits. Run the review again to get them.

## Decisions

When a report leaves you something to decide, each question shows under it with its answers as buttons. The one Claude recommends is marked. With one question, a click sends the answer. With more, pick your answers and send them together. You can leave some open. You can also write your own answer in the reply box.

Reports from before this feature have no buttons.

## Reviewed

The Reviewed button is on the PRs page and on other people's PRs. It lists the PRs you reviewed, newest first, with your verdict. Pick one to open it. "Docent report" means that Docent still has its own review, which opens beside the code. "Not posted" means that the review ran only in Docent. Renovate and other bot PRs are left out.

## Retro

The Retro button shows on merged PRs. It opens a new session in the Claude app with the message filled in. Press Enter to start it. The session then moves itself to the "Retros" section, because a link cannot choose a section.
