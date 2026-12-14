# Contributing

Open a focused issue with a minimal synthetic contract. Never attach proprietary data or live credentials. Work on a branch and explain the behavior change, observable result and rollback in your pull request.

## Local checks

Use Node 24.14+ in the 24.x line. Run from a Git checkout. `npm ci --ignore-scripts` installs the locked runtime graph. The built-in checks need no third-party packages.

```sh
npm run format
npm run lint
npm test
npm run coverage
npm run bench
```

Formatting normalizes line endings, trailing whitespace and final newlines. Lint checks syntax, JSON ambiguity, formatting and unsafe rendering patterns. Review diffs before staging. A new comparison rule should include examples in both directions, a near miss and a concrete counterexample evaluated by the independent interpreter. Database changes must exercise rollback, a second writer and reopening.

## Browser checks

```sh
npm install --no-save --package-lock=false --ignore-scripts playwright@1.62.1
npx playwright install chromium
npm run offline
npm run browser
```

Set OFFLINE to Contract-Room.html before running the browser check to include the standalone build. Set CHROME_PATH to select an existing Chrome executable. Set CAPTURE_DRAFT=1 to capture the shared recovery panel. Set CAPTURE=1 to refresh both screenshots only when intentionally changing the UI. Browser tests use temporary services on random loopback ports. The container smoke script is for an isolated fresh CI database only.

Keep the README, API contract, engineering record and changelog consistent with behavior. Describe any AI assistance in the pull request. New runtime dependencies should address a concrete limitation and include a maintenance plan.
