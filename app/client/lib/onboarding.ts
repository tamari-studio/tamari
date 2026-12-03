// The welcome step and the tours: what the general tour says, a space's own tour (its
// `.tamari/tour.json`, in the catalog), which steps a viewer gets, where the card sits, and whether
// this person has been through each already.

import { APP_NAME } from '../../lib/brand'
import { getStored } from '../../lib/legacy'
import type { Catalog } from '../../lib/types'

export type TourStep = {
  // A `data-tour` anchor in the shell. Without one the step sits in the middle of the screen.
  target?: string
  title: string
  body: string
  // About the keyboard: left out on a touch screen.
  keyboard?: boolean
  // Shown in the middle when its anchor isn't on screen (a tab someone closed), instead of left out.
  keep?: boolean
}

// The anchor on a tab in a space's tab strip, for a space tour to point at: `tab:widgets`,
// `tab:newsletter/posts`.
export function tabAnchor(ref: string): string {
  return ref === 'widgets' ? 'tab:widgets' : `tab:${ref.slice('view:'.length)}`
}

// The other way: the tab a step points at, so the tour can open it. Null for any other anchor.
export function anchoredTab(target: string | undefined): string | null {
  if (!target?.startsWith('tab:')) return null
  const rest = target.slice('tab:'.length)
  return rest === 'widgets' ? 'widgets' : `view:${rest}`
}

// One sentence on what it is and why you'd care, for a colleague who has never seen the app.
// Anchors are sidebar rows and the tab strip, not page internals, so pages can change freely.
// A function: the install's name (APP_NAME) is known only once the config has loaded.
export const generalTourSteps = (): TourStep[] => [
  {
    title: `Welcome to ${APP_NAME}`,
    body: `${APP_NAME} is where your shared tools and numbers live. This tour shows you around in about a minute; press Esc to leave it at any time.`
  },
  {
    // Only on a phone, where the sidebar is this menu.
    target: 'menu',
    title: 'The menu',
    body: 'Everything is in this menu: your spaces, Connectors, the Data map, Feedback and this tour.'
  },
  {
    target: 'spaces',
    title: 'Spaces',
    body: 'Each space is one area of work, such as a team or a project. Pick one here to open its tools; you see the spaces meant for you and your team.'
  },
  {
    target: 'tabs',
    title: 'Tabs and views',
    body: 'A space is split into tabs. Each tab is a view, such as a list, a board or a report. The tabs are shared: a tab anyone opens or closes here does so for everyone on this space.'
  },
  {
    target: 'add-tab',
    title: 'More views, and widgets',
    body: 'Press + to open another view for the whole space. Widgets are small live cards, such as a count or a chart, that sit together on the shared Widgets tab so everyone sees what matters at a glance.'
  },
  {
    keyboard: true,
    title: 'Search',
    body: 'Press ⌘K (Ctrl+K on Windows) and type to find a record or a note anywhere in the workspace, or to jump straight to any open tab in any space.'
  },
  {
    target: 'connectors',
    title: 'Connectors',
    body: `Connectors link ${APP_NAME} to the other tools you use, so their information shows up in your spaces. This page shows what is connected.`
  },
  {
    target: 'account',
    title: 'Your menu',
    body: 'Hover your name for the Data map, which shows what information the workspace holds and which spaces use each piece, and for your Settings.'
  },
  {
    target: 'members',
    title: 'People & access',
    body: 'For admins: everyone who has signed in, the role each person has, the teams they belong to, and which teams and people see each space.'
  },
  {
    target: 'usage',
    title: 'Usage',
    body: 'For admins: which spaces and views people actually open, so you know what is worth keeping up.'
  },
  {
    target: 'feedback',
    title: 'Feedback',
    body: 'Something broken, confusing or missing? Tell us here and follow what happens to it.'
  },
  {
    target: 'tour',
    title: "That's it",
    body: 'You can take this tour again from here whenever you like.'
  }
]

// A step whose anchor isn't on screen is left out: a page this tier doesn't get, or the sidebar on a
// phone. A `keep` step stays, in the middle.
export function visibleSteps(steps: readonly TourStep[], isVisible: (target: string) => boolean, touch = false): TourStep[] {
  return steps.filter(step => (!step.target || step.keep || isVisible(step.target)) && !(touch && step.keyboard))
}

// A space's tour as this viewer gets it, from their catalog: each step points at its view's tab (or
// the widgets tab) and opens it. A step about a view they don't see is left out; so is a widgets
// step in a space without widgets.
export function spaceTourSteps(catalog: Catalog | undefined, folder: string | null | undefined): TourStep[] {
  const space = folder ? catalog?.spaces.find(s => s.folder === folder) : undefined
  if (!catalog || !space?.tour) return []
  const shown = new Set(catalog.applets.filter(a => a.folder === space.folder).map(a => (a.kind === 'view' ? `view:${a.ref}` : 'widgets')))
  return space.tour.flatMap(step => {
    if (!step.view) return [{ title: step.title, body: step.text }]
    const ref = step.view === 'widgets' ? 'widgets' : `view:${space.folder}/${step.view}`
    return shown.has(ref) ? [{ target: tabAnchor(ref), keep: true, title: step.title, body: step.text }] : []
  })
}

// What opens by itself: the general tour first, then the tour of the space on screen if it has one.
// `done` is true for a tour they have dismissed for good, or closed with Esc on this load.
export type OpenTour = { key: Seen; steps: readonly TourStep[] }

export const generalTour = (): OpenTour => ({ key: 'tour', steps: generalTourSteps() })

export function nextTour(spaceSlug: string | undefined, spaceSteps: readonly TourStep[], done: (key: Seen) => boolean): OpenTour | null {
  if (!done('tour')) return generalTour()
  if (!spaceSlug || !spaceSteps.length) return null
  const key: Seen = `tour:${spaceSlug}`
  return done(key) ? null : { key, steps: spaceSteps }
}

export type Box = { top: number; left: number; width: number; height: number }

const MARGIN = 8

// Beside the anchor when there is room (sidebar rows), else under it (the tab strip), else over
// it; always inside the window. No anchor: the middle.
export function placeCard(
  target: Box | null,
  card: { width: number; height: number },
  view: { width: number; height: number },
  gap = 12
): { top: number; left: number } {
  const clamp = (value: number, size: number, max: number) => Math.max(MARGIN, Math.min(value, max - size - MARGIN))
  if (!target) return { top: clamp((view.height - card.height) / 2, card.height, view.height), left: clamp((view.width - card.width) / 2, card.width, view.width) }
  const right = target.left + target.width + gap
  if (right + card.width <= view.width - MARGIN) return { top: clamp(target.top, card.height, view.height), left: right }
  const below = target.top + target.height + gap
  const top = below + card.height <= view.height - MARGIN ? below : target.top - gap - card.height
  return { top: clamp(top, card.height, view.height), left: clamp(target.left, card.width, view.width) }
}

// shortcut: "seen" is kept per browser (localStorage), so a second device or a cleared browser
// shows the welcome step (until they are in a department) and the tours again; upgrade to a
// per-member flag in the database if people complain. A tour is "seen" only when they press Skip,
// Don't show again or Done; Esc closes it until the next load.
export type Seen = 'welcomed' | 'tour' | `tour:${string}`

const seenKey = (what: Seen, userId: string) => `tamari:${what}:${userId}`

export function hasSeen(what: Seen, userId: string): boolean {
  try {
    return getStored(localStorage, seenKey(what, userId)) === '1'
  } catch {
    // Storage blocked: better to skip the tour than to show it on every load.
    return true
  }
}

export function markSeen(what: Seen, userId: string): void {
  try {
    localStorage.setItem(seenKey(what, userId), '1')
  } catch {
    // Storage blocked: nothing to remember it in.
  }
}

// The sidebar's "Take the tour" row asks for the general tour, a space's ? button for that space's
// tour (its slug); Onboarding listens.
const TOUR_EVENT = 'tamari:tour'

export function startTour(): void {
  window.dispatchEvent(new CustomEvent<string | null>(TOUR_EVENT, { detail: null }))
}

export function startSpaceTour(slug: string): void {
  window.dispatchEvent(new CustomEvent<string | null>(TOUR_EVENT, { detail: slug }))
}

export function onStartTour(listener: (spaceSlug: string | null) => void): () => void {
  const handle = (event: Event) => listener((event as CustomEvent<string | null>).detail ?? null)
  window.addEventListener(TOUR_EVENT, handle)
  return () => window.removeEventListener(TOUR_EVENT, handle)
}
