// Installs every space's own dependencies (workspaces/<space>/.tamari/package.json, or .miso/ in a space from before the rename).
// The hosted build runs this on Vercel so a space that imports a package only it
// depends on builds there too.
//
// It also links the org's packages (org-packages/, which `tamari vercel prepare` fills) into
// node_modules, so editors, tests and the typecheck find them (linkOrgPackages).
//
//   bun scripts/install-spaces.ts
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { readSpacesFile } from '../app/lib/catalog'
import { linkOrgPackages } from '../app/lib/org-packages'
import { APP_ROOT } from '../app/lib/roots'
import { spaceDirPath } from '../app/lib/space-dir'

const ROOT = APP_ROOT
const { spaces } = readSpacesFile(ROOT)

const results = await Promise.all(
  spaces.map(async ({ folder }) => {
    const dir = spaceDirPath(join(ROOT, 'workspaces', folder))
    if (!existsSync(join(dir, 'package.json'))) return `· ${folder}: no package.json`
    const frozen = existsSync(join(dir, 'bun.lock')) ? ['--frozen-lockfile'] : []
    let proc = Bun.spawn(['bun', 'install', ...frozen], { cwd: dir, stdout: 'ignore', stderr: 'pipe' })
    if ((await proc.exited) !== 0 && frozen.length) {
      // A lockfile that drifted from package.json shouldn't block a deploy.
      proc = Bun.spawn(['bun', 'install'], { cwd: dir, stdout: 'ignore', stderr: 'pipe' })
    }
    if ((await proc.exited) !== 0) {
      const error = (await new Response(proc.stderr).text()).trim().split('\n').pop()
      throw new Error(`${folder}: bun install failed — ${error}`)
    }
    return `✓ ${folder}`
  })
)
console.log(results.join('\n'))

const org = linkOrgPackages(ROOT)
if (org.linked.length || org.kept.length) {
  const kept = org.kept.map(name => `${name} (node_modules keeps the shell's copy; spaces get the org's)`)
  console.log(`org packages: ${[...org.linked, ...kept].join(', ')}`)
}
