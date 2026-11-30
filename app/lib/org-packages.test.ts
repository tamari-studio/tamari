import { afterAll, describe, expect, test } from 'bun:test'
import { lstatSync, mkdirSync, mkdtempSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findOrgPackages, isOrgPackageName, linkOrgPackages, orgPackageNames, packageOf } from './org-packages'

const dirs: string[] = []
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})
const tmp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'org-packages-'))
  dirs.push(dir)
  return dir
}
const pkg = (dir: string, name: unknown) => {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name }))
}

describe('findOrgPackages', () => {
  test('finds <dir>/ and @scope/<dir>/ packages, following links, skipping the rest', () => {
    const root = tmp()
    pkg(join(root, 'campaign-core'), '@acme/campaign-core')
    pkg(join(root, '@acme', 'dto-core'), '@acme/dto-core')
    mkdirSync(join(root, 'notes'))
    writeFileSync(join(root, 'cross.test.ts'), '')
    pkg(join(root, 'node_modules', 'x'), '@x/x')
    const elsewhere = tmp()
    pkg(join(elsewhere, 'linked'), '@acme/linked')
    symlinkSync(join(elsewhere, 'linked'), join(root, 'linked'))
    expect(findOrgPackages(root).map(p => p.name)).toEqual(['@acme/dto-core', '@acme/campaign-core', '@acme/linked'])
  })

  test('a missing folder has none', () => {
    expect(findOrgPackages(join(tmp(), 'nope'))).toEqual([])
  })

  test('refuses an unscoped name and two packages with one name', () => {
    const a = tmp()
    pkg(join(a, 'core'), 'core')
    expect(() => findOrgPackages(a)).toThrow('scoped name')
    const b = tmp()
    pkg(join(b, 'one'), '@acme/core')
    pkg(join(b, 'two'), '@acme/core')
    expect(() => findOrgPackages(b)).toThrow('Two org packages are named @acme/core')
  })
})

test('names and specifiers', () => {
  expect(isOrgPackageName('@miso/dto-core')).toBe(true)
  expect(isOrgPackageName('@Acme/x')).toBe(false)
  expect(isOrgPackageName('@acme/../x')).toBe(false)
  expect(isOrgPackageName('react')).toBe(false)
  expect(packageOf('@miso/dto-core/queries')).toBe('@miso/dto-core')
  expect(packageOf('@miso/dto-core')).toBe('@miso/dto-core')
  expect(packageOf('react')).toBe(null)
})

describe('in a shell root', () => {
  function shell() {
    const root = tmp()
    pkg(join(root, 'org-packages', '@acme', 'campaign-core'), '@acme/campaign-core')
    pkg(join(root, 'org-packages', '@miso', 'dto-core'), '@miso/dto-core')
    pkg(join(root, 'org-packages', '@miso', 'store'), '@miso/store')
    // The shell's own workspace links, as bun install makes them.
    mkdirSync(join(root, 'node_modules', '@miso'), { recursive: true })
    pkg(join(root, 'app', 'vendor', 'dto-core'), '@miso/dto-core')
    symlinkSync('../../app/vendor/dto-core', join(root, 'node_modules', '@miso', 'dto-core'))
    return root
  }

  test('orgPackageNames leaves out what the shell owns', () => {
    expect(orgPackageNames(shell())).toEqual(['@acme/campaign-core', '@miso/dto-core'])
  })

  test("linkOrgPackages links new names and keeps the shell's own links, every run", () => {
    const root = shell()
    for (let run = 0; run < 2; run++) {
      expect(linkOrgPackages(root)).toEqual({ linked: ['@acme/campaign-core'], kept: ['@miso/dto-core'] })
    }
    const link = join(root, 'node_modules', '@acme', 'campaign-core')
    expect(lstatSync(link).isSymbolicLink()).toBe(true)
    expect(realpathSync(link)).toBe(realpathSync(join(root, 'org-packages', '@acme', 'campaign-core')))
    expect(readlinkSync(join(root, 'node_modules', '@miso', 'dto-core'))).toBe('../../app/vendor/dto-core')
  })
})
