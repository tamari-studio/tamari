# Community spaces

Spaces that grew inside real teams, cleaned of everything that belonged to one company. Nothing
here is in Tamari until you add it.

There are two kinds:

- **Ready to use**: working code. Add it, set the keys it needs, and it runs.
- **Blueprints**: an empty draft. The space has one page and a `SPACE.md` that says what to build:
  the views, the data, the connectors it needs and how to check it. Your own coding agent builds
  it over MCP.

## Add one

In the app: **Browse templates** in the sidebar (or Settings → Organisation, "From a template"),
the Community group, then a space, its name and address, and **Add space**. It shows where the app
can build a new space itself: Tamari Desktop and the self-hosted (Compose) install, for admins and
owners. The first community space asks for a yes for the whole workspace, because the code comes
from outside the company; it is kept as `"allowCommunitySpaces": true` in the org's `spaces.json`.
A blueprint adds its placeholder page and `SPACE.md`, for your coding agent to build from.

In a clone of this repo:

```sh
bun cli/tamari.ts template list --community
bun cli/tamari.ts template add email-checker --community
```

In an org repo (`docs/org-repos.md`), with the `tamari` command:

```sh
tamari template add email-checker --community
```

It copies `community/<name>/` next to your other spaces (`workspaces/<name>/` in a clone,
`.tamari/spaces/<name>/` in an org repo) and lists it in `spaces.json`. It never overwrites and it
does not touch a database. `--as <folder>` picks another folder name. After that, follow
[`template/README.md`](../template/README.md) ("Add one", the steps after the command): the space is
yours to change.

## Ready to use

- `email-checker`: upload a contacts file and check every address: syntax, throwaway domains,
  shared inboxes and mail servers. Only DNS is asked; nothing is stored.
- `pr-writer`: turn notes into an article in the voice of a style guide you add. Needs the setting
  `PR_WRITER_ANTHROPIC_KEY` on the **Connectors** page.
- `newsletter`: reads news feeds, rates the articles and drafts posts for you to approve. Needs the
  setting `NEWSLETTER_ANTHROPIC_KEY` and your feeds in `views/_sources.ts`; describe your channel in
  `views/_channel.ts`.
- `viewer`: open a Word, Excel or PowerPoint file (.docx, .xlsx, .pptx) and read it in place, as
  pages, a table per sheet or slides with a slideshow. The file is read in the browser; nothing is
  uploaded or stored. A preview: the layout can differ from Office, and sheets show no fonts or
  borders.
- `gantt`: plan a project on a timeline, with phases, progress and dependencies you drag and
  resize. A sample launch plan.
- `data-grid`: a table that sorts, pages and resizes columns. Sample contacts.
- `event-calendar`: month, week, day and agenda views where you drag, resize and add events. A
  sample week.
- `filter-builder`: filters with and/or groups over a list, and the rows that match. Sample deals.
- `cascader`: pick one option from a nested list, with search and breadcrumbs. Sample places.

The last five are [ReUI](https://reui.io/components) components (MIT, by Keenthemes; the notice is
in each space's `ui/reui/LICENSE`), installed with `shadcn add @reui/<name>` with Tabler icons and
copied into the space's `ui/`. Their sample data is in the view's `_` files: replace it with your
own rows and keep the component as it is.

`pr-writer`, `newsletter`, `viewer`, `gantt`, `data-grid`, `event-calendar` and `filter-builder` have packages
of their own. Tamari installs them when it builds the space; to run their tests, run `bun install` in their `.tamari/` folder first.

## Blueprints: your agent builds them

Add one, open **Settings → Connect your AI**, connect your coding agent, then ask it to build the
space from `SPACE.md` in the space's folder.

- `floorplan`: an event or venue floor plan with stands, who is placed where, and an export.
- `my-day`: one person's day: calendar and tasks side by side.
- `roadmap`: a roadmap over quarters and an idea board, with decisions that block phases.
- `outreach`: contacts, a pipeline and outreach drafts, sent one click at a time.
- `kpi-board`: targets and actual values for event or team KPIs, from connected sources.
- `budget`: budget against actuals, from a bank export you upload.
- `handbook`: company handbook pages in sections, with search.
- `funding`: find the grants and funders that fit the company, and keep a shortlist.

## What is checked

`cli/community.test.ts` fails when anything in `community/` has a `.env` file, a key-like string
(an API key, a token, a private key), or the name of the company the spaces came from. It also
installs every space into a temporary folder, type-checks them, and runs the tests of the working
ones.

## Add a space here

1. Make `community/<name>/` with `template.json` (`title`, `space`, `job`) and a `.tamari/` folder
   like [`template/spaces/<type>/`](../template/README.md). A blueprint also has a `SPACE.md`.
2. Add one line to the right list above. The test checks that every space has one.
3. A named setting goes on the **Connectors** page with no value; never put a value in a file.

## Licence

The spaces in this folder are under the MIT licence ([LICENSE](LICENSE)), not the AGPL that covers the Tamari
shell. Copy and change them freely.
