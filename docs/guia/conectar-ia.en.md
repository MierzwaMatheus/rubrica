# Connect AI apps

With the **AI connector** plugin, the site gets an address that Claude, ChatGPT and other AI apps accept as a "connector". From then on you can ask, in a chat, things like "write a post about project X and leave it as a draft" or "change the home title", on your computer or your phone, without installing anything.

It is the same set of tools as the [local MCP](./agentes.en.md), with the same rules: the app uses **your panel account**, only does what **your role** allows, and every write starts as a **preview**.

## Turn it on

On the panel's **Plugins** screen, turn on **AI connector** (`root` and `admin` only). It starts off on every site. Once on, the **AI connector** screen appears in the menu, under **Administration**, for every panel role.

With the plugin off, the address still answers, but with no tools, and the authorization page explains what is missing.

## Connect

1. In the panel, open **AI connector** and copy the **connector address**. It is `https://<your-deployment>.convex.site/mcp`.
2. In the AI app, add a custom connector with that address. The panel screen has the steps for Claude, ChatGPT, Claude Code, VS Code and Cursor.
3. The app opens a panel page. Sign in with your email and password (if you are not signed in yet) and click **Autorizar** (Authorize).

Your password never reaches the app. It gets an authorization that is only for it and that you can cut off at any time.

### Sites that sign in with GateKey

On a site that signs in with GateKey, step 3 takes you to the GateKey page instead of asking for email and password in the panel. The app's role is **your account's profile in the site's app on GateKey**, checked on every call: if your access is suspended or removed there, the app stops working within 30 seconds.

For the agent on your computer (Claude Code, Codex), the login is in the browser too: `npx rubrica mcp login` opens the GateKey page and keeps the session on this computer. See [AI agents](./agentes.en.md#sites-that-sign-in-with-gatekey).

### Read only

The app can ask for two permissions: **view** (`rubrica:read`) and **edit** (`rubrica:write`). The authorization page shows what it asked for. If it asks only to view, the tools that write do not even show up.

## What the app can do

- **What your role allows, and nothing more.** A connected `blog-editor` account creates and edits posts, but does not touch pages. A `comercial` account sees contacts and proposals. Roles are in [Content](./conteudo.en.md).
- **Preview before writing.** The app shows the before and after of each change and only writes after your "ok".
- **Draft first.** New posts and items start as drafts. Publishing the site is still a separate action.
- **Images by link.** In the connector, an image comes in by an address (`url`) or by the file content, not by a path on your computer.

Everything the app writes shows up in **Atividades** (Activity), under the name of whoever connected it and marked as coming from the connector.

## Disconnect

On the **AI connector** screen, under **Connected apps**, click **Desconectar** (Disconnect). The app loses access right away. To use it again, connect again from the app.

All of a person's apps also lose access right away when that person is **suspended**, **removed** or has their **password reset** by `root`.

## Security

- The authorization page does not open inside another site (iframe), so nobody can hide the **Autorizar** button behind something else.
- The app name is what the app itself reports. Before authorizing, check that you asked for the connection and where it returns to (shown below the name).
- The app never gets the Convex key or your login. The tools call the backend with a 5-minute access in your name, created inside Convex itself.

## For developers

The connector runs inside the site's Convex, with the `@convex-dev/mcp` component (OAuth and connections) and the `@rubrica/mcp` tools in a Node action. The CLI generates the files on `create` and `update`. Details in `docs/v2/mcp.md`, section "Conector online". The authorization page can point to another address with the `MCP_CONSENT_URL` variable (see [Variables](./variaveis.en.md)).
