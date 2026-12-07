import { describe, expect, test } from 'bun:test'
import type { ShellUpdate } from '../../lib/types'
import { updateProgress } from './shell-update'

const status = (over: Partial<ShellUpdate>): ShellUpdate => ({ current: 'v1.1.0', latest: 'v1.2.0', available: true, canRun: true, running: false, failed: false, download: null, ...over })

describe('update progress', () => {
  test('a server that is restarting, or still running the update, means wait', () => {
    expect(updateProgress('v1.1.0', null)).toBe('waiting')
    expect(updateProgress('v1.1.0', status({ running: true }))).toBe('waiting')
  })

  test('a server on another version is done; the old one after a failed run has failed', () => {
    expect(updateProgress('v1.1.0', status({ current: 'v1.2.0', available: false }))).toBe('done')
    expect(updateProgress('v1.1.0', status({ failed: true }))).toBe('failed')
  })

  test('a restarted server on the old version that knows of no failure keeps waiting', () => {
    expect(updateProgress('v1.1.0', status({}))).toBe('waiting')
  })
})
