# Quota for OpenCode Desktop

See provider limits, reset times and a spending forecast alongside your conversation. Compare estimated API cost and token usage across models, providers and days.

This is an unofficial native Desktop GUI for [OpenCode Quota](https://github.com/slkiser/opencode-quota). It targets **OpenCode Desktop 2.6.1** on macOS and the [experimental GUI API](https://opencode.ai/docs/build/plugins/gui/) (contract 1.21).

## Install

The GUI needs the **OpenCode Quota v6 server plugin**. If it is already installed, keep it and skip the first command. For a fresh install:

```sh
opencode plugin add '@slkiser/opencode-quota@6.3.0'
opencode plugin add 'github:astandrik/opencode-quota-desktop#v1.1.0'
```

In **Settings → Extensions → Plugins**, enable **Quota · Desktop**. Keep just one `quota-desktop` GUI entry in the global `opencode.json(c)`. If upgrading a local copy, replace its entry with the GitHub reference above.

The GUI uses `server-write` for the local server's `slkiser.opencode-quota` RPC. The server handles provider authentication, quota checks, history and pricing. Provider support, including which plans can be detected, depends on that server version. The GUI ships without provider credentials or custom provider definitions.

## Commands

| Command | What it opens |
| --- | --- |
| `/quota-panel` | Limits, estimated cost and token reports |
| `/quota-tab` | The pinned Quota tab in the side panel |
| `/quota-session` | Cost for the current session |
| `/quota-settings` | Visibility, row order, provider checks, colors, notifications and diagnostics |

- In **Limits**, the tick on a bar marks even consumption over the quota window. Forecasts appear when the provider supplies enough timing data. The composer pill follows the current model's provider.
- In **Cost** or **Tokens**, select a period or enter a date range. Choose **This session** to exclude subagents or **Session + subagents** to include them. Click a model for cost per million tokens, cache hit rate and a daily chart. Models without price data contribute no cost to the estimate.
- In the side tab, click **Width** to remember a width and **▾ Quota** to fold the panel. Use the arrows on the bottom strip to reach more providers.
- In **Settings → Quota**, preview display changes, then use **Save** or **Discard**. Saving sends changed keys to the server's `settings.jsonc`. The panel size and fold state are Desktop preferences. Review the destination and key source before enabling a custom provider. The **Plugin** section shows server diagnostics; check the report for personal details before sharing it.

## Development

`npm test` runs the offline tests with Node.js 22 or later. No dependency installation is needed for normal use or tests. The packaged `gui/models.js` includes the upstream MIT license. It reuses the upstream display calculations, alert rules and settings draft with adapters for the Desktop JavaScript runtime.

To reproduce `gui/models.js` from the pinned [upstream source](https://github.com/slkiser/opencode-quota/tree/9e1b654c68b90b9f5760c7207086ee49fc368f8a), use Node.js 22 and pnpm 11.28.9. From this checkout:

```sh
git clone --branch v6.3.0 --depth 1 https://github.com/slkiser/opencode-quota.git ../opencode-quota
pnpm --dir ../opencode-quota install --frozen-lockfile --ignore-scripts
npm run bundle -- ../opencode-quota
git diff --exit-code -- gui/models.js
```

The build checks the upstream commit and source tree before running its pinned build tool. The test fixture contains only the upstream `SETTINGS_SCHEMA` defaults. The provider implementation stays in the server package.

[MIT license](LICENSE).
