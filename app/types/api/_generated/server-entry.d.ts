// What `bun run build` generates at api/_generated/server-entry.js, typed for a
// checkout that hasn't built yet (tsconfig.json's rootDirs). Keep in step with
// buildServer in app/build.ts.
import type { Hono } from 'hono'
export declare function createTamariApp(root?: string): Hono
export declare const createMisoApp: typeof createTamariApp
export declare function startTamariCrons(): { stop: () => void }
export declare const startMisoCrons: typeof startTamariCrons
