# Laravel Forge — Stream Deck Plugin

A [Stream Deck](https://www.elgato.com/stream-deck) plugin that shows the latest
deployment status of a [Laravel Forge](https://forge.laravel.com) site on a key,
and lets you trigger a deploy, refresh, or jump to Forge/your site with a press.

![Deployment Status](com.jeroen-el-hahaoui.laravel-forge.sdPlugin/imgs/plugin/marketplace@2x.png)

## Features

- **Live deployment status** on the key — `Deployed`, `Deploying`, `Queued`, or
  `Failed`, colour-coded, with the latest commit hash and relative time.
- **Auto-refresh** every 30 seconds, and a faster 10-second poll for two minutes
  after you trigger a deploy so you see it progress in real time.
- **Configurable press actions** (short and long press): open the Forge config,
  open the live site, trigger a deploy, or refresh the status.

## Setup

1. Install the plugin and drag the **Deployment Status** action onto a key.
2. Open the action's settings (Property Inspector) and enter a **Forge API token**.
3. Pick your **organization** and **site** from the dropdowns.
4. Optionally set a **Project** and **Label** (shown on the key) and choose the
   short/long press actions.

### Creating a Forge API token

Create a token in Forge under **Account → API**
(<https://forge.laravel.com/user-profile/api>). The token is used to read
deployment status and, if you enable the *Deploy* press action, to start
deployments — so grant it access accordingly.

> The token is stored in Stream Deck's global settings on your machine and is
> shared by every Deployment Status key. Treat it like a password.

## Press actions

| Action            | What it does                                  |
| ----------------- | --------------------------------------------- |
| Open Forge config | Opens the site's page on forge.laravel.com    |
| Open site         | Opens the live site in your browser           |
| Deploy            | Triggers a new deployment for the site        |
| Refresh status    | Re-fetches the latest deployment status       |

Defaults: short press → *Open Forge config*, long press (≥ 0.5 s) → *Refresh status*.

## Development

```bash
npm install
npm run build      # bundle src/ into the .sdPlugin/bin
npm run watch      # rebuild on change and restart the plugin
npm run validate   # run Elgato's manifest/plugin validation
npm run pack       # produce a .streamDeckPlugin for distribution
```

The plugin source lives in `src/` (TypeScript, bundled with Rollup) and the
packaged plugin in `com.jeroen-el-hahaoui.laravel-forge.sdPlugin/`.

## License

[MIT](LICENSE)
