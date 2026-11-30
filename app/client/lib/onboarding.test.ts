import { expect, test } from 'bun:test'

import { APP_NAME } from '../../lib/brand'
import type { Catalog } from '../../lib/types'
import { anchoredTab, generalTourSteps, nextTour, placeCard, spaceTourSteps, tabAnchor, visibleSteps, type Seen } from './onboarding'

const TOUR_STEPS = generalTourSteps()

test('a step whose anchor is not on screen is left out; steps without one always stay', () => {
  const member = visibleSteps(TOUR_STEPS, target => !['menu', 'members', 'space-access', 'usage'].includes(target))
  expect(member.map(s => s.target)).toEqual([undefined, 'spaces', 'tabs', 'add-tab', undefined, 'connectors', 'account', 'feedback', 'tour'])
  expect(visibleSteps(TOUR_STEPS, () => true)).toHaveLength(TOUR_STEPS.length)
  // A phone has no sidebar: the steps that need no anchor are still a tour.
  expect(visibleSteps(TOUR_STEPS, () => false).map(s => s.title)).toEqual([`Welcome to ${APP_NAME}`, 'Search'])
  // On a touch screen the keyboard shortcut is left out too.
  expect(visibleSteps(TOUR_STEPS, () => false, true).map(s => s.title)).toEqual([`Welcome to ${APP_NAME}`])
})

test('every anchor is named once', () => {
  const targets = TOUR_STEPS.flatMap(s => (s.target ? [s.target] : []))
  expect(new Set(targets).size).toBe(targets.length)
})

const view = { width: 1200, height: 800 }
const card = { width: 320, height: 160 }

test('the card sits beside a sidebar row, under the tab strip, and in the middle without an anchor', () => {
  expect(placeCard({ top: 600, left: 12, width: 200, height: 32 }, card, view)).toEqual({ top: 600, left: 224 })
  expect(placeCard({ top: 0, left: 240, width: 900, height: 48 }, card, view)).toEqual({ top: 60, left: 240 })
  expect(placeCard(null, card, view)).toEqual({ top: 320, left: 440 })
})

test('the card stays inside the window', () => {
  // A row at the very bottom: beside it, pushed up.
  expect(placeCard({ top: 780, left: 12, width: 200, height: 32 }, card, view)).toEqual({ top: 632, left: 224 })
  // No room beside or under: over it.
  expect(placeCard({ top: 700, left: 1000, width: 190, height: 60 }, card, view)).toEqual({ top: 528, left: 872 })
  // A window smaller than the card.
  expect(placeCard(null, card, { width: 300, height: 100 })).toEqual({ top: 8, left: 8 })
})

test('a tab anchor and the tab it opens are each other\'s inverse', () => {
  expect(tabAnchor('widgets')).toBe('tab:widgets')
  expect(tabAnchor('view:news/posts')).toBe('tab:news/posts')
  expect(anchoredTab('tab:widgets')).toBe('widgets')
  expect(anchoredTab('tab:news/posts')).toBe('view:news/posts')
  expect(anchoredTab('connectors')).toBeNull()
  expect(anchoredTab(undefined)).toBeNull()
})

test('a keep step stays when its anchor is not on screen', () => {
  expect(visibleSteps([{ target: 'tab:news/posts', keep: true, title: 'Posts', body: '' }], () => false)).toHaveLength(1)
})

const catalog: Catalog = {
  spaces: [
    {
      id: 'n',
      slug: 'newsroom',
      folder: 'news',
      previousSlugs: [],
      position: 0,
      name: 'News',
      theme: {},
      tour: [
        { title: 'Welcome', text: 'What this space is for.' },
        { view: 'posts', title: 'Posts', text: 'Approve them here.' },
        { view: 'secret', title: 'Secret', text: 'Only admins see this view.' },
        { view: 'widgets', title: 'Widgets', text: 'The numbers.' }
      ]
    },
    { id: 'o', slug: 'other', folder: 'other', previousSlugs: [], position: 1, name: 'Other', theme: {} }
  ],
  applets: [{ ref: 'news/posts', folder: 'news', name: 'posts', kind: 'view', file: '', title: 'Posts', requiredEnv: [] }]
}

test("a space's tour points at its tabs and leaves out views the viewer doesn't see", () => {
  expect(spaceTourSteps(catalog, 'news')).toEqual([
    { title: 'Welcome', body: 'What this space is for.' },
    { target: 'tab:news/posts', keep: true, title: 'Posts', body: 'Approve them here.' }
  ])
  expect(spaceTourSteps(catalog, 'other')).toEqual([])
  expect(spaceTourSteps(catalog, null)).toEqual([])
  expect(spaceTourSteps(undefined, 'news')).toEqual([])
})

test('the general tour opens first, then the tour of the space on screen, each until it is done', () => {
  const steps = spaceTourSteps(catalog, 'news')
  const done = (keys: Seen[]) => (key: Seen) => keys.includes(key)
  expect(nextTour('newsroom', steps, done([]))?.key).toBe('tour')
  expect(nextTour('newsroom', steps, done(['tour']))).toEqual({ key: 'tour:newsroom', steps })
  expect(nextTour('newsroom', steps, done(['tour', 'tour:newsroom']))).toBeNull()
  expect(nextTour('other', [], done(['tour']))).toBeNull()
  expect(nextTour(undefined, steps, done(['tour']))).toBeNull()
})
