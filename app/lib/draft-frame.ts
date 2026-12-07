// The document a draft's view or widget runs in (docs/draft-sandbox.md): a frame the shell opens
// with `sandbox`, so the member's unreviewed code gets an origin of its own, without the viewer's
// session, cookies or storage. The build writes these two files to dist/draft-frame/; serve.ts and
// vercel.json send them with FRAME_HEADERS instead of the app's own policy.
export const FRAME_DIR = 'draft-frame'
export const FRAME_PATH = `/${FRAME_DIR}/frame.html`

// What the shell puts on the <iframe>. No allow-same-origin, ever: that is the whole sandbox.
// allow-forms only so a form's submit event fires; form-action 'none' below stops the submission.
export const FRAME_SANDBOX = 'allow-scripts allow-forms'

// Nothing from the network but the app's own static files (its stylesheet, this loader) and the
// theme's fonts: no fetch, no socket, no frame, no image from another host. The code arrives in a
// message and runs from a blob: address. The `sandbox` directive repeats the attribute, so the
// document is sandboxed even opened at its own address. Not stopped here: WebRTC (Chrome has no
// policy directive for it) and the frame leaving for another address, which the shell's own
// frame-src decides.
export const FRAME_CSP = `sandbox ${FRAME_SANDBOX}; default-src 'none'; script-src 'self' blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' data: blob:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'`

export const FRAME_HEADERS: Record<string, string> = {
  'Content-Security-Policy': FRAME_CSP,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'SAMEORIGIN'
}

export const FRAME_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="robots" content="noindex" />
    <title>Draft</title>
    <script src="/${FRAME_DIR}/frame.js"></script>
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>
`

// Waits for the shell's one `load` message and runs the code in it (client/runtime/draft-frame.tsx
// with the draft's view). The frame's own origin is opaque; its address still names the app, which
// is the only window these messages are for.
export const FRAME_LOADER = `var shell = new URL(location.href).origin
function failed(message) {
  parent.postMessage({ type: 'failed', message: String(message) }, shell)
}
addEventListener('error', function (event) {
  failed(event.message || "The draft's code didn't load.")
}, true)
addEventListener('message', function load(event) {
  if (event.source !== parent || !event.data || event.data.type !== 'load') return
  removeEventListener('message', load)
  window.__tamariDraft = event.data
  var script = document.createElement('script')
  script.src = URL.createObjectURL(new Blob([event.data.code], { type: 'text/javascript' }))
  document.head.appendChild(script)
})
parent.postMessage({ type: 'ready' }, shell)
`
