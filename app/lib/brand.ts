// The product's name, in one place (shell UI, server messages, the page title), so a rename is one edit.
// WORDMARK is how the name is drawn as a logo (sidebar, sign-in, the browser tab).
//
// An install shows its own name without a fork: the `APP_NAME` environment variable (plain text, at
// most APP_NAME_MAX characters). The server reads it at start, the build for the page title, and
// the browser gets it from /api/config (main.tsx calls setAppName before the first render). Both
// are `let`, so code that reads them while it renders gets the install's name; read them inside a
// function, not in a module-level constant, which runs before the browser has the config.
export const DEFAULT_APP_NAME = 'Tamari'
export const APP_NAME_MAX = 40

// Plain text on one line: control characters and line breaks dropped, spaces collapsed, cut at
// APP_NAME_MAX. Anything else (empty, not a string) is the default name.
export function parseAppName(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_APP_NAME
  const clean = value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim()
  return Array.from(clean).slice(0, APP_NAME_MAX).join('').trim() || DEFAULT_APP_NAME
}

const fromEnv = parseAppName((globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.APP_NAME)

export let APP_NAME = fromEnv
export let WORDMARK = fromEnv

// The name for the config a build writes into index.html: only one the build's environment sets.
// Without it the inline config leaves the name out rather than baking the default in, so a build
// that didn't get APP_NAME never pins a page to Tamari.
export function inlineAppName(vars: Record<string, string | undefined>): { appName?: string } {
  return vars.APP_NAME?.trim() ? { appName: parseAppName(vars.APP_NAME) } : {}
}

export function setAppName(value: unknown): void {
  APP_NAME = WORDMARK = parseAppName(value)
}

// The name an MCP client keeps this server under (`claude mcp add … <name>`): the app name in
// lower case letters, digits and dashes.
export function mcpServerName(name = APP_NAME): string {
  return (
    name
      .normalize('NFKD')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || DEFAULT_APP_NAME.toLowerCase()
  )
}

// For HTML written by hand (the page title in the build, the start-up error): the name as text.
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`)
}

// The Tamari mark (three stacked forms) on a 24×24 grid, drawn in one colour.
export const MARK_PATHS = [
  'M12.2 1.5H18a3 3 0 0 1 0 6h-8a1 1 0 0 1-1-1V4.7a3.2 3.2 0 0 1 3.2-3.2z',
  'M6 9h10a1 1 0 0 1 1 1v1.8a3.2 3.2 0 0 1-3.2 3.2H6a3 3 0 0 1 0-6z',
  'M10 16.5h8.8a3.2 3.2 0 0 1 3.2 3.2v1.8a1 1 0 0 1-1 1H10a3 3 0 0 1 0-6z'
]

// The browser tab icon: the mark, dark on a light tab bar and white on a dark one.
export const FAVICON = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><style>path{fill:#0f1220}@media (prefers-color-scheme:dark){path{fill:#fff}}</style>${MARK_PATHS.map(d => `<path d="${d}"/>`).join('')}</svg>`
)}`
