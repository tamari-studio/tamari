# Tamari

Tamari is a workspace app where a team's own coding agents build the team's internal tools, and
an admin approves a member's change in the app before it goes live.

- **A tool is a space.** A space is a folder with pages (views), dashboard cards (widgets) and
  server functions that read your data. Tamari's shell gives every space the sidebar, tabs,
  dashboards, sign-in and members.
- **Your agent builds it.** Tamari is an MCP server. A member connects Claude Code, or another tool
  that speaks MCP over HTTP, with a token that carries their own role and access, and asks it for a
  space or a change. Tamari keeps a change only when it builds.
- **A member's change is a draft.** It shows in their own sidebar only. A change to a shared space
  goes into their own copy of it, and they send it as a proposal. A draft's new server functions
  don't run yet.
- **An admin approves it in the app.** On the Proposals page an admin reads the change as text, then
  approves or rejects it. Approving is one build and one commit. Admins and owners change spaces
  directly.

Tamari runs on your own machine or server, with its own database (Supabase), in Docker. Building
spaces over MCP, drafts and proposals are part of that Docker install. The details are in
[Connect your AI](docs/spaces.md#connect-your-ai).

## Try it

There are two ways to run Tamari:

- **Alone, on a Mac: Tamari Desktop.** A Mac app that runs Tamari on a folder you pick, with no
  database to set up.
  <!-- DESKTOP-DOWNLOAD: when Tamari Desktop has a download, put its link here, in place of the next sentence. -->
  There is no download yet. Until there is, run the Docker install below on your own machine: its
  default address is `http://localhost:13390`.
- **With a team: Docker Compose.** Tamari and its own database on one machine, yours or a server.
  The rest of this section is that install.

### Run it with Docker

You need Docker with Docker Compose v2, `git` and `openssl`. Give Docker at least 2 GB of memory.

```sh
git clone https://github.com/tamari-studio/tamari.git
cd tamari
./selfhost/install.sh
```

The script asks for two things:

1. **The address** people open Tamari at. The default is `http://localhost:13390`. On a server,
   give the public address (for example `https://tamari.example.com`) and point your reverse
   proxy with TLS at port 13390.
2. **The owner's email address.**

It writes `selfhost/.env` with new random keys, builds and starts everything, and prints a
**sign-in link** for the owner. The link works once, within an hour. Run the script again at any
time for a new link: it keeps the keys and the data.

To let other people sign in with a code by email, fill in the `SMTP_*` values in `selfhost/.env`,
then run `docker compose up -d` in `selfhost/`.

[selfhost/README.md](selfhost/README.md) has the rest: email, where the data is, spaces, upgrades
and what to do when something is wrong.

## Build a space

A new install has one space, **Tamari**, with the page **How Tamari works**. A new Docker Compose install also starts with three starter spaces: Clients, Pipeline and Roadmap. A space is a folder
with views, widgets and server functions in `.tamari/`. You can build one three ways:

- **With your AI tool.** On a Docker install, connect Claude Code or another MCP tool to Tamari
  (**Settings → Personal → Connect your AI**) and ask it to build the space. Tamari builds and keeps
  each change only when it passes the checks.
- **From a starter.** `template/` has a first space for seven kinds of team, and `community/` has
  more.
- **By hand.** Write the files in `workspaces/<folder>/.tamari/` and add the space to `spaces.json`.

[docs/spaces.md](docs/spaces.md) explains how spaces, views, widgets and server functions work.
Read [docs/space-design.md](docs/space-design.md) before you build a view or widget.

## Run it from source

For work on the shell itself you need [Bun](https://bun.sh), Docker and the
[Supabase CLI](https://supabase.com/docs/guides/cli):

```sh
bun install
supabase start
supabase status -o env | sed -n 's/^API_URL=/SUPABASE_URL=/p; s/^PUBLISHABLE_KEY=/SUPABASE_PUBLISHABLE_KEY=/p; s/^SECRET_KEY=/SUPABASE_SECRET_KEY=/p' > .env
bun run supabase:setup
bun run dev
```

Open http://localhost:13380 and select **Email me a sign-in code**. The email arrives in Mailpit at
http://127.0.0.1:54324.

Before you send a change, run `bun run typecheck`, `bun run test` and `bun run build`.

## Existing org repos

Before the Docker install, an organisation ran Tamari from its own repo: a tagged release installed
with the `tamari` command (`tamari init`, `tamari install`, `tamari update`), deployed to Vercel or
a container host. Teams that run Tamari this way keep doing so, and
[docs/org-repos.md](docs/org-repos.md) stays their reference. A new team starts with Docker
instead. `tamari provision --target hosted`, which sets up a hosted Supabase and Vercel project for
an org repo, is untested: it has run only against a fake of the two APIs, never against the real ones.

## Names

Tamari was called miso. The old names (the `miso` command, `.miso/` folders, `@miso/*` packages and
`MISO_*` variables) still work as fallbacks for org repos on older layouts, and the database schema
is still called `miso`.

## Licence

Tamari is open source, not open core: every feature is in this repo, and there is no paid edition.

- **The shell and the parts that run it** (`app/`, `api/`, `cli/`, `selfhost/`, `supabase/`, and
  the spaces Tamari ships, `workspaces/tamari` and `workspaces/vault`) are under the GNU Affero
  General Public License, version 3 only. See [LICENSE](LICENSE). You may use, change and host Tamari yourself for free. If you run a modified
  Tamari as a service for others, you must offer them the source of your changes.
- **What your own code imports or copies** (`packages/`, `app/vendor/dto-core/`, `template/`,
  `community/`) is under the MIT licence. Each of these folders has its own `LICENSE` file.
- **Spaces you build that run in Tamari and use its packages are yours. They are not covered by the
  AGPL, and you need not publish them.** This is an additional permission under section 7 of the
  AGPL, written out in [LICENSE-EXCEPTION.md](LICENSE-EXCEPTION.md).

Releases before this change were published under the MIT licence and stay under it.
