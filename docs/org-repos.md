# Running Tamari in an org repo

> **For teams that already run Tamari from an org repo.** A new team doesn't start here: it runs
> Tamari with Docker Compose (`selfhost/README.md`), where members' AI tools build spaces and admins
> approve them in the app. This page stays correct for the org repos that exist. Setting up a new
> hosted org with `tamari provision --target hosted` is untested: see
> [What is tested](#what-is-tested).

An org doesn't fork or clone this repo. It keeps its own repo, usually its
PARA vault, and installs a tagged release of this shell into a gitignored folder inside it. Shell
updates arrive with `tamari update` (the old `miso` command still works as an alias).

```
<org repo>/
  .env                                 the app's keys (SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY)
  .tamari/tamari.yaml                  org config and the shell version pin
  .tamari/spaces/                      the org's spaces: spaces.json and one folder per space
  .tamari/packages/                    runtime: vercel only. Code the org's spaces share, one package per folder (optional)
  .tamari/production                   runtime: vercel. Which app may take the production address (optional)
  .tamari/migrations/                  the org's own database migrations, run after the shell's
  .tamari/shell/                       the installed shell (gitignored), with shell.prev/ for rollback
  .tamari/vercel/                      runtime: vercel only. The folder CI deploys: the pinned shell plus the spaces (gitignored)
  .github/workflows/tamari-deploy.yml  runtime: vercel only. Builds and deploys it
  Dockerfile, .dockerignore            runtime: docker (or any twin that wants a container). Builds the pin into an image
```

`.tamari/shell/workspaces` and `.tamari/shell/spaces.json` are links to `.tamari/spaces/`, and
`.tamari/shell/.env` links to the org's `.env`, so the shell builds and runs the org's spaces with
the org's keys. Keep `.env` out of git; with the env repo, `envlink add .env` stores it.

## Design rules for the org's agents

`tamari init`, `install` and `update` add a section "Designing Tamari spaces" to the org repo's
`AGENTS.md` once (to `CLAUDE.md` when only that exists; with neither, they make `AGENTS.md` and link
`CLAUDE.md` to it). It points agents at `.tamari/shell/docs/space-design.md`, the design rules of the
pinned shell, and lists the rules that always apply. It is added only when the heading is missing,
so edit or move it freely; delete the heading and the next install adds it again.

## Renaming from miso

Tamari was called miso. The shell now uses the new names and still accepts the old ones, so an org
repo keeps working with no change. The shell looks for the new name first and falls back to the old
one:

| Old name | New name |
|---|---|
| `miso` command | `tamari` (`miso` stays as an alias) |
| `.miso/` and `.miso/miso.yaml` | `.tamari/` and `.tamari/tamari.yaml` |
| `MISO_*` variables, such as `MISO_SHELL_TOKEN` | `TAMARI_*` |
| `@miso/*` packages in space code | `@tamari/*` (`@miso/*` still resolves) |
| `x-miso-*` request headers | `x-tamari-*` (the shell accepts both) |

Both layouts work, so you can move when it suits you. To move an org repo:

1. Run `tamari update` and commit the pin first. A pin from before the rename reads only `.miso/`.
2. Rename the folder and the config file, in one commit so history follows them:

   ```
   git mv .miso .tamari
   git mv .tamari/miso.yaml .tamari/tamari.yaml
   ```

3. In `.gitignore`, `.github/workflows/` (the `paths:` filters and any `.miso/` step) and any
   `Dockerfile` of yours, replace `.miso/` with `.tamari/`. If you use the Vercel runtime, rename the
   workflow file to `tamari-deploy.yml` too.
4. Rename the variables in `.env`, in the GitHub secrets (`MISO_SHELL_TOKEN` becomes
   `TAMARI_SHELL_TOKEN`) and in the hosting provider's settings. Keep the old name next to the new one
   until a deploy has passed, then delete it.
5. Change `@miso/*` imports in your own space code to `@tamari/*` when you next touch the file.

The database doesn't change. The Postgres schema stays `miso`, with the `miso_service` role and the
`public.miso_migrations` ledger, because a migration only adds and never renames. Space ids stay
as they are, because tabs and layouts in the database point at them.

## tamari.yaml

```yaml
name: acme               # LaunchAgent com.tamari.<name>
title: Acme
shell: tamari-studio/tamari
version: v0.1.0          # the shell tag; `tamari update` moves it
port: 13400
supabase: muvxvwkjcnpxxiwgojag   # hosted project ref; empty for no database
runtime: local           # local (the default; leave the line out), vercel or docker
hosting:                 # runtime: vercel only (refused for local and docker), optional
  region: fra1           # the Vercel region the API runs in
  frameSrc: [https://docs.example.com]   # origins pages may show in a frame
  rewrites:              # old addresses sent to a space's public functions
    - { source: /api/t/o/:token, destination: /api/public/magic-button/open/:token }
```

`runtime` says where the pin runs. `local` is a LaunchAgent on a Mac. `vercel` is built and deployed
by CI; see "Running on Vercel" below. `docker` is built from the Dockerfile in the repo by a
container host such as Dokploy; see "Running in a container (Dokploy)". With `vercel` or `docker`
nothing runs on the Mac and `tamari update` only moves the pin. A twin has one runtime; a `local` twin
can still have a Dockerfile.

## Commands

| Command | What it does |
|---|---|
| `tamari init --name <n> --port <p> [--title <t>] [--supabase <ref>] [--runtime local\|vercel\|docker]` | Writes `.tamari/tamari.yaml`, `.tamari/.gitignore` and `.tamari/migrations/` in the current repo, and adds "Designing Tamari spaces" to its `AGENTS.md` ("Design rules for the org's agents"). With `--runtime vercel` it also writes the deploy workflow, with `--runtime docker` the Dockerfile and `.dockerignore` (`--port` is then optional) |
| `tamari install [--to <tag>] [--yes]` | Installs the pinned tag (or the newest), migrates, builds, starts the LaunchAgent. If `.tamari/spaces/` is empty, starts it from the shell's own spaces |
| `tamari update [--to <tag>] [--yes]` | Moves to the newest tag (or `--to`). If the app on its port doesn't pass `/api/health` (its keys work and the database has the schema), the previous shell comes back. With `runtime: vercel` or `docker` it only moves the pin, after the migration step: CI or the container host builds and deploys it |
| `tamari migrate [--apply] [--yes]` | Lists pending shell and org migrations; `--apply` runs them |
| `tamari status` | Pin, running version, newest tag, service and migrations |
| `tamari template list`, `tamari template add <type> [--as <folder>] [--vault <folder>]` | Lists the starter spaces (agency, startup, events, gtm, product, writer, email-check) or copies one into `.tamari/spaces/` and adds it to `spaces.json`. Never overwrites a folder; `--vault` also copies the starter notes. With `--community` it lists or copies a space from `community/` instead (`tamari template add email-checker --community`) |
| `tamari docker init` | Writes the `Dockerfile` and `.dockerignore` into an existing twin, whatever its runtime. Never overwrites |
| `tamari vercel prepare [--build]` | `runtime: vercel` only. Makes `.tamari/vercel` (the pinned shell with the org's spaces copied in) ready to deploy. `--build` also installs and builds it, which is what CI runs first and what to run on a Mac to try the path |
| `tamari provision --slug <s> --owner-email <e> [--target local\|hosted] …` | Sets up a new twin's database, accounts and hosting in one go. See "tamari provision" below. `--target hosted` is untested |

Admins and owners also see a newer release in the app: "Update to vX.Y.Z" in the sidebar (server/shell-update.ts
looks for the shell repo's newest tag every six hours: with git on a Mac install, like `tamari update`,
and through GitHub's API elsewhere). On a `runtime: local` install the app runs
`tamari update --yes` itself, which also applies the release's migrations, and the page reloads on
the new shell. On Vercel or in a container it only says to run `tamari update` in the org repo.

An install or update:

1. Clones the tag into `.tamari/shell.next`, links the org's spaces and `.env`, installs packages and
   builds. A failure stops here and the running shell is untouched.
2. Lists pending migrations (the shell's `supabase/migrations`, then the org's `.tamari/migrations`)
   and **asks before applying them to the hosted database**. `--yes` answers in advance.
3. Moves `shell` to `shell.prev` and `shell.next` to `shell`, rebuilds, restarts the LaunchAgent and
   waits for the app to answer 200. If it doesn't, `shell.prev` goes back.
4. Writes the new tag into `tamari.yaml`. Commit that change, so every machine runs the same shell.

Migrations go through the Supabase Management API as `SUPABASE_ACCESS_TOKEN`, or the Supabase CLI's
own login (`supabase login`). The ledger is `public.miso_migrations` (source, filename, checksum).
For now this needs a hosted project; for a local Supabase use `supabase db push`.

## First install in an org repo

The `tamari` command arrives with the first install, so run that one from a clone of the tag:

```sh
# The newest tag: git ls-remote --tags --sort=-v:refname https://github.com/tamari-studio/tamari.git | head -1
git clone --quiet --depth 1 --branch <newest tag> https://github.com/tamari-studio/tamari.git /tmp/tamari-boot
cd <org repo>
bun /tmp/tamari-boot/cli/tamari.ts init --name acme --title Acme --port 13400 --supabase <ref>
bun /tmp/tamari-boot/cli/tamari.ts install
```

The install adds `~/.local/bin/tamari`, which runs the shell installed in the nearest org repo.

A new hosted Supabase project also needs, once: the `miso` and `app` schemas added under
**Settings → API → Exposed schemas**, then `bun run supabase:setup` inside `.tamari/shell`.
`tamari provision` does both, and the rest of a new twin's setup.

## tamari provision

**The hosted target is untested**: it has run only against a fake of the Supabase and Vercel APIs,
never against the real ones ([What is tested](#what-is-tested)). The local target has run for real.

One command for a new org's twin, in place of the manual steps in this file: the Supabase project,
the shell's migrations, the API and auth settings, the service accounts, **the owner's account**, an
allowed sign-in domain, the Vercel project with its variables and domain, and the twin's `tamari.yaml`.

```sh
# The local Supabase from `supabase start`, for real (keys from .env):
tamari provision --slug acme --title Acme --owner-email boss@acme.com --domain acme.com

# Hosted. Without --yes this is a dry run: it prints every API call and sends nothing.
tamari provision --target hosted --slug acme --title Acme --owner-email boss@acme.com --domain acme.com \
  --base-domain tamari.example.com --supabase-org <organization slug> [--region eu-central-1]

# Hosted, for real. It creates a paid Supabase project and a Vercel project.
SUPABASE_ACCESS_TOKEN=… VERCEL_TOKEN=… \
  SMTP_HOST=… SMTP_PORT=587 SMTP_USER=… SMTP_PASS=… SMTP_FROM=login@acme.com \
  tamari provision --target hosted … --yes
```

A real hosted run needs the `SMTP_*` variables (`SMTP_SENDER_NAME` is optional and defaults to the
title). Supabase's own mail only reaches the members of your Supabase organization, so without SMTP
the owner never gets a sign-in code. With SMTP, provision also sets the sign-in mail to carry a
6-digit code and the link (`supabase/templates/`); Supabase's free tier allows that only with custom SMTP. If the owner signs in another way (Google, set up by hand),
pass `--without-smtp`.

Run it from a checkout or an install of the shell (it needs the shell's packages and migrations),
before the twin's address goes to anyone.

Why the owner step matters: on a database with no people, the first person to sign in becomes the
owner (`app.app_user_bootstrap()`). The command makes the account for `--owner-email`, with the email
confirmed and the tier `owner`, before there is an address to share. That person then signs in with
that address (a mail link or Google) and lands in their account. Anyone after them is `pending` until
an admin lets them in, or a member if their email domain is the `--domain`.

### The steps

| # | Step | local | hosted |
|---|---|---|---|
| 1 | `supabase-project` | skipped | Finds the project `tamari-<slug>` in the organization, or creates it with a random database password that is not kept |
| 2 | `supabase-healthy` | skipped | Waits until auth, db and rest answer healthy (up to 5 minutes) |
| 3 | `migrations` | The shell's `supabase/migrations`, through the ledger `public.miso_migrations` | The same, through the Management API |
| 4 | `api-and-auth-config` | skipped (`supabase/config.toml` has it) | Adds `miso` and `app` to the exposed schemas; sets the Site URL to `https://<slug>.<base-domain>`, adds that address with `/**` to the redirect URLs, keeps "Confirm email" on; with `SMTP_*`, sends sign-in mail through that server |
| 5 | `service-accounts` | The spaces and vault accounts (the code of `bun run supabase:setup`) | The same |
| 6 | `owner` | Creates the `--owner-email` account, confirmed, with tier `owner` | The same |
| 7 | `workspace-name` | With `--title`: the workspace name at the top of the sidebar, unless one is set already | The same |
| 8 | `allowed-domain` | With `--domain`: anyone at that email domain signs in as a member | The same |
| 9 | `vercel-project` | skipped | Finds or creates the Vercel project `tamari-<slug>`, with no framework preset and no Git connection |
| 10 | `vercel-env` | skipped | Sets `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SECRET_KEY` (sensitive) for production and preview |
| 11 | `vercel-domain` | skipped | Attaches `<slug>.<base-domain>` |
| 12 | `tamari-yaml` | Prints the twin's `.tamari/tamari.yaml` | The same, with the project ref and `runtime: vercel` |

Nothing is kept on disk between steps. Each step first looks at what is there and does only what is
missing, so after a failure you run the same command again: it continues, and it never makes a second
project, account or domain. A second owner is not refused, but the `owner` step prints a warning that
names every other owner it finds.

Migrations: if the database already has the shell's tables but the ledger doesn't know them (a local
Supabase built by `supabase start`, or a database another tool built), step 3 leaves the schema as it
is. See "A database that already has the shell's objects".

Secrets: the tokens come from the environment (`SUPABASE_ACCESS_TOKEN` or `supabase login`,
`VERCEL_TOKEN`, and `VERCEL_ORG_ID` when it is a team id). The command never prints a token, the
database password, the secret key or the SMTP password, not in a dry run and not in an error. The secret key goes from
Supabase straight to the Vercel project; to put it in the twin's `.env` as well, copy it from the
Supabase dashboard.

`--target local` refuses any `SUPABASE_URL` that is not on localhost. For a second local stack on
other ports, set `SUPABASE_DB_URL` to its Postgres address.

### What tamari provision leaves to you

- **The twin's repo.** Make the repo, run `tamari init` with the values the last step prints, then
  `tamari update` to pin a release, and add the GitHub secrets ("Running on Vercel", steps 1, 2, 5 and
  6). The command makes no GitHub repo and no deployment: the first deployment comes from the twin's CI.
- **DNS.** Point `<slug>.<base-domain>` at Vercel. Until then step 11 reports the domain as not verified.
- **Google sign-in.** Each Supabase project has its own callback address,
  `https://<ref>.supabase.co/auth/v1/callback`. Add it to the Google OAuth client as an authorised
  redirect URI, and put the client id and secret under Authentication → Sign In / Providers → Google.
- **The SMTP account itself.** The command sets the server up in Supabase from `SMTP_*`; the
  account, and the DNS records (SPF, DKIM) that let its mail reach inboxes, come from your mail provider.
- **Connector keys** (Airtable, Tito and so on): on the Connectors page, as the owner.
- **Signing in to Google and Airtable** (optional): set the OAuth clients in the hosting's
  environment, and register `<app address>/api/connectors/oauth/callback` as a redirect URI on each.
  `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET` turn on Gmail, Google Calendar and Google
  Drive; `AIRTABLE_OAUTH_CLIENT_ID` and `AIRTABLE_OAUTH_CLIENT_SECRET` turn on Airtable. Optional:
  `PUBLIC_APP_URL` (the app's https address, when requests reach it under another one) and
  `CONNECTOR_STATE_SECRET` (signs the sign-in state; without it one is derived from
  `SUPABASE_SECRET_KEY`). The older names `GMAIL_WEB_OAUTH_CLIENT_ID`/`_SECRET`, `MAIL_PUBLIC_BASE_URL`
  and `MAIL_TOKEN_SECRET` work too. See docs/spaces.md, "Connect a service by signing in".
- **The org's own migrations** in `.tamari/migrations`: `tamari migrate --apply` in the twin's repo.

### What it costs

A hosted run creates a Supabase project in the organization you name. On the Pro plan each project
is about **$10 a month** for the smallest compute size, on top of the plan's own fee. This is an
estimate from [Supabase's pricing page](https://supabase.com/pricing) (read 2026-11-22), not a quote:
check the page before you provision many. The Vercel project adds no fixed cost by itself; usage is
billed on the team's plan. A dry run and a `--target local` run cost nothing.

### What is tested

The local target ran against a real, empty local Supabase. The hosted steps are tested only against
a fake of the two APIs (`cli/provision.test.ts`), built from their published specs. **No real hosted
run has been made yet**, so treat the first one as a test: read the dry run, then watch each step.

## A database that already has the shell's objects

A database built by another tool already has tables and functions with the shell's names. The
runner doesn't know that. `tamari migrate` would list every shell migration as pending and try to
create them again. A file that replaces a function (`sees_space()`, `space_access_rules()`) would
overwrite that database's version with the shell's, and the two can differ.

For such a database, **leave `supabase:` empty.**

- **Recommended: leave `supabase:` empty.** The CLI then runs no migrations, and the other tool
  stays the only one that changes the schema. Mirror each new shell migration that the org needs
  there by hand, as a new numbered file in that tool's own folder. The shell's code uses the same
  object names, so it runs against that database as it is. A release that adds migrations
  therefore comes with a step for the org: mirror them first, then `tamari update`.
- **Not recommended: record the shell's migrations as applied** (one row per file in
  `public.miso_migrations` with `source = 'shell'`, the file name and the sha256 of the file's raw
  bytes) **and let the CLI run the later ones.** It is riskier: a later shell file that replaces a
  function, `sees_space()` for example, would overwrite that database's version with the shell's,
  which lacks the org's own clauses. It is safe only if every shell migration up to the tag is
  already in the database in a form the shell's code can use, and that has to be compared function
  by function again for every release.

Choose before you point `supabase:` at such a database.

## Running on Vercel

With `runtime: vercel` nothing runs on a Mac. CI builds one exact thing, the shell release pinned in
`.tamari/tamari.yaml` plus the spaces in `.tamari/spaces/`, and deploys it. The hosting itself (`vercel.json`,
`api/server.ts`, the headers and the rewrites) comes from the shell, so the org repo holds only its
config, its spaces and one workflow file.

```
push to main    → production: built, answers a request, and only then gets the live address
pull request    → preview (it uses the real database; teammates need a Vercel login)
run by hand     → production again for a commit on main (a re-run or a rollback)
```

### What CI does

The workflow `tamari init --runtime vercel` writes (`.github/workflows/tamari-deploy.yml`; the org owns
the copy) does this, in order:

1. Checks out the org repo, then clones the pinned tag of the shell into `.tamari/vercel`, because the
   `tamari` command is part of the shell. With `TAMARI_SHELL_TOKEN` set it clones with it; without, anonymously.
2. `tamari vercel prepare --build`: replaces `workspaces/` and `spaces.json` in that clone with real
   copies of `.tamari/spaces/` (links are followed but must stay inside the org repo; `node_modules`
   and `.env` files stay behind), copies `.tamari/packages/` into
   `org-packages/` ("Org packages"), writes `hosting:` into `vercel.json` ("Hosting overrides"), then
   `bun install --frozen-lockfile` and
   `bun run build`. The build writes `dist/` (the client) and `api/_generated/` (the API and every
   space's server functions), and the step fails if either is missing. Then it writes the spaces'
   cron functions into that folder's `vercel.json` (`crons`), because Vercel reads its crons from
   there at deploy time only ([Cron functions](spaces.md#cron-functions)). Without `--build` it
   takes them from the last build in that folder, so a second `prepare` keeps them.
3. `bun run typecheck` in that folder.
4. Deploys the folder without giving it the live address, calls `/api/config` on it, and only when
   that answers promotes it, unless `.tamari/production` names another app ("Who holds production"). A
   pull request gets a preview instead, with its address as a comment.

Vercel builds again from the uploaded source with the shell's own `vercel.json`
(`bun install --frozen-lockfile`, then `bun run build`); each space's own packages are installed by
the shell's `postinstall`. The first build in CI is the gate and the same build is the dry run.

### Org packages

Code that several spaces share goes in `.tamari/packages/`, one package per folder, as
`.tamari/packages/<dir>/package.json` or one level deeper under a scope, `.tamari/packages/@acme/<dir>/`.
Each package.json has a scoped `name` (`@acme/core`, lowercase) and, best, an `exports` map:

```json
{ "name": "@acme/core", "exports": { ".": "./index.ts", "./queries": "./queries.ts" } }
```

Org packages are read by `tamari vercel prepare` only: the `local` runtime and the Dockerfile don't
use them yet. A space's views, widgets and server functions then import `@acme/core` or
`@acme/core/queries`. `tamari vercel prepare` copies the packages into the clone's
`org-packages/@scope/name` as real files (`node_modules` and `.env` files stay behind), and from
there:

- **The build** resolves the name and every subpath through the package's `exports`; without
  `exports`, a subpath is a file in the package and the package itself is `main` or `index.ts`. A
  subpath the package doesn't export fails the build with its name. The code is bundled, so it runs on
  Vercel with nothing installed.
- **The install** (`scripts/install-spaces.ts`) links each package into `node_modules`, so editors,
  tests and the typecheck find it.
- **Their imports**: an org package may import another org package, `@tamari/store`, `@tamari/caller`,
  and whatever the shell itself depends on (React, `@supabase/supabase-js`, `zod`). It has no
  `node_modules` of its own on Vercel.

When an org package has the name of one of the shell's own:

| The shell's package | Who wins | Why |
|---|---|---|
| `@tamari/store`, `@tamari/caller` (the shell's `packages/`) | The shell, everywhere. `prepare` leaves the org's copy out and says so | The shell's server code is built against them, and the shell's copy is the newer one |
| `@tamari/dto-core` (the subset in `app/vendor/dto-core`) and any other name | The org, for spaces and org packages | The org's copy is a superset. The shell's own code imports its copy by path, so an org package never changes how the shell works |

**Links.** `prepare` follows links in `.tamari/spaces/` and `.tamari/packages/`, and `.tamari/spaces` and
`.tamari/packages` may be links themselves, but every link must lead to a file or folder inside the org
repo. A link that leads out of it (`-> ../../.env` above the repo, `-> /home/runner/...`) stops
`prepare` with its name, so nothing from the machine that builds ends up in a deployment. A link to a
`.env` or `.env.*` file inside the repo is skipped like the file itself.

`org-packages/` is in the shell's `.gitignore` (it is only ever made in a clone), but it is uploaded:
the Vercel CLI reads only `.vercelignore` (and `.nowignore`) for what to leave out, never
`.gitignore`, and the shell's `.vercelignore` doesn't name it.

Point the workflow at the packages too: a push that changes only a linked folder outside `.tamari/`
deploys nothing. If `.tamari/packages` or `.tamari/spaces` are links to folders elsewhere in the repo
(say `packages/` and `workspaces/`), add those folders to the `paths:` of both `push` and
`pull_request` in `.github/workflows/tamari-deploy.yml`.

### Hosting overrides

The shell's `vercel.json` sets the headers and the rewrites. Three things an org may change, under
`hosting:` in `.tamari/tamari.yaml` (with `runtime: vercel` only; `tamari` refuses `hosting:` for the other
runtimes). `prepare` writes them into the clone's `vercel.json`, always starting from the shell's own
copy at the pinned tag:

| Key | Example | In vercel.json |
|---|---|---|
| `region` | `fra1` | `"regions": ["fra1"]`: the API functions run there. Pick the region nearest the database. One of Vercel's region ids (`arn1`, `bom1`, `cdg1`, `cle1`, `cpt1`, `dub1`, `dxb1`, `fra1`, `gru1`, `hkg1`, `hnd1`, `iad1`, `icn1`, `kix1`, `lhr1`, `pdx1`, `sfo1`, `sin1`, `syd1`, `yul1`) |
| `frameSrc` | `[https://docs.example.com]` | `frame-src 'self' data: https://docs.example.com` in the app's Content-Security-Policy (never in the sandbox policy of spaces' public functions), so a view can show those pages in an iframe. 1 to 20 `https://` origins, optionally `https://*.example.com` or with a path. `data:` is there because views preview a stored file (a PDF from a private bucket) as a `data:` URL in an iframe; `blob:` is left out, as no view frames one |
| `rewrites` | `[{ source: /api/t/o/:token, destination: /api/public/magic-button/open/:token }]` | Rewrites put in front of the shell's own, so addresses already out in the world (links in sent mail) reach a space's public functions. 1 to 20. `source` is a path: segments of letters, digits and `-._~`, and `:name` parameters, optionally followed by `*`, `+` or `?`; no scheme, host, query, `..` or regex. `destination` is a path under `/api/public/` that uses only the source's parameters. `prepare` writes it where the shell's `/api/:path*` rewrite would send it (`/api/server?__tamari_path=public/...`), so it doesn't rely on one rewrite being applied to another's result. Vercel picks header rules by the address as requested, so `prepare` also gives each source the shell's `/api/public/(.*)` headers (the sandbox policy) and leaves it out of the app's header rule; a shell without that rule refuses `rewrites` |

Anything else under `hosting:`, or a value that isn't one of these, stops `tamari` with an error. A
tamari.yaml without `hosting:` keeps the shell's `vercel.json` as it is.

### Who holds production: .tamari/production

An org that moves to this workflow from another app on the same Vercel project can run both for a
while. The file `.tamari/production` says which one may give a deployment the production address:

| `.tamari/production` | A production run of this workflow |
|---|---|
| absent, empty, or `tamari` | builds, deploys, smoke tests and **promotes** |
| anything else, such as `old-app` | builds, deploys and smoke tests, then **stops before promote**. The run summary says `Staged, not promoted (.tamari/production = old-app): <url>`, the address to check before the switch |

The file is under `.tamari/`, so changing it is a push that runs the workflow: the switch is a pull
request that writes `tamari` into it, and its merge promotes. Reverting that pull request hands
production back to the other app (which has to read the same file to stop promoting on its side).

### Environment variables of the Vercel project

Set them on the Vercel project (Settings, Environment Variables). They are not GitHub secrets.

| Variable | Needed | What |
|---|---|---|
| `SUPABASE_URL` | yes | The project URL, `https://<ref>.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | yes | The publishable key. It reaches the browser by design |
| `SUPABASE_SECRET_KEY` | yes | The secret key. Server only: it mints the two service accounts' sessions |
| `TAMARI_SPACES_EMAIL`, `TAMARI_VAULT_EMAIL` | no | The service accounts' addresses, if not the defaults in `.env.example` |
| `CRON_SECRET` | with cron functions | A long random string. Vercel's cron sends it to `/api/cron/*`; without it cron functions don't run (503) |
| `APP_NAME` | no | The name the app shows (sidebar, sign-in page, browser tab, messages) instead of Tamari. Plain text, at most 40 characters. Set it for Production and Preview: the build reads it for the page title, the server at start |

Keys for what a space reads (Airtable, Tito and so on) are not variables: they go on the Connectors
page. A new hosted Supabase project also needs, once, what "First install in an org repo" says: the
`miso` and `app` schemas exposed, and `bun run supabase:setup` (run it inside `.tamari/vercel` after
`tamari vercel prepare`, with the project's keys in the shell's environment).

### GitHub secrets and variables

Repository settings, Secrets and variables, Actions:

| Name | Kind | What it is, and the least it needs |
|---|---|---|
| `TAMARI_SHELL_TOKEN` | secret, only for a private shell | Leave it unset for the public shell (`tamari-studio/tamari`): the workflow then clones without a token, and fails only if the clone does. For a private shell: read access to the shell repo. The workflow's own `GITHUB_TOKEN` can't read another private repo, and an org may switch deploy keys off. A **fine-grained personal access token**: *Resource owner* the owner of the shell repo, *Repository access* only that repo, *Repository permissions* → **Contents: Read-only** (Metadata: Read-only is added for you). Nothing else. Give it an expiry and put the renewal in a calendar: a run without it says "Could not clone … without a token", and one with an expired token "Could not clone … with TAMARI_SHELL_TOKEN". A classic token would need the whole `repo` scope, which is wider |
| `VERCEL_TOKEN` | secret | A Vercel token for the account or team that owns the project |
| `VERCEL_ORG_ID` | secret | The team or account id (`orgId` in `.vercel/project.json` after a `vercel link`) |
| `VERCEL_PROJECT_ID` | secret | The project id (`projectId` in the same file) |
| `VERCEL_SCOPE` | variable, optional | The team slug, if a command asks for a scope |

`tamari` reads `TAMARI_SHELL_TOKEN` too, so `tamari update` works on a machine with no GitHub login. The
token is sent only to `https://github.com/`, and an error never prints it.

### First deploy

1. In the org repo: `tamari init --runtime vercel --name <n> --title <t> --supabase <ref>`, or add
   `runtime: vercel` to an existing `.tamari/tamari.yaml` and copy the workflow from
   `cli/templates/vercel-deploy.yml` in the shell to `.github/workflows/tamari-deploy.yml`.
2. `tamari update` pins a release (the newest tag, or `--to <tag>`). It asks before it applies any
   migration to the hosted database, and it seeds `.tamari/spaces/` from the shell's starter spaces if
   the org has none yet.
3. Try the build on your Mac: `tamari vercel prepare --build`. It prints
   `built: dist/index.html, api/_generated/server-entry.js` when both exist.
4. In Vercel: create a project for the org repo's deploy folder with no framework preset, and set
   the environment variables above. The deployment comes from CI, so the project needs no Git
   connection.
5. In GitHub: add the secrets and variable above.
6. Commit `.tamari/` and `.github/workflows/tamari-deploy.yml` on a branch and open a pull request. The
   preview is the first deploy. Merge when it looks right: production follows.
7. In Supabase, add the production address to **Authentication → URL Configuration** (Site URL and a
   redirect URL), as in the README.

### Updating

`tamari update` (newest tag) or `tamari update --to <tag>`. It lists the release's migrations and asks
before it applies them to the hosted database; that happens on your Mac, never in CI. Then commit
`.tamari/tamari.yaml`, open a pull request (the preview is built with the new shell), and merge. To roll
back, revert the commit that moved the pin, or run the workflow by hand for an older commit on main.
A database that already has the shell's objects follows the section above this one.

### Not covered yet

- **Pinning a spaces repo.** Spaces come from `.tamari/spaces/` in the org repo only. Pinning a
  commit of a separate spaces repo (`spaces.lock`) would release spaces on every push there. The next
  step for a twin: a `spaces:` line in `tamari.yaml` naming the repo, a `.tamari/spaces.lock` with the
  commit, `tamari spaces pin [ref]` to move it, and a workflow step that checks that commit out with a
  read-only `SPACES_TOKEN` into `.tamari/spaces/` before `prepare`.
- **Cron jobs outside spaces.** A space's cron functions ([Cron functions](spaces.md#cron-functions))
  go into the deployed `vercel.json`; a cron that is not a space's has no place yet.
- **The domain, and the Supabase auth settings.** By hand (step 7), or with `tamari provision`.

## Running in a container (Dokploy)

A twin can run as one container image on any host that builds a Dockerfile: `docker build`,
[Dokploy](https://github.com/dokploy/dokploy), and the like. `tamari init --runtime docker` (a new
twin) or `tamari docker init` (an existing one) writes a `Dockerfile` and a `.dockerignore` at the root
of the org repo. The org owns them.

The image is the shell release pinned in `.tamari/tamari.yaml` plus the spaces in `.tamari/spaces/`, copied
in as real files and built, then served with bun on **port 13380**:

- The Dockerfile does the whole assembly itself (clone the pinned tag, put the spaces in, `bun install
  --frozen-lockfile`, `bun run build`, drop `.git`), so it works with any shell tag that has a
  `vercel.json`, not only the release that introduced it. Nothing but the pin and the spaces comes
  from the org repo.
- The final stage runs as the `bun` user with `PORT=13380` and `HOST=0.0.0.0` (the shell listens on
  127.0.0.1 unless told otherwise).
- **No key is in the image.** The three app settings are environment variables of the container (the
  same ones as for Vercel: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`).
- `HEALTHCHECK` calls `/api/health`, which answers 200 only when those keys work and the database
  has the shell's schema, so "healthy" means configured, connected and serving. A container started
  without them, or against an empty database, reports `unhealthy`. A Dockerfile written by an older
  `tamari docker init` keeps calling `/api/config` until you change that line.
- The private shell repo is read with a **build secret**, `TAMARI_SHELL_TOKEN`: the same read-only token as
  for Vercel (fine-grained, Contents: Read-only on the shell repo). A build secret is not an image
  layer and not a build argument, so it is not in the image or its history.

### Which Dokploy build type

An **Application** with the **Dockerfile** build type. Compared with the others, from Dokploy's docs
(docs.dokploy.com, read 2026-11-10):

- *Nixpacks, Railpack and the buildpacks* detect the app from the repo. The twin repo holds no app
  code: the shell is fetched at build time, from a private repo, so they have nothing to detect and
  no secret to do the fetch with.
- *Docker Compose* is for several services. A twin is one. Compose "Stack" mode does not support
  `build` at all, so the image would have to be built somewhere else first.
- *Dockerfile* has the three fields this needs (Dockerfile Path, Docker Context Path, Docker Build
  Stage), "Build-time Secrets" for the token, and runtime environment variables in the same tab. The
  image's own `HEALTHCHECK` applies unless a Swarm Health Check is set under Advanced (that is
  Docker's default; Dokploy's docs name no default of their own).

### Dokploy steps

1. In the Dokploy dashboard, create a project and an **Application**. Source: GitHub, through a GitHub
   App that is installed on the twin repo (the twin repo is private). Branch: `main`.
2. Build Type: **Dockerfile**. Dockerfile Path: `Dockerfile`. Docker Context Path: `.`. Docker Build
   Stage: empty.
3. Environment tab, runtime variables: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`,
   `SUPABASE_SECRET_KEY` (the secret key only here, never as a Build Time Argument). Build-time
   Secrets: `TAMARI_SHELL_TOKEN`.
4. Domains: the host name, **Container Port `13380`**, HTTPS. Dokploy's Traefik routes to it; a plain
   Application needs no labels.
5. Deploy. Watch the build log for `tamari: cloning tamari-studio/tamari v…`, then the health check.
6. In Supabase, add the domain to **Authentication → URL Configuration** (Site URL and a redirect URL).
7. Turn on **Auto Deploy** (General tab) so a push to `main` rebuilds.

The Dokploy docs don't say how an application reaches a service on the Dokploy machine itself
(`host.docker.internal` and `extra_hosts` aren't mentioned), so point `SUPABASE_URL` at a hosted
Supabase project, not at a database on the same host.

Updating is the usual flow: `tamari update` on your Mac (it asks before it touches a hosted database),
commit `.tamari/tamari.yaml`, push, and Auto Deploy builds the new image. To roll back, revert the commit
that moved the pin. Dokploy's own Swarm rollback follows the health check, and its registry rollback
needs a registry set up in the Deployments tab. A database that already has the shell's objects
follows the section "A database that already has the shell's objects".

### Try it on a Mac with plain Docker

```sh
docker build -t tamari-twin .
docker run --rm -p 13420:13380 \
  -e SUPABASE_URL=http://host.docker.internal:54321 \
  -e SUPABASE_PUBLISHABLE_KEY=<publishable key of the local Supabase> \
  -e SUPABASE_SECRET_KEY=<secret key of the local Supabase> tamari-twin
```

`supabase start` prints the local keys. The container reaches the local Supabase on the Mac as
`host.docker.internal:54321`. The same address goes to the browser in `/api/config`, so a browser
sign-in needs an address the browser can reach as well; the calls the server makes work either way.

- **The shell isn't on GitHub yet** (a tag you haven't pushed), or you build offline: add
  `--build-context shell-source=/path/to/tamari`, a git checkout or a bare clone that has the pinned
  tag. Docker may reuse layers built from a local source when you build again without it, so add
  `--no-cache` when you switch between the two.
- **The private repo without a token** stops at once with `could not clone … pass the build secret
  TAMARI_SHELL_TOKEN`: `TAMARI_SHELL_TOKEN=<token> docker build --secret id=TAMARI_SHELL_TOKEN,env=TAMARI_SHELL_TOKEN .`
- Don't install Dokploy on a laptop to try this: it turns on Docker Swarm and takes ports 80, 443
  and 3000. Plain Docker runs the same image.

### Not covered

Pinning a spaces repo, as for Vercel. Org packages (`.tamari/packages/`) and `hosting:` are applied
by `tamari vercel prepare` only, so the Dockerfile builds neither yet. Cron functions run in the
container itself (the Dockerfile sets `TAMARI_CRON=1`; with more than one container, set it to `0`
on all but one). The token path against GitHub is not tested here
(only the header is, in the CLI tests); the clone from a local shell source and the failure without a
token are.
