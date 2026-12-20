import { expect, test } from 'vitest'
import { flipOrder, linkTarget, nearestTo, presentKey, presentSize } from './present.ts'

test('a web page fills the screen; a phone screen or a component keeps its size', () => {
  expect(presentSize({ width: 1440, height: 900 })).toBeNull()
  expect(presentSize({ width: 1024, height: 768 })).toBeNull()
  expect(presentSize({ width: 390, height: 844 })).toEqual({ width: 390, height: 844 })
})

test('F with nothing selected opens the design at the middle, even a big one beside a small one', () => {
  const big = { id: 'big', x: 0, y: 0, width: 4000, height: 3000 }
  const small = { id: 'small', x: 4010, y: 1400, width: 100, height: 100 }
  expect(nearestTo([small, big], { x: 3990, y: 1450 })).toBe('big')
  expect(nearestTo([big, small], { x: 4008, y: 1450 })).toBe('small')
  expect(nearestTo([], { x: 0, y: 0 })).toBeNull()
})

test('flips go row by row, left to right, and a slightly lower design stays in its row', () => {
  const box = (id: string, x: number, y: number) => ({ id, x, y, width: 1440, height: 900 })
  const round = [box('d', 0, 1000), box('c', 3000, 0), box('a', 0, 40), box('b', 1500, 120)]
  expect(flipOrder(round)).toEqual(['a', 'b', 'c', 'd'])
  expect(flipOrder([])).toEqual([])
})

test('a link finds a design by name in its round, the first in canvas order, then by id', () => {
  const round = [
    { id: 'object-1', name: 'Sign in' },
    { id: 'object-2', name: 'My  trips ' },
    { id: 'object-3', name: 'Sign in' },
  ]
  const has = (id: string) => id === 'object-9'
  expect(linkTarget('sign in', round, has)).toBe('object-1')
  expect(linkTarget('My trips', round, has)).toBe('object-2')
  expect(linkTarget('object-9', round, has)).toBe('object-9')
  expect(linkTarget('Refunds', round, has)).toBeNull()
})

test('full-screen keys: plain ones, but never out of the width menu', () => {
  const press = (key: string, more = {}) =>
    presentKey({ key, code: '', target: null, ...more } as unknown as KeyboardEvent)
  const menu = { closest: () => ({}) }
  expect(press('ArrowRight')).toBe('next')
  expect(press('ArrowLeft', { repeat: true })).toBe('previous')
  expect(press('`', { code: 'Backquote' })).toBe('last')
  expect(press('z')).toBe('width')
  expect(press('c')).toBe('comment')
  expect(press('r')).toBe('restart')
  expect(press('l')).toBe('links')
  expect(press('r', { ctrlKey: true })).toBeNull()
  expect(press('c', { ctrlKey: true })).toBeNull()
  expect(press('c', { target: menu })).toBeNull()
  expect(press('F6', { target: menu })).toBe('bar')
  expect(press('ArrowRight', { target: menu })).toBeNull()
  expect(press('z', { ctrlKey: true })).toBeNull()
})
