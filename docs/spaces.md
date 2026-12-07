# Build a space

How spaces, views, widgets and server functions work, and the spaces Tamari ships. Read
[space-design.md](space-design.md) before you build a view or widget.

## Add a space

1. Make the folder `workspaces/<folder>/.tamari/views/`.
2. Add a file `<name>.tsx` in that folder. The file must have a default export: a React component.
3. Add `{ "folder": "<folder>", "id": "<folder>", "slug": "<url-name>" }` to `spaces.json`.
4. Optional: add `workspaces/<folder>/.tamari/.workspace.json` with `{ "name": "Display name" }`.
   The sidebar icon is a Tabler line icon: add `<folder>: Icon<Name>` to `SPACE_ICONS` in
   `app/client/lib/icons.tsx`. Without an entry, the space gets a folder icon.
5. Reload the page. The app rebuilds in about one second, and the space shows in the sidebar.

Do not change the `id` of a space after you add it. Tabs and dashboards use the `id`.

```
workspaces/<folder>/.tamari/
  .workspace.json        the name of the space (and a theme, which the app no longer uses)
  tour.json              optional: the space's guided tour (see "A space's tour" below)
  views/<name>.tsx       a view: a full page in a tab
  widgets/<name>.tsx     a widget: a card on the Widgets tab
  lib/<name>.server.ts   server functions: they read and write data
  package.json           optional: packages that only this space uses
```

### A space's tour

A space can have a short guided tour. It opens by itself the first time someone opens the space
(after the general tour), and again from the **?** button in the space's header. Put it in
`workspaces/<folder>/.tamari/tour.json`:

```json
{
  "steps": [
    { "title": "Welcome to the newsroom", "text": "Drafts become posts here. You approve every post." },
    { "view": "posts", "title": "Posts", "text": "Approve, reject or rewrite the drafts." },
    { "view": "widgets", "title": "Widgets", "text": "This week's numbers at a glance." }
  ]
}
```

- `view` is a view of this space (its file name in `views/`, without `.tsx`) or `widgets`. The card
  points at that tab and opens it if it is closed. Without `view`, the card sits in the middle.
- `title` (at most 60 characters) and `text` (at most 300) are plain text: one or two short sentences.
- At most 12 steps. A step about a view someone doesn't see is left out for them.
- The build checks the file: a view that doesn't exist, or a missing title or text, fails the build
  with the file and step named. In a member's draft the tour is left out instead.
- A tour counts as seen once the person presses **Skip**, **Don't show again** or **Done**. **Esc**
  only closes it until the next load. "Seen" is kept per browser.

### A space without code

An admin or owner can also add a space in the app: in **Settings → Organisation**, type a name
below the list of spaces, pick an icon if you like, then select **Add space**. The space shows in
the sidebar at the end, with no tabs. Open views from any space in it with the **+** button, and add
subspaces under it like under any space. It has no folder and no code of its own, so views in it
run as this space: they use its connectors and save shared data on it. Everyone sees it until you
set a rule on the **Space access** page. Its address comes from its name (`/design`). If a later
`spaces.json` entry takes the same slug, the space gets a new address (`/freed-…`); rename the
entry or pick another slug to avoid that.

An admin or owner deletes it in the same place: select the bin next to its name in **Settings →
Organisation**. The app first says what goes with it, and deletes nothing until you confirm. Only a
space made in the app has the bin; a space with a folder is removed from `spaces.json`. An admin
can't delete a space that only owners see.

- **Deleted with it:** its tabs and widget layout, its subspaces with their tabs and widget
  layouts, its Space access rule, and its place in each connector's list of spaces the connector is
  turned off for. A grant that let the space use someone's personal connector goes too.
- **Kept:** shared data. While the space or one of its subspaces holds shared records, the app
  refuses to delete it and says how many records there are and in which collections. A record
  without a space would be every member's, so the app never deletes or moves records for you.
  Delete or move them in the view that saved them (the **Data** page lists every collection), then
  delete the space.
- **Also kept:** the change history, which gets a line for the delete (who and when; rows of a
  deleted space are for owners only), and usage events, which leave the **Usage** page with the
  space and are trimmed after 90 days like the others.

The space leaves everyone's sidebar at once. Someone who had it open sees "There's no space called
…" and picks another from the menu; its old address answers the same way. A delete can't be undone.
The slug is free at once, so a new space with the same name gets the same address.

### Subspaces (owners only, for now)

A space can hold subspaces: a second level for a big team, such as **Data / Hiring** and
**Data / Reporting**. A subspace is not a folder in `workspaces/`. An owner makes it in the app:
select the arrow next to a space in the sidebar, then **New subspace**. Each subspace has its own
tabs and widgets. It can open any view, also a view that is already a tab in its parent or in
another subspace. Its address is the parent's slug and its name (`/data-hiring`). Rename it,
give it an icon or delete it in **Settings → Organisation**. Views in a subspace run as the parent: they use the
parent's connectors and save shared data on the parent. When you delete a subspace, only its tabs
and widget layout go.

Only owners see subspaces. The database enforces this (`miso.sees_space`), so a Space access
rule does not open a subspace to other people yet.

### A table without code

Anyone who sees a space can make a table in it, also in a space without code and in a subspace:
select the **+** button next to the tabs, then **New table**, and give it a name. The table opens
as its own tab, with one text column.

- **Columns.** Select **+** at the end of the header row to add one, and a column's name to sort by
  it, rename it, move it left or right, or delete it. A column is text, a number, a date, a
  checkbox, a single choice (you list the choices) or a link. The type stays once the column is
  made; add a new column to change it. A table has at most 30 columns.
- **Rows.** **Add row** adds one at the end. Type in a cell and leave it (or press Enter) to save;
  Esc puts the saved value back. A value the column can't hold stays in the cell with what is wrong
  below it, and isn't saved. The bin at the end of a row deletes it, with **Undo** for a few
  seconds. A table has at most 1,000 rows for now.
- **Saving.** Every change saves at once; the header says **Saving…**, then **Saved**. When a save
  fails it says why, and the table shows what is really saved.
- **Sort and filter** change only what you see, in this browser: nothing is saved, and your
  teammates keep their own view.
- **Rename or delete** the table from the **…** menu at the top right. Deleting asks first: it
  removes the rows, the columns and the tab, for everyone. Closing the tab keeps the table: open it
  again from **+**, under **Tables**.

The table is shared data like any other (`miso.records`): it shows on the **Data map** page, search
finds its rows, and an AI tool reads it with `list_records` and `search_records`. The definition
is a record in the collection `tables` (key: the table's id; data: `name`, `home` and `columns`),
and each row is a record in `table.<id>` with its values by column id (`{ "name": "Acme",
"rating": 4 }`). A column's id comes from its first name and stays when it is renamed. Every change
is kept in the version history. Space code can read a table with `collection('table.<id>')`.

Who can open a table follows the space: the records are saved on the space the table was made in
(on the parent, for a subspace), so someone the **Space access** page keeps out of the space can't
read or change its tables, in the app, on the Data map page or through an AI tool. There are no rights
per table or column: whoever sees the space can edit and delete.

The shell serves tables itself (`app/server/tables.ts`, `app/client/components/TableView.tsx`), so
they need no folder and an org repo gets them with the shell's tag. A table's tab is
`view:_table/<id>`; don't name a space folder `_table`.

### Rules for space code

- **View**: a `.tsx` file directly in `views/` with a default export. The file name is the id:
  `views/items.tsx` is `view:<folder>/items`. Optional: `export const config = { title, icon, minTier }`.
- **Widget**: the same in `widgets/`, with an optional `export const config = { title, icon }`.
  A new widget starts at 2×2 grid cells and people resize it, so it must fill its tile
  (`h-full w-full`) and fit at any size without scrolling.
- **Helper file**: a file name that starts with `_` (`views/_table.tsx`) is not a view.
- **Server function**: an exported `async` function in a `*.server.ts` file. A view imports it
  (`import { listItems } from '../lib/items.server'`), and the call runs on the server. The
  arguments come from the browser, so check them. The message of an error it throws is shown to
  the person (up to 500 characters), so never put a token or an upstream response body in it.
- **In server code**:
  - `import { requireCaller } from '@tamari/caller'` gives the person who uses the app.
  - `import { collection } from '@tamari/store'` gives shared records
    (`collection('name').put(key, data)`, `.list()`). The **Data map** page shows what the workspace holds and which spaces use it.
    People find a record with ⌘K (Ctrl+K), which searches the text and numbers of every record
    they may see and opens the record on the Data map. It lists a record under its `title` or
    `name` (or `label`, `subject`, `company`, `email`), else under its key, so give records one.
  - `process.env.X` reads a key. Add keys on the **Connectors** page. Read it inside the
    function, not at the top of the file: the file loads once, so a top-level read keeps the
    values of the first call.
  - `import { connectorToken } from '@tamari/caller'` gives a fresh access token for a service the
    person signed in to (see [Connect a service by signing in](#connect-a-service-by-signing-in)).
- **Public function**: an exported `async` function in a `*.public.ts` file, served without
  sign-in. See [Public functions](#public-functions).
- **Cron function**: the default export of a `*.cron.ts` file, run on a schedule. See
  [Cron functions](#cron-functions).
- **In a view**: `import { focusTab, fileUrl } from 'tamari'` opens another tab or links a file in
  the space folder.
- **Styling**: Tailwind with the theme tokens of the app (`bg-card`, `text-muted-foreground`,
  `bg-primary`), Tabler icons and the kit in `.tamari/ui/kit.tsx`. Read
  [space-design.md](space-design.md) before you build a view or widget.

## Connect a service by signing in

On the **Connectors** page, Google (Gmail, Google Calendar, Google Drive) and Airtable connect by
signing in at the provider, when the hosting has that provider's OAuth client. A kind whose client
isn't set up isn't offered (Gmail then takes pasted values, as before).

- **Just me** (personal): only the spaces of the member who connected it use it. Nobody else sees
  it, admins included. Any member can connect one, and change or remove their own. Google Calendar
  is always personal and must be the member's own sign-in address.
- **Everyone** (shared): every member's spaces use it. Only admins and owners connect one.

A space's server code never sees the sign-in itself. It asks for an access token:

```ts
import { connectorToken } from '@tamari/caller'

export async function events(from: string, to: string) {
  const access = await connectorToken('google-calendar') // 'gmail' | 'google-calendar' | 'google-drive' | 'airtable-oauth'
  if (access.status === 'not_connected') return { connected: false }
  if (access.status === 'reconnect') return { connected: false, reconnect: true }
  const res = await fetch(`https://www.googleapis.com/calendar/v3/calendars/primary/events?…`, {
    headers: { Authorization: `Bearer ${access.accessToken}` }
  })
  // …
}
```

It takes the caller's own personal connector of that kind, or else a shared one, and skips one that
is turned off for the space. A member who has their own never gets the shared one instead: theirs
turned off for the space is `not_connected`, theirs signed out is `reconnect`. Nobody else's personal connector is ever used. The app refreshes
the token when less than a minute is left and saves it. When the provider no longer accepts the
sign-in, the answer is `{ status: 'reconnect' }` and the Connectors page shows **Sign in again**.
It throws when nobody is signed in or the provider can't be reached.

A view can start the sign-in itself and get the browser back to its own page:

```ts
const res = await apiFetch('/api/connectors/oauth/start', {
  method: 'POST',
  body: JSON.stringify({ kind: 'google-calendar', scope: 'personal', returnTo: location.pathname })
})
location.assign((await res.json()).url)
// back on returnTo with ?connector=connected&kind=google-calendar,
// or ?connector=error&kind=…&reason=denied|bad_state|missing_scopes|email_mismatch|…
```

`GET /api/connectors/sign-in` answers `{ kinds: [...] }`, the kinds this hosting can sign in to.

A connector you sign in to never reaches `process.env`, shared or personal: space code gets only
short-lived access tokens. (A Gmail mailbox an admin pasted with its own client still gives
`GMAIL_<ACCOUNT>_*` env values, as before.)
## Public functions

A public function answers a request from anyone on the internet, with no sign-in: a tracking image
in an email, an unsubscribe link, a webhook from another service. Put it in a `*.public.ts` file in
a folder of `.miso/` (such as `lib/`). Every exported function in that file is public, at

```
GET or POST /api/public/<space slug>/<export name>[/<more path>]
```

```ts
// workspaces/mail/.tamari/lib/track.public.ts
import type { PublicRequest, PublicResponse } from '@tamari/functions'

const GIF = Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAICRAEAOw=='), c => c.charCodeAt(0))

// GET /api/public/mail/open/<token>
export async function open(req: PublicRequest): Promise<PublicResponse> {
  const token = req.path // what follows the name: '<token>'
  // … verify the token with a secret from the Connectors page, then record the open …
  return { headers: { 'content-type': 'image/gif' }, body: GIF }
}
```

- **Why a file of its own.** A `*.server.ts` function is called by signed-in members with arguments;
  a public one by anyone with a request. Keeping them in separate files means a reviewer sees the
  whole public surface of a space by its file names, and a flag left off can't put a member's
  function on the internet. Keep helpers in other files: each export of a `*.public.ts` is an
  address. A view or widget can't import a `*.public.ts` file (the build fails).
- **The request** (`PublicRequest`): `method` (`GET` or `POST`), `path` (the rest of the address
  after the name), `query`, `headers` (a few harmless ones and `x-*` headers such as webhook
  signatures; never `Cookie`, `Authorization` or the caller's IP address) and `body` (text, at most
  64 KB; a bigger one gets 413 before your code runs).
- **The response** (`PublicResponse`): `status` (200 to 599), `headers` with only `content-type`,
  `cache-control` (default `no-store`) and `location` (with a 3xx status: a path on this app, or an
  absolute http(s) address; control characters, `//` and backslashes are refused), and `body`: text,
  bytes (`Uint8Array`) or any other value as JSON, at most 1 MB. Return nothing for a 204. HTML is
  fine (a confirm page), but it always gets a sandbox Content-Security-Policy: it runs no script,
  and a form in it can only post to this app (`form-action 'self'`).
- **Caching**: leave `cache-control` at `no-store` unless the answer is the same for everyone. A
  `public` answer can be kept by Vercel's CDN and every proxy on the way, and served to the next
  caller without your function running: never for an answer that records something (an open, a
  click) or depends on a token or a person.
- **It runs as the space**: with the space's connectors and the shared spaces account, like a
  server function, but with no member: `requireCaller()` throws. The space's minimum tier and Space
  access rules don't apply, because nobody signs in.
- **Names** are one list per space, letters, digits and `_`; the build fails on a clash. An old
  slug in `previousSlugs` keeps old links working, so put the old slug there when you rename one
  (a space's current slug wins over another space's old one). Addresses from before a space had
  public functions (links in mail already sent) reach them through `hosting.rewrites` on Vercel
  ([Hosting overrides](org-repos.md#hosting-overrides)), with the same sandbox headers.
- **Errors**: whatever your function throws, the caller gets a plain 500 "The function failed."; the
  detail goes to the server log.
- **Drafts never have public functions**, not even a draft copy whose file is unchanged: a member's
  `*.public.ts` goes live only when an admin approves the proposal (the review shows it).

What the shell does against abuse, and what it leaves to you:

- The body cap (64 KB), a deadline of 10 s per call (then 504) and at most 16 calls of one space
  waiting for an answer at once on one server (then 429), counted from before the body is read.
  The deadline frees the slot, so hung calls can't lock a space; a call past its deadline may still
  run on in the background until the server stops it.
- No rate limit per caller: put one in front of the app (Vercel Firewall, a reverse proxy) if a
  function is costly.
- Anyone can call a public function with anything. Check what you get before you write: sign the
  links you send (an HMAC with a secret on the Connectors page) and verify the signature first, and
  answer a link scanner's GET without changing anything (an unsubscribe page confirms with a POST).

## Cron functions

A cron function runs on a schedule, as the space. Put it in a `*.cron.ts` file in a folder of
`.tamari/`, one job per file:

```ts
// workspaces/mail/.tamari/lib/campaign-tick.cron.ts
import type { CronRun } from '@tamari/functions'

export const schedule = '0 7 * * *' // every day at 07:00 UTC

export default async function (run: CronRun) {
  // … send what is due …
  return { sent: 12 } // goes to the log, kept short
}
```

- **The schedule** is five cron fields in UTC (minute, hour, day of month, month, day of week) with
  `*`, numbers, ranges, lists and steps, written as a plain string. Names (`MON`) and `L`, `W`, `#`
  are refused, because Vercel refuses them. A wrong schedule fails the build.
- **It runs as the space**: its connectors and the shared spaces account, and no member.
- **Make a job safe to run twice**, and let it pick up what a missed run left. This is a rule, not
  advice: Vercel can deliver a cron twice or late, a run that takes longer than its deadline (55 s)
  is cut off, and a server that runs jobs itself can run one twice (below). Claim the work you do
  (a status column you update with a condition) rather than trusting that only one run is going.
- **Drafts never have cron functions.**

Where it runs:

- **On Vercel**, Vercel's own cron calls `GET /api/cron/<folder>/<file>` (for the example,
  `/api/cron/mail/lib/campaign-tick`) with `Authorization: Bearer $CRON_SECRET`. Set `CRON_SECRET`
  on the Vercel project; without it the route answers 503 and nothing runs. Vercel reads crons from
  `vercel.json` at deploy time only, so `tamari vercel prepare` writes them there from the build
  ([Running on Vercel](org-repos.md#running-on-vercel)). Limits: a Hobby project runs each cron at
  most once a day, at some time in the hour you name, and refuses a deploy with a schedule that runs
  more often (the build and `prepare` warn about it); Pro runs them on the minute. Every plan has a
  limit on the number of crons per project (100 when this was written).
- **On a server that keeps running** (the Compose install, the Docker image), the app runs the jobs
  itself, once a minute on the minute, and skips a job whose last run in the same process is still
  going. The Compose install does it always; the Docker image when `TAMARI_CRON=1` (its Dockerfile
  sets it). Under `bun run dev` it is off, so a laptop doesn't run the team's jobs; start it with
  `TAMARI_CRON=1 bun run dev`.

  > **Warning: nothing stops two processes from running the same job.** The lock is per process,
  > not in the database. Each container with `TAMARI_CRON=1` runs every job, so with more than one
  > container set `TAMARI_CRON=0` on all but one. On the Compose install a rebuild starts the new
  > server before the old one stops: the new one starts at the next minute, so a job runs twice
  > only if that minute falls in the few seconds both are up, or if a long run of the old one is
  > still going. Jobs must be idempotent (above).
- **By hand**, anywhere: `curl -H "Authorization: Bearer $CRON_SECRET" <app>/api/cron/<folder>/<file>`
  runs a job once and answers with what it returned, or its error.

The two ways don't share a choice of when: a server that runs the jobs itself never needs
`CRON_SECRET`, and a Vercel deployment never runs them in the process.

### Work that runs without the member

Some work runs when the member isn't there: a cron job that sends the mail they approved, through
their own Gmail. A member lends a personal connector to a space under **Use it when you're not
there** on the Connectors page (or when they connect it from the space, with `grantSpaceId`), and
can take it back there at any time. Disconnecting ends every loan. They can only lend it to a
space they can open. Then that space's **cron functions** may name them:

```ts
import { callerId, connectorGrants, connectorToken } from '@tamari/caller'

// When the member approves (a server function): remember who.
await campaigns.put(id, { ...campaign, approvedBy: callerId() })

// Later, in the space's cron job:
const access = await connectorToken('gmail', { member: campaign.approvedBy })
if (access.status !== 'connected') return // not lent (any more), or they must sign in again

// Who lent this space a mailbox: [{ member, account }]
const senders = await connectorGrants('gmail')
```

`{ member }` for someone other than the caller, and `connectorGrants()`, work only in the space's
own cron functions. A server function a member calls (from a view or their AI) acts only as that
member, so it gets an error, as does a public function or a draft. Otherwise anyone who may call the
space's server functions could send mail as whoever lent the space their mailbox. It uses only that
member's personal connectors lent to the space whose folder holds the cron file, never a shared one
in their place, and never one lent to another space; a subspace or a space that borrows the view
inherits nothing. Not lent is `{ status: 'not_connected' }`.

What a loan does not limit: the space's code. A space's cron functions can use a lent connection
for anything the provider allows (a Gmail loan can read and send mail), and one space's code is not
kept apart from another's inside the server. Lend a connection only to a space whose code your team
reviews.

A view starts a sign-in that also lends the connection to its space:

```ts
body: JSON.stringify({ kind: 'gmail', scope: 'personal', grantSpaceId: '<this space id>', returnTo: location.pathname })
```

## Version history and activity

The database keeps every change to a shared record, so a space needs no code of its own for
history. A trigger on `miso.records` writes one row per change to `miso.change_history`: when, who,
which space, a version number per record, and the record's data after the change. Saving the same
data again writes nothing.

In a `*.server.ts` file:

```ts
const plans = collection<Plan>('floor-plans')
const versions = await plans.history('2027', { limit: 20 }) // newest first: version, at, who, action, data
await plans.restore('2027', versions[1].version)             // writes that data back as a new version
```

- `who` is the member who used the app (`{ id, name, automatic }`). `automatic` is true for a
  change with no member behind it, such as a scheduled job. Space code never gets an email.
- `action` is `insert`, `update`, `delete` or `snapshot`. A `delete` version holds the data that
  was removed, so restoring it brings the record back. A `snapshot` is what a record held before
  history started.
- History is as global as records are: check who may see or restore a record in your server
  function.

The **Activity** page and the **Recent activity** widget in the Tamari space (folder `tamari`) show the same rows as a
feed: who changed what, in which space, grouped by day. The feed also holds views opened, closed or
moved as tabs, and spaces added, renamed or deleted. It does not hold dashboard changes, tab order,
connectors, space access or roles. Everyone sees only the spaces they have access to, and names but
no emails. The feed is `GET /api/history` (`?space=<id>`, `?before=<id>` for the next page,
`?limit=` up to 100); a view reads it with `apiFetch` from `tamari`.

The app keeps history for 400 days and at most the newest 200 versions of one record. A big record
that is saved often still takes space: each version is a full copy.

## The Vault space

The **vault** space shows a notes vault: a git repo of Markdown notes, with Claude Code skills in
`.claude/skills/`. Its **Vault overview** page lists the folders and notes, and **Skills** lists the
skills and their `/commands`. People read notes in Tamari and propose changes there; see
[Reading and changing notes without git](#reading-and-changing-notes-without-git).

To connect a vault, open the **Connectors** page and add a Custom connector with `VAULT_REPO`
(`owner/name`) and `VAULT_TOKEN` (a GitHub token that can read that repo's contents; for
proposals it also needs to write contents and pull requests). Optional: `VAULT_REF` for a branch
other than the default. The space is off by default: to turn it on, add
`{ "folder": "vault", "id": "vault", "slug": "vault" }` to `spaces.json`.

No vault yet? `template/vault/` is a blank one: PARA folders, Maps of Content, a note schema and
three Claude Code skills. Copy it into a new private repo (steps in `template/vault/README.md`),
then connect that repo as above.

### Reading and changing notes without git

A member needs no GitHub account and no access to the repo: the space reads the vault with
`VAULT_TOKEN` on the server.

- **Read.** Selecting a note in **Vault overview** opens it in Tamari as formatted text, with its
  frontmatter as a short list of properties. HTML in a note is shown as text and never runs, images
  become links, and a link to another note opens that note.
- **Find.** The **Find a note** box filters by name and folder as you type. **Search inside
  notes** also looks in the text, through GitHub's code search. That search only covers the
  repo's default branch, so with `VAULT_REF` set only names are searched.
- **Propose.** **Suggest a change** on a note, or **New note**, opens a plain Markdown editor.
  The member adds one line on why and sends it. The proposal becomes a **pull request** on the
  vault repo: a branch `tamari/<member id>/<proposal id>` with one commit, into the vault's branch.
  The title and body name the member who proposed it (the signed-in caller, as the server knows
  them) and give the reason. If the note changed on GitHub after the member opened it, nothing is
  proposed and Tamari says so; GitHub itself also refuses to save over another version.
- **Review.** Developers review and merge proposals on GitHub, like code. Tamari has no approve
  button and no admin step. The **Proposals** view lists them with their state on GitHub (open,
  merged, closed), a link to the pull request and a line-by-line comparison of the old and the new
  text. The member who made a proposal can **withdraw** it while it is open, which closes the pull
  request and deletes its branch.

GitHub is the only place a proposal is kept. Its state and its proposer are read from the pull
request each time; the proposer comes from the branch name and a marker the server writes on the
first line of the body, which members cannot change. Pull requests that Tamari did not open, or
that come from a fork, are not listed.

Proposals need a token that can write contents and open pull requests: "Contents: Read and write"
and "Pull requests: Read and write" for a fine-grained token, or the `repo` scope for a classic
one. With a read-only token, reading works and proposing says which access is missing.

Limits: a note path is a relative `.md` path with no dot folders, a note is at most 200 kB, and
one member has at most 20 open proposals. The list shows the newest 100 open and the newest 100
merged or closed.

Server functions for an assistant or another space, in `workspaces/vault/.tamari/lib/notes.server.ts`:
`listNotes()`, `readNote(path)`, `searchNotes(query)` and `proposeChange({ path, content, reason, baseSha })`.

## Starter templates

A new install has one space. A new Docker Compose install also starts with three starter spaces: Clients, Pipeline and Roadmap. `template/spaces/` holds a first space for seven kinds of team, each
with one page, one widget and example rows you can load and remove:

| Type | Space | What it does |
|------|-------|--------------|
| `agency` | Clients | A client list with status, owner and next step |
| `startup` | Monthly update | The month's numbers and the investor update written from them |
| `events` | Run of show | The plan for the event day, ticked off as it happens |
| `gtm` | Pipeline | A sales board with a value and a next step per deal |
| `product` | Roadmap | What people ask for, and what becomes of it |
| `writer` | Writer | Style guides and drafts, and an AI draft from your notes once you add `WRITER_AI_KEY` |
| `email-check` | Email check | A contact list where every address is checked: safe to send to, check first, or don't send |

```sh
bun cli/tamari.ts template list
bun cli/tamari.ts template add agency          # in an org repo: tamari template add agency
```

`add` copies the space into `workspaces/` and adds it to `spaces.json`. It never overwrites a
folder, and it needs no migration: the rows are shared records. Use `--as <folder>` for another
folder name and `--vault <folder>` to also copy five starter notes (how we work, glossary,
decision log) into a vault. After that the space is yours to change. Details are in
[template/README.md](../template/README.md).

Admins and owners can also add one from the app: **Browse templates** in the sidebar, or Settings →
Organisation → "From a template". It lists the starters and the community spaces in two groups; a
template opens its details (what it does, its views) and asks the name and address of
the copy. The app offers it where it can build a new space itself: the Compose install (one commit
per space) and Tamari Desktop or `bun run dev` with the spaces folder's own `spaces.json` (the copy
is taken out again when it doesn't build). Not on Vercel. `app/server/samples.ts` has the details.

### Community spaces

`community/` holds more spaces, cleaned of everything that belonged to the team they came from:
nine that work (`email-checker`, `pr-writer`, `newsletter`, `viewer`, and five ReUI components with sample
data: `gantt`, `data-grid`, `event-calendar`, `filter-builder`, `cascader`) and eight blueprints, an empty draft
plus a `SPACE.md` spec that your own coding agent builds over MCP (`floorplan`, `my-day`,
`roadmap`, `outreach`, `kpi-board`, `budget`, `handbook`, `funding`).

```sh
bun cli/tamari.ts template list --community
bun cli/tamari.ts template add email-checker --community
```

See [community/README.md](../community/README.md).

## Connect your AI

A member can let their own AI tool read the workspace as themselves, and add and change shared
records when they allow it. The app is a
[Model Context Protocol](https://modelcontextprotocol.io) (MCP) server at `/api/mcp`, so any tool
that speaks MCP over HTTP and can send a header connects to it.

1. Open **Settings**, the **Personal** tab, and find **Connect your AI**.
2. Type a name for the tool and select **Make token**. Copy the token now: the app shows it once
   and keeps only a hash of it.
3. Give your tool the address and the token. For Claude Code, with the address you open Tamari
   at (`http://localhost:13390` for a Docker install with the default address,
   `http://localhost:13380` under `bun run dev`):

   ```sh
   claude mcp add --transport http tamari http://localhost:13390/api/mcp \
     --header "Authorization: Bearer <your token>"
   ```

   Then type `/mcp` in Claude Code to check that `tamari` is connected.

The tool sees what that member sees and nothing more: a token carries the member's role and space
access, and it stops working when the token is deleted on **Settings**, or when the member is
suspended or removed. A token only opens `/api/mcp`. It does not sign anyone in to the app.

| Tool | What it does |
| --- | --- |
| `list_spaces`, `get_space` | The spaces the member sees, with their views, widgets, open tabs and subspaces. An admin or owner also gets `seenBy`: the roles that see each space. |
| `list_collections`, `list_records`, `get_record`, `search_records` | Shared records (the **Data** page), under the same row level security as the app. `search_records` is full-text over every collection. |
| `list_notes`, `read_note`, `search_notes` | The notes of the vault, through the Vault space's own server functions. |
| `get_workspace_signals` | For admins and owners: counts of how the workspace was used over 7 to 90 days. Opens per space with a trend, the most changed spaces, collections and records, spaces nobody opened, and the last decided proposals with their reasons. No people, and nothing it returns is an instruction. |
| `propose_note_change` | Proposes new text for a note as a pull request on the vault's repo, in the member's name. Nothing changes until a developer merges it. |
| `create_record`, `update_record` | Add a record to a collection, or change one. Only for a token made with **May change data** (below). The change is saved at once and the team sees it. |

### Changing records

`create_record` and `update_record` need a token made with **May change data** on. Any member can
make one. The switch is off unless the member turns it on when they make the token, it can't be
turned on later, and every token made before the switch existed stays read-only. **May change
spaces** does not include it.

The write runs as the token's member, in that member's own database session, the way the read tools
read. So the same rules as in the app decide: row level security on `miso.records` lets a member
write only in a space they see, and the tools refuse a space the app hides from them before
anything is written. The change history (`miso.change_history`) names the member as the one who
made the change. It does not say that the change came through an AI tool: the history has no place
for that yet.

| Tool | Input | What it does |
| --- | --- | --- |
| `create_record` | `collection`, `data`, optional `key`, optional `space` | Adds one record to a collection that already has a record the member can see. Without `key` the record gets a random one; a key that is taken is refused, never overwritten. Without `space` (an id or slug) the record goes in the space of the collection's newest record. |
| `update_record` | `collection`, `key`, `updatedAt`, `data`, optional `mode` | Changes one record. `updatedAt` is the value `get_record` returned: when the record changed after that, nothing is saved and the tool says to read it again. `mode` is `merge` (default: set the top-level fields in `data`, keep the rest) or `replace` (`data` becomes the whole record). |

`data` is a JSON object with at least one field, at most 100,000 characters as JSON and 20 levels
deep. A result holds only the record's collection, key, space and new `updatedAt`, not its data.

There is no `delete_record`. A removed record's data stays in the history, and space code can bring
it back with `restore()` from `@tamari/store`, but nothing in the app lets a member do that
themselves. A new collection is made by a space, not by these tools.

### Changing spaces (the Compose install only)

On a self-hosted Tamari (`selfhost/`), the spaces are a volume with git inside, and the AI can also
build spaces. These tools exist only there:

| Tool | What it does |
| --- | --- |
| `list_space_files`, `read_space_file` | A space's code: the files in its `.tamari/` folder, without dot files or `node_modules`. Any member, in a space they see. |
| `get_design_rules` | `docs/space-design.md`, the design guide for views and widgets. The server's MCP instructions also carry the short rules from `AGENTS.md`. |
| `change_space_files` | Writes and deletes files of one space in one change. The app builds it and keeps it (one commit, with the summary as its message and the member as its author) only when the build passes; otherwise every file goes back and the tool returns the build's errors. A member who changes a space that isn't their own draft changes their own draft copy of it (below). |
| `create_space` | A new space: its folder with its name and the UI kit, and its place in the sidebar. A member's new space is a draft (below). |
| `delete_draft_space` | Deletes one of your own draft spaces or draft copies, and withdraws its proposal. |
| `submit_proposal` | Sends one of your drafts to the admins: a draft copy as a change to its space, a draft space to be shared with your teams or everyone. |
| `edit_tabs`, `edit_layout` | A space's tabs and its widget grid, through the same checks as in the app. |

The tools that change something need a token made with **May change spaces** on (any member can
make one; it can't be turned on later). What the token's member may change is checked on every call:

- **An admin or owner** changes any of the company's spaces, live.
- **A member** makes **draft spaces** and changes only their own drafts, at most 3. A draft is
  listed in its author's sidebar only. Admins and owners may reach it by its address, and the app
  shows them a warning first, because nobody has reviewed its code. That code runs in a sandbox
  without their session ([the draft sandbox](draft-sandbox.md)). A draft's views and
  widgets work at once; its server functions (`*.server.ts`) run only once it is approved (the
  build decides which modules are unchanged, `app/server/drafts.ts`). Its public and cron functions
  (`*.public.ts`, `*.cron.ts`) don't exist until then, not even unchanged ones in a draft copy.
- **A member's change to a Team or Everyone space** they see goes into their own **draft copy** of
  it: a folder `<space>--draft-<6 hex>` with the space's code as its last commit had it, shown in
  their sidebar under the space. Its unchanged server functions run as the space's; changed ones
  don't. `submit_proposal` sends it; from then on it stays as it was sent. A draft space of their
  own is sent the same way, to be shared with their teams (an access rule with their teams, them and
  admins is written when it is approved) or everyone.
- **Proposals** (a page in the app): admins and owners read each proposal's changes as text,
  compared with the commit the copy started from, and approve or reject it with a reason. Approving
  copies the draft over the space in one change (one build, one commit with the member as its
  author) and removes the copy; if the space changed since the copy was made, the proposal is out of
  date and nothing is copied; if it doesn't build, nothing changes. The page shows the changes as
  text only and has no button that opens the draft (see the next point). Members see their own
  proposals and can withdraw one. A member has at most 3 drafts, copies included, so at most 3 open proposals
  (`app/server/proposals.ts`, `proposal-flow.ts`).

- **Opening someone else's draft runs its code as you.** A draft is served from the app's own
  address, so its views and widgets run in the browser of whoever opens it, with that person's
  session: for an admin that includes every API call an admin can make, approving proposals among
  them. That is why the app shows a warning before an admin opens a draft by its address, and why
  the Proposals page never opens one. Read the changes on the Proposals page first, and open a draft
  only from someone you trust. Serving drafts from a separate address or a sandboxed frame would
  close this; it is not built.

Tamari's own spaces can't be changed (each start puts them back as Tamari ships them), a path must
stay inside the space's `.tamari/` folder, and every file must pass the design checks (Tabler icons
only, no scrolling widget). `selfhost/README.md`, "Spaces", has the history and how to undo.

**Packages.** A space may list npm packages in `.tamari/package.json`. The app installs them before the
build, so a change that adds one is one build and one commit like any other, and an install that
fails puts the change back. The file has only `name`, `version`, `private`, `description` and
`dependencies`, each dependency a registry name with an exact version such as `1.2.3`, written as
`JSON.stringify(value, null, 2)` writes it. No ranges, `file:`, `link:`, `workspace:`, git or web
addresses, no scripts, `overrides`, `trustedDependencies` or `devDependencies`. Install scripts never
run, the packages' own dependencies resolve only to releases at least 3 days old, and the app keeps
the lockfile so a reinstall gets the same versions. A
member's draft gets nothing installed: a draft copy uses what its space has installed, and a package
the draft adds is installed when an admin approves the proposal (the review shows the
`package.json` change); until then, importing it builds but throws when the view loads
(`app/server/space-packages.ts`, `app/build/package-guard.ts`).

Every other tool reads, except `propose_note_change`, and that one only makes a proposal. Results are cut
to a bounded size, and a long note comes in pages. The note tools need a Vault space that has them;
on an older one they answer that the Vault space does not support this yet.

What does not work yet:

- **Claude on the web, desktop and phone, and ChatGPT** add a connector through a sign-in page
  (OAuth), and they connect from the internet. Tamari has tokens only, and is often not reachable from the
  internet. Both need a public address plus Supabase Auth's OAuth 2.1 server (`[auth.oauth_server]` in
  `supabase/config.toml`, off for now) and a consent page in the app.
- **A sign-in email can stop working.** The first tool call after the app starts opens a session for
  the token's member, which cancels a sign-in link that member was just sent and has not opened.
  They ask for a new link and it works.

The tokens live in `miso.ai_tokens` (migrations `20261123000300_ai_tokens.sql`, and `20261124000000_ai_token_edits_spaces.sql` for the switch). On a database
without that migration the Settings section says so, and `/api/mcp` answers 503.
