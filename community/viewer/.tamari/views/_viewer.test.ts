import { describe, expect, test } from 'bun:test'
import { failure, kindOf, MAX_BYTES, refuse, sniff } from './_viewer'

describe('kindOf', () => {
  test('picks the renderer from the extension, in any case', () => {
    expect(kindOf('Plan.DOCX')).toBe('docx')
    expect(kindOf('budget.xlsx')).toBe('xlsx')
    expect(kindOf('macros.xlsm')).toBe('xlsx')
    expect(kindOf('deck.final.pptx')).toBe('pptx')
  })
  test('anything else is not opened', () => {
    for (const name of ['old.doc', 'sheet.csv', 'deck.ppt', 'pptx', 'notes.docx.exe', 'noext']) expect(kindOf(name)).toBeNull()
  })
})

describe('refuse', () => {
  test('a supported file within the cap goes on', () => expect(refuse('a.docx', 10)).toBeNull())
  test('names the supported types for a wrong one', () => expect(refuse('a.pdf', 10)).toContain('.docx'))
  test('an empty file', () => expect(refuse('a.xlsx', 0)).toBe('a.xlsx is empty.'))
  test('says the cap for a big file', () => expect(refuse('a.pptx', MAX_BYTES + 1)).toContain('up to 25 MB'))
})

describe('sniff', () => {
  test('a zip goes on', () => expect(sniff('a.docx', new Uint8Array([0x50, 0x4b, 3, 4]))).toBeNull())
  test('an OLE container is password-protected or old', () =>
    expect(sniff('a.docx', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1]))).toContain('password-protected'))
  test('anything else is damaged', () => expect(sniff('a.docx', new TextEncoder().encode('hello'))).toContain('damaged'))
})

test('failure keeps a short library message and drops a long one', () => {
  expect(failure('a.docx', new Error('Bad zip.'))).toContain('(Bad zip)')
  expect(failure('a.docx', new Error('x'.repeat(500)))).not.toContain('xxx')
})
