import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkOrgName, hasConfig, listOrgs, orgHome } from './org'

const folder = (files: string[]) => {
  const dir = mkdtempSync(join(tmpdir(), 'orgs-'))
  for (const f of files) {
    mkdirSync(join(dir, f, '..'), { recursive: true })
    if (!f.endsWith('/')) writeFileSync(join(dir, f), 'name: x\n')
    else mkdirSync(join(dir, f), { recursive: true })
  }
  return dir
}

describe('orgs in one folder', () => {
  test('an empty folder is one new single-org folder', () => {
    expect(listOrgs(folder([]))).toEqual([''])
  })

  test('the single-org layout, old or new, is the org ""', () => {
    expect(listOrgs(folder(['.tamari/tamari.yaml']))).toEqual([''])
    expect(listOrgs(folder(['.miso/spaces/']))).toEqual([''])
  })

  test('named orgs need a tamari.yaml or spaces/; the layout folders never count', () => {
    const dir = folder(['.tamari/globex/tamari.yaml', '.tamari/acme/spaces/', '.tamari/empty/', '.tamari/shell/', '.tamari/vercel/spaces/', '.tamari/Caps/spaces/'])
    expect(listOrgs(dir)).toEqual(['acme', 'globex'])
  })

  test('both layouts in one folder list the single org first', () => {
    expect(listOrgs(folder(['.tamari/spaces/', '.tamari/b/spaces/', '.tamari/a/tamari.yaml']))).toEqual(['', 'a', 'b'])
  })

  test("a named org's home and config sit in .tamari/<org>", () => {
    const dir = folder(['.tamari/globex/miso.yaml'])
    expect(orgHome(dir, 'globex')).toEqual({ dir: join('.tamari', 'globex'), config: join('.tamari', 'globex', 'miso.yaml') })
    expect(hasConfig(dir, 'globex')).toBe(true)
    expect(hasConfig(dir)).toBe(false)
    expect(orgHome(dir, 'new')).toEqual({ dir: join('.tamari', 'new'), config: join('.tamari', 'new', 'tamari.yaml') })
  })

  test('org names from outside are checked', () => {
    expect(checkOrgName('tech-bbq2')).toBe('tech-bbq2')
    for (const bad of ['', '../x', 'a/b', 'A', '-a', 'spaces', 'chats', 'migrations']) expect(() => checkOrgName(bad)).toThrow()
  })
})
