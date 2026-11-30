import { expect, mock, test } from 'bun:test'

import * as realConnectors from './connectors'
import * as realDtoSession from './dto-session'

// runCronJob would otherwise reach Supabase for connector values and the spaces account.
mock.module('./connectors', () => ({ ...realConnectors, connectorEnvForSpace: async () => ({}) }))
mock.module('./dto-session', () => ({ ...realDtoSession, hostedDtoToken: async () => null }))

const { runCronJob } = await import('./space-functions')
const { setConnectorTokenDepsForTest } = await import('./connector-tokens')
const { connectorGrants, connectorToken } = await import('../../packages/caller/index')

const ADA = '00000000-0000-4000-8000-00000000000a'

test("a cron job runs in the space's call context and may act for a member who lent the space a connector", async () => {
  const asked: string[] = []
  setConnectorTokenDepsForTest({
    store: {
      candidates: async () => [],
      granted: async (_kind, member, spaceId) => {
        asked.push(`${member}@${spaceId}`)
        return [{ id: 'c1', scope: 'personal', config: { connectedAccount: 'ada@example.com' }, disabled_space_ids: [] }]
      },
      grants: async (_kind, spaceId) => [{ member: ADA, account: `ada@${spaceId}` }],
      bag: async () => ({ GMAIL_REFRESH_TOKEN: 'rt', access_token: 'ada-token', expires_at: String(Date.now() + 3_600_000) }),
      saveBag: async () => {},
      legacyCalendar: async () => null,
      clearLegacyCalendar: async () => {}
    },
    env: () => ({}),
    fetch: async () => new Response('{}', { status: 500 }),
    now: () => Date.now(),
    onSaved: () => {}
  })
  const job = { folder: 'mail', spaceId: 'sp-mail', moduleKey: 'tick', schedule: '0 * * * *', path: '/api/cron/mail/tick' }
  const modules = {
    'mail/tick': async () => ({
      default: async () => {
        const [grant] = await connectorGrants('gmail')
        const access = await connectorToken('gmail', { member: grant!.member })
        return { account: grant!.account, token: access.status === 'connected' ? access.accessToken : null }
      }
    })
  }
  try {
    const result = await runCronJob(job, modules, 'manual')
    expect(result).toMatchObject({ ok: true, result: { account: 'ada@sp-mail', token: 'ada-token' } })
    expect(asked).toEqual([`${ADA}@sp-mail`])
  } finally {
    setConnectorTokenDepsForTest(null)
  }
})
