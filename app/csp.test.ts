import { expect, test } from 'bun:test'
import vercel from '../vercel.json'
import { PUBLIC_CSP } from './server/space-functions'

test('Vercel serves every page with a Content-Security-Policy that allows only its own scripts and no framing', () => {
  const headers = vercel.headers.find(h => h.source === '/((?!api/public/).*)')!.headers
  const csp = headers.find(h => h.key === 'Content-Security-Policy')!.value
  expect(csp).toContain("script-src 'self'")
  expect(csp).toContain("frame-ancestors 'none'")
  expect(csp).not.toContain('unsafe-eval')
})

test("a space's public functions get their own sandbox policy, not the app's", () => {
  const source = (path: string) => vercel.headers.filter(h => new RegExp(`^${h.source}$`).test(path)).map(h => h.source)
  // The app's policy (scripts from 'self') never reaches /api/public/: only the sandbox one does,
  // so it holds whether Vercel keeps its own header or the function's.
  expect(source('/api/public/mail/open/t')).toEqual(['/api/public/(.*)'])
  expect(source('/api/me')).toContain('/((?!api/public/).*)')
  const headers = vercel.headers.find(h => h.source === '/api/public/(.*)')!.headers
  expect(headers.find(h => h.key === 'Content-Security-Policy')!.value).toBe(PUBLIC_CSP)
  expect(headers.find(h => h.key === 'X-Content-Type-Options')!.value).toBe('nosniff')
})
