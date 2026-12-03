import { expect, test } from 'bun:test'
import { getLocal, LOCAL_TOKEN_KEY, setLocal, takeLocalToken } from './local'

const storage = (initial: Record<string, string> = {}) => {
  const data = { ...initial }
  return { data, getItem: (key: string) => data[key] ?? null, setItem: (key: string, value: string) => void (data[key] = value) }
}

test('the token in the address is kept and taken out of the address', () => {
  const s = storage()
  expect(takeLocalToken('http://127.0.0.1:13900/ops/board?local_token=abc&q=1#top', s)).toEqual({ token: 'abc', cleaned: '/ops/board?q=1#top' })
  expect(s.data[LOCAL_TOKEN_KEY]).toBe('abc')
  // The next load has no token in its address: the kept one is used, and the address stays.
  expect(takeLocalToken('http://127.0.0.1:13900/ops', s)).toEqual({ token: 'abc', cleaned: null })
  // A new token (the app was restarted) replaces the kept one.
  expect(takeLocalToken('http://127.0.0.1:13900/?local_token=next', s).token).toBe('next')
  expect(s.data[LOCAL_TOKEN_KEY]).toBe('next')
})

test('without a token anywhere there is none, also when storage is blocked', () => {
  expect(takeLocalToken('http://localhost:13380/', storage())).toEqual({ token: null, cleaned: null })
  const blocked = {
    getItem: () => {
      throw new Error('blocked')
    },
    setItem: () => {
      throw new Error('blocked')
    }
  }
  expect(takeLocalToken('http://localhost:13380/', blocked)).toEqual({ token: null, cleaned: null })
  expect(takeLocalToken('http://localhost:13380/?local_token=t', blocked)).toEqual({ token: 't', cleaned: '/' })
})

test('a normal install is never local', () => {
  expect(getLocal()).toEqual({ status: null, asOwner: false })
  setLocal({ status: { database: 'none', step: null, message: null, home: 'local' }, asOwner: true })
  expect(getLocal().asOwner).toBe(true)
  setLocal({ status: null, asOwner: false })
})
