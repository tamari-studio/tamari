import { expect, test } from 'bun:test'
import vercel from '../vercel.json'
import { APP_HEADER_SOURCE } from '../cli/vercel'
import { FRAME_HEADERS, FRAME_PATH, FRAME_SANDBOX } from './lib/draft-frame'
import { PUBLIC_CSP } from './server/space-functions'

const source = (path: string) => vercel.headers.filter(h => new RegExp(`^${h.source}$`).test(path)).map(h => h.source)

test('Vercel serves every page with a Content-Security-Policy that allows only its own scripts and no framing', () => {
  const headers = vercel.headers.find(h => h.source === APP_HEADER_SOURCE)!.headers
  const csp = headers.find(h => h.key === 'Content-Security-Policy')!.value
  expect(csp).toContain("script-src 'self'")
  expect(csp).toContain("frame-ancestors 'none'")
  expect(csp).not.toContain('unsafe-eval')
})

test("a space's public functions get their own sandbox policy, not the app's", () => {
  // The app's policy (scripts from 'self') never reaches /api/public/: only the sandbox one does,
  // so it holds whether Vercel keeps its own header or the function's.
  expect(source('/api/public/mail/open/t')).toEqual(['/api/public/(.*)'])
  expect(source('/api/me')).toContain(APP_HEADER_SOURCE)
  const headers = vercel.headers.find(h => h.source === '/api/public/(.*)')!.headers
  expect(headers.find(h => h.key === 'Content-Security-Policy')!.value).toBe(PUBLIC_CSP)
  expect(headers.find(h => h.key === 'X-Content-Type-Options')!.value).toBe('nosniff')
})

test("a draft's frame gets its own policy on Vercel, the one serve.ts sends: a sandbox with no network", () => {
  // Only this rule: the app's would refuse the frame (X-Frame-Options: DENY) and has no sandbox.
  expect(source(FRAME_PATH)).toEqual(['/draft-frame/(.*)'])
  expect(source('/draft-frame/frame.js')).toEqual(['/draft-frame/(.*)'])
  expect(source('/draft-frames')).toEqual([APP_HEADER_SOURCE])
  const headers = vercel.headers.find(h => h.source === '/draft-frame/(.*)')!.headers
  expect(Object.fromEntries(headers.map(h => [h.key, h.value]))).toEqual(FRAME_HEADERS)

  const directives = FRAME_HEADERS['Content-Security-Policy']!.split('; ')
  expect(directives).toContain(`sandbox ${FRAME_SANDBOX}`)
  expect(FRAME_SANDBOX.split(' ')).not.toContain('allow-same-origin')
  for (const allowed of ['allow-top-navigation', 'allow-popups', 'allow-modals', 'allow-downloads']) expect(FRAME_SANDBOX).not.toContain(allowed)
  expect(directives).toContain("default-src 'none'")
  expect(directives).toContain("form-action 'none'")
  expect(directives).toContain("frame-ancestors 'self'")
  // No fetch, socket, frame or worker falls back to anything but 'none', and no image leaves the app.
  for (const name of ['connect-src', 'frame-src', 'child-src', 'worker-src', 'object-src']) expect(directives.some(d => d.startsWith(name))).toBe(false)
  expect(directives.find(d => d.startsWith('img-src'))).toBe("img-src 'self' data: blob:")
})
