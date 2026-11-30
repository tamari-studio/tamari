import { expect, spyOn, test } from 'bun:test'

import { createApp, SIGN_IN_DOMAIN_TTL_MS } from './app'

const appWith = (readAllowedDomains: () => Promise<string[]>) =>
  createApp({ catalog: { spaces: [], applets: [] }, modules: {}, commit: null, builtAt: '', readAllowedDomains })

const hint = async (app: ReturnType<typeof appWith>) => {
  const res = await app.request('/api/sign-in-domain')
  expect(res.status).toBe(200)
  return ((await res.json()) as { domain: string | null }).domain
}

test('the sign-in domain is public and is the one allowed domain', async () => {
  expect(await hint(appWith(async () => ['acme.com']))).toBe('acme.com')
})

test('several domains, or none, give no hint and say nothing about them', async () => {
  const res = await appWith(async () => ['acme.com', 'acme.org']).request('/api/sign-in-domain')
  expect(await res.text()).toBe('{"domain":null}')
  expect(await hint(appWith(async () => []))).toBeNull()
})

test('a failed read is no hint, not an error', async () => {
  const quiet = spyOn(console, 'error').mockImplementation(() => {})
  try {
    expect(
      await hint(
        appWith(async () => {
          throw new Error('permission denied for table allowed_domains')
        })
      )
    ).toBeNull()
  } finally {
    quiet.mockRestore()
  }
})

test('the answer is kept for a minute, so a loop of requests reads the database once a minute', async () => {
  let reads = 0
  let now = 1_000_000
  const clock = spyOn(Date, 'now').mockImplementation(() => now)
  try {
    const app = appWith(async () => (reads++, ['acme.com']))
    await Promise.all([hint(app), hint(app)])
    now += SIGN_IN_DOMAIN_TTL_MS - 1
    await hint(app)
    expect(reads).toBe(1)
    now += 1
    await hint(app)
    expect(reads).toBe(2)
  } finally {
    clock.mockRestore()
  }
})
