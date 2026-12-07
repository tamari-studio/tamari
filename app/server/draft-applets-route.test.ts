// A draft's view code is handed out only to who may see the draft: its author, admins and owners.
import { expect, test } from 'bun:test'
import type { MiddlewareHandler } from 'hono'

import type { Catalog, MemberTier } from '../lib/types'
import { createApp } from './app'
import type { AuthEnv } from './auth'
import { memorySpaceAccessStore } from './space-access-testing'

const catalog: Catalog = {
  spaces: [{ id: 'd1', slug: 'notes', folder: 'notes', previousSlugs: [], position: 0, name: 'Notes', theme: {}, draft: true, createdBy: 'author' }],
  applets: []
}
const as = (id: string, tier: MemberTier) => {
  const signedIn: MiddlewareHandler<AuthEnv> = async (c, next) => {
    c.set('user', { id, email: `${id}@example.com`, name: null, avatarUrl: null, tier, status: 'active', token: 't' })
    await next()
  }
  return createApp({
    catalog,
    modules: {},
    draftApplets: { 'view:notes/list': async () => ({ default: { code: 'mount()', css: '' } }) },
    commit: null,
    builtAt: '',
    requireUser: signedIn,
    spaceAccessStore: () => memorySpaceAccessStore()
  })
}

test('the author and an admin get the code, uncached', async () => {
  for (const app of [as('author', 'member'), as('boss', 'admin')]) {
    const res = await app.request('/api/draft-applets/view/notes/list')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ code: 'mount()', css: '' })
    expect(res.headers.get('cache-control')).toBe('private, no-store')
  }
})

test('another member gets a 404, as for a draft that isn\'t there', async () => {
  expect((await as('other', 'member').request('/api/draft-applets/view/notes/list')).status).toBe(404)
  expect((await as('author', 'member').request('/api/draft-applets/view/notes/gone')).status).toBe(404)
  expect((await as('author', 'member').request('/api/draft-applets/widget/notes/list')).status).toBe(404)
})
