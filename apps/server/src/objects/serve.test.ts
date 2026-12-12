import { injectStub } from '@canvas/runtime'
import { describe, expect, it } from 'vitest'
import { safeRelativePath } from './serve.ts'

describe('safeRelativePath', () => {
  it('maps paths inside the object', () => {
    expect(safeRelativePath('/')).toBe('index.html')
    expect(safeRelativePath('/styles.css')).toBe('styles.css')
    expect(safeRelativePath('/assets/a%20b.svg')).toBe('assets/a b.svg')
    expect(safeRelativePath('/./x//y.js')).toBe('x/y.js')
  })
  it('refuses escapes', () => {
    for (const p of [
      '/../x',
      '/a/../../x',
      '/..%2fx',
      '/a%5cb',
      '/a%00',
      '/C:/x',
      '/a\\b',
      '/%E0%A4%A',
    ]) {
      expect(safeRelativePath(p)).toBeNull()
    }
  })
})

describe('injectStub', () => {
  const tag = '<script>S</script>'
  it('goes right after <head>', () => {
    expect(injectStub('<!doctype html><html><head><title>t</title></head></html>', tag)).toBe(
      '<!doctype html><html><head><script>S</script><title>t</title></head></html>',
    )
  })
  it('falls back to <html>, doctype, or the start', () => {
    expect(injectStub('<html lang="en"><body></body></html>', tag)).toBe(
      '<html lang="en"><script>S</script><body></body></html>',
    )
    expect(injectStub('<!DOCTYPE html><p>x', tag)).toBe('<!DOCTYPE html><script>S</script><p>x')
    expect(injectStub('<p>x</p>', tag)).toBe('<script>S</script><p>x</p>')
  })
  it('does not match <header>', () => {
    expect(injectStub('<header>h</header>', tag)).toBe('<script>S</script><header>h</header>')
  })
})
