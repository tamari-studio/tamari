#!/usr/bin/env bun
// `miso` is the old name of the `tamari` command. It stays so that what already calls it keeps
// working: the `miso` bin, `.miso/vercel/cli/miso.ts` in an org's deploy workflow, a shim that
// looks for cli/miso.ts in an installed shell. Same program, see cli/tamari.ts.
import { run } from './tamari'

await run()
