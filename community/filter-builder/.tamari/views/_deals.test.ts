import { expect, test } from 'bun:test'
import { DEALS, FIELDS } from './_deals'

test('every filter field is a key on the rows', () => {
  for (const field of FIELDS) expect(field.id in DEALS[0]!).toBe(true)
})

test('every select value in the rows is one of its field options', () => {
  for (const field of FIELDS.filter(f => f.options)) {
    const allowed = field.options!.map(o => o.value)
    for (const deal of DEALS) for (const v of [deal[field.id as keyof typeof deal]].flat()) expect(allowed).toContain(String(v))
  }
})
