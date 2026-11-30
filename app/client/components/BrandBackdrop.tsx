// The sign-in and waiting screens' backdrop: the landing page's glass, still, with the card resting
// in its fold. The CSS gradient under it (.tamari-brand-ground) shows first and stays when WebGL
// can't run; the canvas fades in once it has drawn.
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { FRAG, VERT, STILL_TIME, pixelRatio, placeGlass, rgb, spectrum } from '../lib/glass'

const COLORS = ['ground', 'mist', 'sky', 'core', 'deep'] as const

function setup(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true })
  if (!gl) return null
  const program = gl.createProgram()
  for (const [type, source] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) {
    const shader = gl.createShader(type)
    if (!shader) return null
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
  }
  gl.bindAttribLocation(program, 0, 'a')
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null
  gl.useProgram(program)
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  const css = getComputedStyle(document.documentElement)
  for (const name of COLORS) gl.uniform3fv(gl.getUniformLocation(program, `c_${name}`), rgb(css.getPropertyValue(`--brand-${name}`)))
  gl.uniform3fv(gl.getUniformLocation(program, 'u_prism'), spectrum())
  // Seam on, hero field, no tilt, full colour; held at the page's opening moment, folded together.
  gl.uniform4f(gl.getUniformLocation(program, 'u_look'), 1, 1, 0, 1)
  gl.uniform1f(gl.getUniformLocation(program, 'u_time'), STILL_TIME)
  gl.uniform1f(gl.getUniformLocation(program, 'u_part'), 0)
  const at = { size: gl.getUniformLocation(program, 'u_size'), px: gl.getUniformLocation(program, 'u_px'), view: gl.getUniformLocation(program, 'u_view') }
  return { gl, at }
}

export function BrandBackdrop({ children }: { children: ReactNode }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const [drawn, setDrawn] = useState(false)

  useEffect(() => {
    const canvas = canvasRef.current
    const card = cardRef.current?.firstElementChild
    if (!canvas || !card) return
    const glass = setup(canvas)
    if (!glass) return
    const { gl, at } = glass
    let frame = 0
    const draw = () => {
      const box = canvas.getBoundingClientRect()
      if (!box.width || !box.height) return
      const px = pixelRatio(box.width, box.height, devicePixelRatio)
      canvas.width = Math.round(box.width * px)
      canvas.height = Math.round(box.height * px)
      const { x, y, scale } = placeGlass(box, card.getBoundingClientRect(), innerWidth)
      gl.viewport(0, 0, canvas.width, canvas.height)
      gl.uniform2f(at.size, canvas.width / px, canvas.height / px)
      gl.uniform1f(at.px, px)
      gl.uniform4f(at.view, x, y, scale, 1)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      setDrawn(true)
    }
    // Redrawn only when the screen or the card changes size (the card grows once a code is sent).
    const again = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(draw)
    }
    const observer = new ResizeObserver(again)
    observer.observe(canvas)
    observer.observe(card)
    const lost = () => setDrawn(false)
    canvas.addEventListener('webglcontextlost', lost)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      canvas.removeEventListener('webglcontextlost', lost)
    }
  }, [])

  return (
    <div className="tamari-brand-ground relative isolate flex min-h-dvh items-center justify-center overflow-hidden p-4">
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 -z-10 h-full w-full transition-opacity duration-700 ${drawn ? 'opacity-100' : 'opacity-0'}`}
      />
      <div ref={cardRef} className="contents">
        {children}
      </div>
    </div>
  )
}
