import { expect, test } from 'bun:test'
import { FRAG, PRISM, pixelRatio, placeGlass, rgb, spectrum } from './glass'

test('rgb reads a hex colour as 0 to 1 channels', () => {
  expect(rgb('#ff0000')).toEqual([1, 0, 0])
  expect(rgb(' #f5f6fb ')).toEqual([0xf5 / 255, 0xf6 / 255, 0xfb / 255])
})

test('spectrum puts orange and green between the four prism colours', () => {
  const six = spectrum(PRISM)
  expect(six).toHaveLength(18)
  expect(six.slice(0, 3)).toEqual(rgb(PRISM[0]))
  expect(six.slice(15, 18)).toEqual(rgb(PRISM[3]))
})

test('the fold hangs on the card, smaller on narrow screens', () => {
  const canvas = { left: 0, top: 0, width: 1200, height: 800 }
  const card = { left: 400, top: 300, width: 384, height: 200 }
  expect(placeGlass(canvas, card, 1200)).toEqual({ x: 412, y: 300, scale: 1 })
  const narrow = placeGlass(canvas, card, 400)
  expect(narrow.scale).toBe(0.7)
  expect(narrow.x).toBeCloseTo(400 + 20 + 166 * 0.7)
})

test('pixel ratio is capped at 2 and lower on very large canvases', () => {
  expect(pixelRatio(800, 600, 3)).toBe(2)
  expect(pixelRatio(800, 600, 1)).toBe(1)
  expect(pixelRatio(3000, 2000, 2)).toBeLessThan(1)
})

test('the shader is the page one, with the seam and the scroll uniform', () => {
  expect(FRAG).toContain('uniform vec3 u_prism[6]')
  expect(FRAG).toContain('uniform float u_part')
  expect(FRAG).toContain('gl_FragColor')
})
