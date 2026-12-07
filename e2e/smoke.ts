// The one browser test: sign in with an emailed code, open the Tamari space and its page, add a widget.
//
//   bun run smoke
//
// Needs the app running (`bun run dev`) against a local Supabase (`supabase start`: Auth and Mailpit,
// not only the database), with SUPABASE_URL and SUPABASE_SECRET_KEY in the environment, and Chrome
// installed. SMOKE_URL is the app (default http://localhost:13380), MAILPIT_URL the mailbox.
import { tmpdir } from 'node:os'
import { chromium, type Page } from 'playwright-core'
import { allowDomain, setupClients } from '../scripts/supabase-setup'

const APP = process.env.SMOKE_URL ?? 'http://localhost:13380'
const MAILPIT = process.env.MAILPIT_URL ?? 'http://127.0.0.1:54324'
// Its own domain, so the user gets in as a member whether or not someone else is the owner already.
const DOMAIN = 'smoke.test'
const email = `smoke-${Date.now().toString(36)}@${DOMAIN}`
const WAIT = 15_000

let page: Page | undefined
async function step<T>(name: string, run: () => Promise<T>): Promise<T> {
  try {
    const result = await run()
    console.log(`ok   ${name}`)
    return result
  } catch (error) {
    const shot = `${tmpdir()}/tamari-smoke-failed.png`
    const saved = await page?.screenshot({ path: shot }).then(() => true, () => false)
    console.error(`FAIL ${name}\n     ${String(error instanceof Error ? error.message : error).replace(/\n/g, '\n     ')}${saved ? `\n     screenshot: ${shot}` : ''}`)
    process.exit(1)
  }
}

async function codeFor(to: string): Promise<string> {
  for (const end = Date.now() + WAIT; Date.now() < end; await Bun.sleep(300)) {
    const found = (await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`)).json()) as { messages: { ID: string }[] }
    if (!found.messages[0]) continue
    const mail = (await (await fetch(`${MAILPIT}/api/v1/message/${found.messages[0].ID}`)).json()) as { Text: string }
    const code = mail.Text.match(/\b\d{6}\b/)?.[0]
    if (code) return code
    throw new Error(`the email to ${to} has no 6-digit code:\n${mail.Text}`)
  }
  throw new Error(`no email to ${to} in Mailpit at ${MAILPIT} after ${WAIT / 1000} s`)
}

await step(`let @${DOMAIN} in (Supabase at ${process.env.SUPABASE_URL})`, async () => {
  const { SUPABASE_URL: url, SUPABASE_SECRET_KEY: secret } = process.env
  if (!url || !secret) throw new Error('Set SUPABASE_URL and SUPABASE_SECRET_KEY.')
  await allowDomain(setupClients(url, secret), DOMAIN, () => {})
})

const browser = await step('open Chrome', () => chromium.launch({ channel: 'chrome' }))
page = await browser.newPage()
page.setDefaultTimeout(WAIT)

await step(`sign in as ${email} with the emailed code`, async () => {
  await page!.goto(APP)
  await page!.getByLabel('Email address').fill(email)
  await page!.getByRole('button', { name: 'Email me a sign-in code' }).click()
  await page!.getByLabel('Sign-in code').fill(await codeFor(email))
  await page!.getByRole('button', { name: 'Sign in', exact: true }).click()
})

await step('the shell loads: welcome dialog, tour, then the sidebar', async () => {
  await page!.getByRole('dialog', { name: /^Welcome to/ }).getByRole('button', { name: 'Not now' }).click()
  await page!.getByRole('dialog').getByRole('button', { name: 'Skip' }).click()
  await page!.getByRole('navigation', { name: 'Spaces' }).waitFor()
})

await step('open the space Tamari', async () => {
  await page!.getByRole('navigation', { name: 'Spaces' }).getByRole('button', { name: 'Tamari', exact: true }).click()
  await page!.getByRole('tablist', { name: 'Tamari tabs' }).waitFor()
})

await step('open its page How Tamari works', async () => {
  await page!.getByRole('button', { name: 'Open a view' }).click()
  await page!.getByRole('menuitem', { name: /^How Tamari works/ }).click()
  await page!.getByRole('main').getByRole('heading', { name: 'How Tamari works' }).waitFor()
})

await step('add a widget on the widgets grid and see it appear', async () => {
  const main = page!.getByRole('main')
  const widget = main.getByRole('heading', { name: 'Recent activity' })
  // Tabs are shared, so the Widgets tab may have been closed by someone.
  const tab = page!.getByRole('tablist').getByRole('button', { name: 'Widgets', exact: true })
  if (await tab.count()) await tab.click()
  else {
    await page!.getByRole('button', { name: 'Open a view' }).click()
    await page!.getByRole('menuitem', { name: 'Widgets' }).click()
  }
  const empty = main.getByText('No widgets here yet')
  await widget.or(empty).waitFor()
  // The grid is shared too, and this build has one widget: take it off first if it is there.
  if (await widget.count()) await main.getByRole('button', { name: 'Remove Recent activity for everyone' }).click()
  await empty.waitFor()
  await main.getByRole('button', { name: 'Add a widget' }).click()
  await page!.getByRole('dialog', { name: 'Add a widget' }).getByRole('button', { name: /Recent activity/ }).click()
  await widget.waitFor()
})

await browser.close()
console.log('smoke test passed')
