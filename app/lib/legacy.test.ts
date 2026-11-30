import { expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { scanCatalog } from './catalog'
import {
  bothEnv,
  CONFIG_YAML_NAMES,
  getStored,
  headerPair,
  legacyEnvName,
  legacyStorageKey,
  readEnv,
  readHeader,
  RUNTIME_MODULES,
  SPACE_DIR_NAMES,
  SPACE_DIR_PATTERN,
  tamariEnv,
  tamariPackage
} from './legacy'
import { spaceDirName, spaceDirPath, splitSpacePath } from './space-dir'

test('env: TAMARI_ first, the old MISO_ name as the fallback', () => {
  expect(tamariEnv('X', { TAMARI_X: 'new', MISO_X: 'old' })).toBe('new')
  expect(tamariEnv('X', { MISO_X: 'old' })).toBe('old')
  expect(tamariEnv('X', {})).toBeUndefined()
  expect(legacyEnvName('TAMARI_CALLER_ID')).toBe('MISO_CALLER_ID')
  expect(legacyEnvName('SUPABASE_URL')).toBe('SUPABASE_URL')
  expect(readEnv('TAMARI_CALLER_ID', { MISO_CALLER_ID: 'u1' })).toBe('u1')
  expect(readEnv('TAMARI_CALLER_ID', { TAMARI_CALLER_ID: 'u2', MISO_CALLER_ID: 'u1' })).toBe('u2')
  // Empty counts as unset, so a masked value falls through to nothing.
  expect(readEnv('TAMARI_CALLER_ID', { TAMARI_CALLER_ID: '', MISO_CALLER_ID: '' })).toBeUndefined()
  expect(bothEnv('TAMARI_SPACE_ID', 's1')).toEqual({ TAMARI_SPACE_ID: 's1', MISO_SPACE_ID: 's1' })
  expect(bothEnv('TAMARI_SPACE_ID', undefined)).toEqual({ TAMARI_SPACE_ID: undefined, MISO_SPACE_ID: undefined })
})

test('packages: @miso/x is @tamari/x, nothing else changes', () => {
  expect(tamariPackage('@miso/store')).toBe('@tamari/store')
  expect(tamariPackage('@miso/dto-core/session')).toBe('@tamari/dto-core/session')
  expect(tamariPackage('@tamari/caller')).toBe('@tamari/caller')
  expect(tamariPackage('@misoish/x')).toBe('@misoish/x')
  expect(tamariPackage('react')).toBe('react')
})

test('the runtime module has its new name and both old ones', () => {
  expect([...RUNTIME_MODULES]).toEqual(['tamari', 'miso', 'moi'])
})

test('headers: x-tamari-* first, x-miso-* accepted', () => {
  expect(headerPair('space')).toEqual({ current: 'x-tamari-space', legacy: 'x-miso-space' })
  const of = (h: Record<string, string>) => (name: string) => h[name] ?? null
  expect(readHeader(of({ 'x-tamari-space': 'a', 'x-miso-space': 'b' }), 'space')).toBe('a')
  expect(readHeader(of({ 'x-miso-space': 'b' }), 'space')).toBe('b')
  expect(readHeader(of({}), 'space')).toBeUndefined()
})

test('browser storage keys: the old key is read when the new one is empty', () => {
  expect(legacyStorageKey('tamari:last-tab:x')).toBe('miso:last-tab:x')
  expect(legacyStorageKey('tamari.widget-columns.x')).toBe('miso.widget-columns.x')
  const store = (data: Record<string, string>) => ({ getItem: (k: string) => data[k] ?? null })
  expect(getStored(store({ 'miso:tour:u1': '1' }), 'tamari:tour:u1')).toBe('1')
  expect(getStored(store({ 'tamari:tour:u1': '0', 'miso:tour:u1': '1' }), 'tamari:tour:u1')).toBe('0')
  expect(getStored(store({}), 'tamari:tour:u1')).toBeNull()
})

test('the directory names: .tamari and .miso, in a pattern that matches both', () => {
  expect([...SPACE_DIR_NAMES]).toEqual(['.tamari', '.miso'])
  const re = new RegExp(`^${SPACE_DIR_PATTERN}$`)
  expect([re.test('.tamari'), re.test('.miso'), re.test('tamari'), re.test('.other')]).toEqual([true, true, false, false])
  expect([...CONFIG_YAML_NAMES]).toEqual(['tamari.yaml', 'miso.yaml'])
})

const tmp = () => mkdtempSync(join(tmpdir(), 'legacy-'))

test('spaceDirName: .tamari first, .miso when only that exists, .tamari when neither', () => {
  const root = tmp()
  try {
    mkdirSync(join(root, 'old', '.miso'), { recursive: true })
    mkdirSync(join(root, 'new', '.tamari'), { recursive: true })
    mkdirSync(join(root, 'both', '.miso'), { recursive: true })
    mkdirSync(join(root, 'both', '.tamari'), { recursive: true })
    mkdirSync(join(root, 'none'), { recursive: true })
    expect(spaceDirName(join(root, 'old'))).toBe('.miso')
    expect(spaceDirName(join(root, 'new'))).toBe('.tamari')
    expect(spaceDirName(join(root, 'both'))).toBe('.tamari')
    expect(spaceDirName(join(root, 'none'))).toBe('.tamari')
    expect(spaceDirPath(join(root, 'old'))).toBe(join(root, 'old', '.miso'))
    expect(spaceDirPath(join(root, 'none'))).toBe(join(root, 'none', '.tamari'))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('splitSpacePath splits a path inside a space folder under either name', () => {
  expect(splitSpacePath('.tamari/views/a.tsx')).toEqual({ dir: '.tamari', rel: 'views/a.tsx' })
  expect(splitSpacePath('.miso/views/a.tsx')).toEqual({ dir: '.miso', rel: 'views/a.tsx' })
  expect(splitSpacePath('.miso')).toBeNull()
  expect(splitSpacePath('views/a.tsx')).toBeNull()
})

test('the catalog reads a space from .miso/ and from .tamari/, and .tamari/ wins when both are there', () => {
  const root = tmp()
  const view = (title: string) => `export const config = { title: '${title}' } as const\nexport default function V() { return null }\n`
  try {
    writeFileSync(
      join(root, 'spaces.json'),
      JSON.stringify({ spaces: ['old', 'new', 'both'].map(folder => ({ folder, id: folder, slug: folder })) })
    )
    for (const [folder, dir, title] of [
      ['old', '.miso', 'Old layout'],
      ['new', '.tamari', 'New layout'],
      ['both', '.miso', 'Loser'],
      ['both', '.tamari', 'Winner']
    ] as const) {
      mkdirSync(join(root, 'workspaces', folder, dir, 'views'), { recursive: true })
      writeFileSync(join(root, 'workspaces', folder, dir, 'views', 'home.tsx'), view(title))
      writeFileSync(join(root, 'workspaces', folder, dir, '.workspace.json'), JSON.stringify({ name: `${folder} space` }))
    }
    const catalog = scanCatalog(root)
    const byFolder = Object.fromEntries(catalog.applets.map(a => [a.folder, a]))
    expect(byFolder.old).toMatchObject({ title: 'Old layout', file: 'workspaces/old/.miso/views/home.tsx' })
    expect(byFolder.new).toMatchObject({ title: 'New layout', file: 'workspaces/new/.tamari/views/home.tsx' })
    expect(byFolder.both).toMatchObject({ title: 'Winner', file: 'workspaces/both/.tamari/views/home.tsx' })
    expect(catalog.spaces.map(s => s.name)).toEqual(['old space', 'new space', 'both space'])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
