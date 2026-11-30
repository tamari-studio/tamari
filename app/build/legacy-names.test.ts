// The old names the build still accepts: `.miso/` space folders, `@miso/*` packages, and the
// `miso` runtime module, next to the new `.tamari/`, `@tamari/*` and `tamari`.
import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { APP_ROOT } from '../lib/roots'
import { bareProblem } from './draft-guard'
import { packagesRoot } from './package-guard'
import { rootResolverPlugin, spaceOf } from './plugins'

const dirs: string[] = []
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

test('spaceOf finds the space folder under .tamari and under .miso', () => {
  const at = (dir: string) => join(APP_ROOT, 'workspaces', 'acme', dir, 'views', 'home.tsx')
  expect(spaceOf(at('.tamari'))).toEqual({ folder: 'acme', tamariRel: 'views/home.tsx' })
  expect(spaceOf(at('.miso'))).toEqual({ folder: 'acme', tamariRel: 'views/home.tsx' })
  expect(spaceOf(at('.shots'))).toBeNull()
  expect(spaceOf(join(APP_ROOT, 'app', 'build.ts'))).toBeNull()
})

test('packagesRoot finds a space install under either folder name', () => {
  expect(packagesRoot('/v/acme/.tamari/node_modules/p/i.js')).toBe('/v/acme/.tamari/node_modules')
  expect(packagesRoot('/v/acme/.miso/node_modules/p/i.js')).toBe('/v/acme/.miso/node_modules')
  expect(packagesRoot('/v/acme/other/node_modules/p/i.js')).toBeNull()
})

test('a draft may import the runtime and the shell packages under their new and old names', () => {
  const none = () => false
  for (const spec of ['tamari', 'miso', 'moi', '@tamari/store', '@tamari/caller', '@miso/store', '@miso/dto-core/session']) {
    expect(bareProblem(spec, none)).toBeNull()
  }
  expect(bareProblem('left-pad', none)).toContain('no package of that name')
})

async function bundle(source: string): Promise<{ ok: boolean; text: string; logs: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'legacy-names-'))
  dirs.push(dir)
  const entry = join(dir, 'entry.ts')
  writeFileSync(entry, source)
  const result = await Bun.build({ entrypoints: [entry], target: 'bun', format: 'esm', plugins: [rootResolverPlugin({ target: 'bun' })], throw: false })
  const text = (await Promise.all(result.outputs.map(o => o.text()))).join('\n')
  return { ok: result.success, text, logs: result.logs.map(l => l.message).join('\n') }
}

test('@miso/caller and @tamari/caller are the same package, and so are the other shell packages', async () => {
  const current = await bundle(`import { CALLER_ID_ENV } from '@tamari/caller'\nconsole.log(CALLER_ID_ENV)`)
  const legacy = await bundle(`import { CALLER_ID_ENV } from '@miso/caller'\nconsole.log(CALLER_ID_ENV)`)
  expect(current.logs).toBe('')
  expect(legacy.logs).toBe('')
  expect(current.text).toContain('TAMARI_CALLER_ID')
  expect(legacy.text).toContain('TAMARI_CALLER_ID')
  for (const spec of ['@tamari/store', '@miso/store', '@tamari/dto-core/session', '@miso/dto-core/session', '@miso/dto-core/tier']) {
    const built = await bundle(`import * as m from '${spec}'\nconsole.log(Object.keys(m).length)`)
    expect({ spec, ok: built.ok, logs: built.logs }).toEqual({ spec, ok: true, logs: '' })
  }
})
