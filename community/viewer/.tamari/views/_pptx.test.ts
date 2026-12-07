// The slide renderer on a real deck, without a browser (PPTXjs renders to an HTML string too).
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToHtmlString } from '@meshesha/pptxjs'

const deck = new Uint8Array(readFileSync(join(import.meta.dir, '__fixtures__', 'sample.pptx')))

test('renders slide text, a table and a chart', async () => {
  const html = await renderToHtmlString(deck)
  expect(html).toContain('Quarterly review')
  expect(html).toContain('North')
  expect(html).toContain('pptx-chart')
})

test('a javascript: link in a slide is not kept', async () => {
  const html = await renderToHtmlString(deck)
  expect(html).toContain('bad link')
  expect(html.toLowerCase()).not.toContain('javascript:')
})
