// The public and cron functions of the spaces, found at build time (docs/spaces.md, "Public
// functions" and "Cron functions"):
//
//   .miso/**/<name>.public.ts   every exported function is served without sign-in at
//                               /api/public/<space slug>/<export name>
//   .miso/**/<name>.cron.ts     `export const schedule = '<cron>'` and a default export, run on that
//                               schedule (UTC)
//
// A draft's files are never read here: a draft has no public or cron functions, also not a draft
// copy whose file is unchanged, because nobody signs in to a public call and nobody is behind a cron
// run to have approved it. Read from the syntax tree, never run: the build runs next to the secret key.
import { readFileSync } from 'node:fs'
import { relative } from 'node:path'
import ts from 'typescript'
import { parseCron } from '../lib/cron'
import type { Catalog, CronJob, PublicFunction, SpaceFunctions } from '../lib/types'
import { serverExports } from './plugins'
import { serverFiles } from './space-files'

// Becomes a URL segment as it is.
const NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/

/** `export const schedule = '…'` of a cron file, as written, or null. */
export function cronSchedule(source: string): string | null {
  const sf = ts.createSourceFile('job.ts', source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS)
  for (const statement of sf.statements) {
    if (!ts.isVariableStatement(statement) || !statement.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) continue
    for (const decl of statement.declarationList.declarations) {
      if (!ts.isIdentifier(decl.name) || decl.name.text !== 'schedule' || !decl.initializer) continue
      let init: ts.Expression = decl.initializer
      while (ts.isAsExpression(init) || ts.isSatisfiesExpression(init) || ts.isParenthesizedExpression(init)) init = init.expression
      return ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init) ? init.text : null
    }
  }
  return null
}

/** Throws one message listing every problem, so a space author fixes them in one go. */
export function scanSpaceFunctions(root: string, catalog: Catalog): SpaceFunctions {
  const problems: string[] = []
  const publicFns: PublicFunction[] = []
  const cron: CronJob[] = []
  for (const space of catalog.spaces) {
    if (space.draft) continue
    const seen = new Map<string, string>()
    for (const file of serverFiles(root, space.folder, 'public')) {
      const rel = relative(root, file.path)
      const moduleKey = file.key.slice(space.folder.length + 1)
      for (const name of serverExports(file.path)) {
        if (name === 'default' || !NAME.test(name)) {
          problems.push(`${rel}: export "${name}" can't be a public function: use a named export of letters, digits and _ (it becomes the address).`)
        } else if (seen.has(name)) {
          problems.push(`${rel}: a public function "${name}" is already in ${seen.get(name)}; names are one list per space (/api/public/${space.slug}/${name}).`)
        } else {
          seen.set(name, rel)
          publicFns.push({ folder: space.folder, spaceId: space.id, moduleKey, name })
        }
      }
    }
    for (const file of serverFiles(root, space.folder, 'cron')) {
      const rel = relative(root, file.path)
      const moduleKey = file.key.slice(space.folder.length + 1)
      const source = readFileSync(file.path, 'utf8')
      const schedule = cronSchedule(source)
      if (schedule === null) {
        problems.push(`${rel}: add \`export const schedule = '0 7 * * *'\` (a cron schedule in UTC, written as a plain string).`)
        continue
      }
      try {
        parseCron(schedule)
      } catch (err) {
        problems.push(`${rel}: the schedule ${err instanceof Error ? err.message : String(err)}.`)
        continue
      }
      if (!serverExports(file.path).includes('default')) {
        problems.push(`${rel}: the job is the default export: \`export default async function () { … }\`.`)
        continue
      }
      cron.push({ folder: space.folder, spaceId: space.id, moduleKey, schedule, path: `/api/cron/${space.folder}/${moduleKey}` })
    }
  }
  if (problems.length) throw new Error(`Space functions:\n${problems.map(p => `  ${p}`).join('\n')}`)
  return { public: publicFns, cron }
}
