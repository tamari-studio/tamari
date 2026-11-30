// The product used to be called miso. Everything outside this repo that carries the old name
// (org repos with `.miso/` folders, hosted env vars, pinned external spaces, older shells sending
// `x-miso-*` headers) keeps working: the new name is looked up first, the old one is the fallback.
// Pure and free of node imports, so the browser bundle can use it too. The folder lookups that
// touch the disk are in space-dir.ts.

/** The space folder's code directory, and the name it had before the rename. */
export const SPACE_DIR = '.tamari'
export const LEGACY_SPACE_DIR = '.miso'
export const SPACE_DIR_NAMES: readonly string[] = [SPACE_DIR, LEGACY_SPACE_DIR]
/** A regex fragment that matches either directory name, for building patterns. */
export const SPACE_DIR_PATTERN = '\\.(?:tamari|miso)'

/** The space config file inside the directory, new name first. */
export const CONFIG_YAML_NAMES: readonly string[] = ['tamari.yaml', 'miso.yaml']

/** `TAMARI_<name>`, else the old `MISO_<name>`. `name` is given without the prefix. */
export function tamariEnv(name: string, env: Record<string, string | undefined> = process.env): string | undefined {
  return env[`TAMARI_${name}`] ?? env[`MISO_${name}`]
}

/** `TAMARI_X` as `MISO_X`: the old name of a variable. Names without the new prefix pass through. */
export const legacyEnvName = (name: string): string => name.replace(/^TAMARI_/, 'MISO_')

/** One value under both names, for an env that space code reads (old space code reads `MISO_*`). */
export const bothEnv = (name: string, value: string | undefined): Record<string, string | undefined> => ({ [name]: value, [legacyEnvName(name)]: value })

/** The value of an env name (`TAMARI_X`), else its old name (`MISO_X`). Empty counts as unset. */
export const readEnv = (name: string, env: Record<string, string | undefined> = process.env): string | undefined => env[name] || env[legacyEnvName(name)] || undefined

/** `@miso/store` is `@tamari/store`: the same package under its old name. Other names pass through. */
export function tamariPackage(specifier: string): string {
  return specifier.startsWith('@miso/') || specifier === '@miso' ? `@tamari${specifier.slice('@miso'.length)}` : specifier
}

/** The module names a space imports for its runtime: `tamari`, the old `miso`, and the older `moi`. */
export const RUNTIME_MODULES: readonly string[] = ['tamari', 'miso', 'moi']

/** A request header under its new name, and the old name older shells and clients still send. */
export function headerPair(name: string): { current: string; legacy: string } {
  return { current: `x-tamari-${name}`, legacy: `x-miso-${name}` }
}

/** The value of `x-tamari-<name>`, else `x-miso-<name>`. */
export function readHeader(get: (header: string) => string | null | undefined, name: string): string | undefined {
  const { current, legacy } = headerPair(name)
  return get(current) ?? get(legacy) ?? undefined
}

/** A browser storage key as it was before the rename: `tamari:x` was `miso:x`, `tamari.x` was `miso.x`. */
export const legacyStorageKey = (key: string): string => key.replace(/^tamari(?=[:.])/, 'miso')

/** A stored value under its new key, else under the old one, so what people had saved survives the rename. */
export const getStored = (storage: Pick<Storage, 'getItem'>, key: string): string | null => storage.getItem(key) ?? storage.getItem(legacyStorageKey(key))
