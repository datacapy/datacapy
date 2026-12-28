# Agent usability task

A fixed task for measuring how well a coding agent can use DataCapy from its published packages
alone. Run it before and after a change that claims to help.

## Setup

```bash
./scripts/consumer-sandbox.sh <new-directory>
```

Give a fresh agent, one that has not seen this repository, the prompt below. It must work only
inside `<new-directory>/project`.

## Prompt

> Using the installed `@datacapy/*` packages, build a small TypeScript API for authors and their
> books. Each book belongs to an author and has a `publishedAt` date.
>
> - Create, read, update and delete endpoints for both.
> - Fetching an author can include their books.
> - List books published between two dates.
> - Reject invalid input. Only signed-in users may write.
> - Use the memory datasource (`type: 'memory'`), and declare indexes as you would for MySQL.
> - Prove it works with a script that makes real HTTP requests, and make `tsc --noEmit` pass.
>
> Learn the library only from what is in `node_modules`. Do not use the web. When done, report:
> every guess you had to make, every time you read compiled `.js` to learn behaviour, every failed
> typecheck or run and its cause, and anything that failed without an error.

## Score

| Measure            | Count                                               |
| ------------------ | --------------------------------------------------- |
| Wrong guesses      | API names, options or signatures that did not exist |
| Compiled JS reads  | Files opened to learn behaviour                     |
| Failed checks      | Typecheck or run failures caused by library misuse  |
| Silent mistakes    | Wrong behaviour with no error                       |
| Reviewer's verdict | Does it meet every point, using the builders/tags?  |
