// What the viewer accepts, decided before any library sees the bytes. Plain functions so they can be
// tested without a browser.

export type Kind = 'docx' | 'xlsx' | 'pptx'

/** Bigger files are refused: parsing happens in the tab and would freeze it. */
export const MAX_BYTES = 25 * 1024 * 1024

const KINDS: Record<string, Kind> = { docx: 'docx', xlsx: 'xlsx', xlsm: 'xlsx', pptx: 'pptx' }

export const SUPPORTED = 'Word (.docx), Excel (.xlsx) or PowerPoint (.pptx)'

export function kindOf(name: string): Kind | null {
  const ext = name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1]
  return (ext && KINDS[ext]) || null
}

const mb = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`

/** Why a file can't be opened, from its name and size alone; null when it may go on. */
export function refuse(name: string, size: number): string | null {
  if (!kindOf(name)) return `${name} isn't a file this viewer opens. Pick a ${SUPPORTED} file.`
  if (size === 0) return `${name} is empty.`
  if (size > MAX_BYTES) return `${name} is ${mb(size)}. The viewer opens files up to ${mb(MAX_BYTES)}.`
  return null
}

/**
 * Office files are zip archives. A password-protected one (and an old .doc/.xls/.ppt renamed) is
 * an OLE container instead, which no renderer here reads, so say that rather than "corrupt".
 */
export function sniff(name: string, bytes: Uint8Array): string | null {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return null
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    return `${name} is password-protected or saved in an old Office format. Remove the password or save it as .docx, .xlsx or .pptx, then open it again.`
  }
  return `${name} isn't a valid Office file. It may be damaged.`
}

/** One plain line for a renderer's error; library messages can be long or technical. */
export function failure(name: string, err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  const short = message && message.length < 160 && !message.includes('\n') ? ` (${message.replace(/\.$/, '')})` : ''
  return `Couldn't show ${name}${short}. The file may be damaged or use a feature the viewer doesn't support.`
}
