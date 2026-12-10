# Sign-in with GateKey

By default, people sign in to the panel with **email and password** stored in the site itself. With **GateKey**, sign-in becomes a separate service: people sign in through it (with their own account, 2nd factor and password recovery from GateKey), and **their role in the panel is their profile in the site's app inside GateKey**. In this mode Rubrica stores neither passwords nor roles.

It is an **optional** choice. If you do nothing, the site keeps signing in by password, exactly as before.

## When to use it

- You look after **several sites** or a team and want **one account** to get into all of them.
- The company already uses GateKey for other systems.
- You want to **invite, suspend and remove** people in one central place, with a safeguard so the site never ends up without an administrator.

If the site is only yours, with one or two users, **password** is simpler: there is nothing to set up. You can switch later.

## The two options

**1. Use an existing GateKey.** Ask whoever runs the GateKey (for example, the GateKey hosted by Rubrica's author, or your company's) to create your site's app. You set up nothing beyond what is in this guide. It is the shortest path.

**2. Run your own GateKey.** You get full control, and also the bill. What it costs:

- **Another Convex project** (GateKey has its own backend) and hosting for its panel.
- **A domain** (or subdomain) for the sign-in address, such as `auth.yoursite.com`.
- **Resend** (or another email service) for invitations and password recovery, with a verified domain.
- **Keys and secrets** to look after: GateKey's signing keys and each app's server secret.
- Updating and maintaining it like any other system.

The step by step for setting up GateKey itself is in its own repository; this guide covers what changes on the site.

## Turning GateKey sign-in on

You need two things from whoever runs GateKey: the GateKey **address** (the *issuer*, like `https://auth.mmlo.app/t/mmlo`) and the site's **app id**. The app's **server secret** comes later.

1. **Run `setup`** (or, on an existing site, `config`):

   ```bash
   npx create-rubrica setup             # pick "GateKey" under "Login do painel"
   npx create-rubrica config            # "Login do painel"
   ```

   It asks for the address, the app id and the secret (typed hidden). Without a terminal, the options do the same, and the secret goes through standard input so it stays out of your shell history:

   ```bash
   echo "$SECRET" | npx create-rubrica setup --auth gatekey \
     --gatekey-issuer https://auth.mmlo.app/t/mmlo \
     --gatekey-client-id rubrica-mysite --gatekey-secret-stdin
   ```

   The secret goes **only to Convex**. It is never written to a file or printed. `rubrica.json` keeps just the mode, the address and the app id.

2. **Ask whoever runs GateKey** to register the app. `setup` prints the ready-made list; it is this one:

   | What | Value |
   |---|---|
   | App type | **Public** client (the panel is a browser page) |
   | Sign-in return address | `https://<your-site>/admin/callback` |
   | Sign-out return address | `https://<your-site>/admin` |
   | Terminal MCP sign-in return | `http://127.0.0.1/callback` |
   | Back-channel logout | `<the site's .convex.site address>/gatekey/logout` |
   | Server secret, with the scopes | `grants:read grants:write invites:read invites:write` |

   To test on your computer, also add `http://localhost:4321/admin/callback` and `http://localhost:4321/admin`.

3. **Paste the access schema** into the app (`setup` prints the ready JSON). It is the 6 profiles, all **exclusive** (each person has just one), with `root` set to `atLeastOne: true`, which stops the site from being left without anyone in charge.

4. **Give the `root` profile to whoever installs the site.** That is the first access to the panel: without a root, nobody can get in to invite the others.

5. **Publish the backend** to the development Convex (`npx convex dev --once`; `setup` already does) and, when going live, run `npx create-rubrica publicar`: it carries the GateKey variables to production. The production server secret is only set if it is missing there.

In **existing projects**, the `convex/auth.config.ts` file belongs to the project and must call `rubricaAuthProviders()`. `update` swaps it automatically when it is identical to the old template and, if you customised it, shows what to do. The variables are in [Environment variables](./variaveis.en.md#sign-in-with-gatekey).

## Roles = GateKey profiles

Each panel role is a **profile** in the GateKey app, with the same name. The roles are described in [Content](./conteudo.en.md).

| GateKey profile | Name in the panel |
|---|---|
| `root` | Agency (root) |
| `admin` | Administrator |
| `content-editor` | Content editor |
| `blog-editor` | Blog editor |
| `proposal-editor` | Proposal editor |
| `comercial` | Sales |

Someone who signs in with none of these profiles sees "No access to this panel". Someone with more than one is treated as having no access (which is why profiles are exclusive).

## Managing the team from the panel

With GateKey on, the panel's **Users** screen (`root` only) talks to GateKey:

- **Invite:** email and role (anything but `root`). If the person already has a GateKey account, access is granted right away; otherwise they get an invitation by email. Pending invitations appear in a list where you can revoke them.
- **Change role:** with the selector on the row.
- **Suspend and reactivate:** the person stops being able to sign in to every GateKey app, not just this one.
- **Remove access:** takes their profile away from this app. The user and their history stay in Rubrica.

Rules: nobody changes their **own** role or suspends or removes themselves, and the site **never ends up without a `root`** (GateKey refuses to remove the last one). There is no "reset password" in the panel: password, 2nd factor and recovery belong to the GateKey account (the panel has a "Manage my GateKey account" link). The `npx create-rubrica senha` command only explains this.

Suspending or removing someone cuts their access to the panel and to AI apps within 30 seconds, and back-channel logout ends open sessions.

## MCP sign-in through the browser

In password mode, `npx rubrica mcp login` asks for email and password. With GateKey, the same command **opens the browser** on the GateKey page and the person signs in with their own account (hence the `http://127.0.0.1/callback` return on the app). The password never goes through the terminal or the agent. The agent's role is the person's GateKey profile, as in the panel. More in [AI agents](./agentes.en.md) and [Connect AI apps](./conectar-ia.en.md).

## Migrating existing users

When switching from password to GateKey, **nothing is deleted**: the accounts, content and history of the people who already used the panel stay in Rubrica. On the first GateKey sign-in, the GateKey account is **linked to the old account with the same email** (the email must be verified in GateKey), and the person keeps what they created.

What is left is **creating those people in GateKey, with the right profile**. That is the **user import**:

1. List the site's users (the **Users** screen, still in password mode) with each one's email and role.
2. Import the list into GateKey, in the site's app, each person with the profile they had. The import script lives in the GateKey repository, not in this one.
3. Only then run `npx create-rubrica config --auth gatekey ...`, and tell the team that sign-in changed: nobody needs the old password.

Anyone who is not imported simply cannot get in: the panel shows "No access" until they are given a profile.

## Going back to password

`npx create-rubrica config --auth senha` returns the site to password sign-in. People who only existed in GateKey have no password: create or change one with `npx create-rubrica senha`. The GateKey variables stay in Convex, with no effect.
