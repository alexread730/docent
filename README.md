# Docent

A local web app that shows your Jira sprint with its pull requests, and walks you through each pull request like a code tour. It is for one person, on one Mac.

```bash
pnpm install
pnpm start   # http://localhost:4400
```

It needs Node 24, `gh` signed in, and Claude Code signed in. The Sprint board also needs a [Jira token](docs/how-it-works.md#sprint).

`pnpm app` opens Docent as a Mac app with its own window. See [the app](docs/how-it-works.md#the-app).

- [How it works](docs/how-it-works.md): data, tokens, and the parts of the code
- [What reviews may do](docs/review-safety.md): the gate that protects other people's code

`pnpm test` runs the tests. `pnpm typecheck` checks the types.
