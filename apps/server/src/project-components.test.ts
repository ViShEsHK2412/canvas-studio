// Plan 17 B5: the repo's components, from Storybook's manifest, its stories or a scan.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Registry } from '@canvas/projects'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { afterAll, beforeEach, expect, it } from 'vitest'
import { ProjectComponents } from './project-components.ts'
import { startServer } from './server.ts'

let dir: string
const dirs: string[] = []
const put = (rel: string, text: string) => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true })
  writeFileSync(join(dir, rel), text)
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'canvas-components-'))
  dirs.push(dir)
})
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})

const BUTTON = `import type { ReactNode } from 'react'

export interface ButtonProps {
  /** Look */
  variant?: 'primary' | 'ghost'
  size: 'sm' | 'md';
  onClick?: () => void
  children: ReactNode
}

export function Button({ variant = 'primary', size, children }: ButtonProps) {
  return <button className={variant + size}>{children}</button>
}
`
const STORY = `import type { Meta, StoryObj } from '@storybook/react'
import { Button } from './Button'

const meta: Meta<typeof Button> = { title: 'Forms/Button', component: Button }
export default meta
export const Primary: StoryObj<typeof Button> = { args: { variant: 'primary' } }
export const Ghost: StoryObj<typeof Button> = { args: { variant: 'ghost' } }
`

it('a repo with Storybook lists its components with paths, props and stories', () => {
  put('.storybook/main.ts', 'export default {}')
  put('src/components/Button/Button.tsx', BUTTON)
  put('src/components/Button/Button.stories.tsx', STORY)
  put('node_modules/lib/Thing.stories.tsx', STORY)
  const list = new ProjectComponents({ root: dir }).current()
  expect(list?.source).toBe('Storybook stories (1 files)')
  expect(list?.components).toEqual([
    {
      name: 'Button',
      path: 'src/components/Button/Button.tsx',
      props: [
        "variant?: 'primary' | 'ghost'",
        "size: 'sm' | 'md'",
        'onClick?: () => void',
        'children: ReactNode',
      ],
      title: 'Forms/Button',
      stories: ['Primary', 'Ghost'],
    },
  ])
})

it("Storybook's built components manifest wins over the stories", () => {
  put('.storybook/main.ts', 'export default {}')
  put('src/components/Button/Button.tsx', BUTTON)
  put('src/components/Button/Button.stories.tsx', STORY)
  put(
    'storybook-static/manifests/components.json',
    JSON.stringify({
      components: {
        'forms-button': {
          id: 'forms-button',
          name: 'Forms/Button',
          path: './src/components/Button/Button.stories.tsx',
          stories: [{ id: 'forms-button--primary', name: 'Primary', snippet: '' }],
          reactDocgen: {
            displayName: 'Button',
            definedInFile: join(dir, 'src/components/Button/Button.tsx'),
            exportName: 'Button',
            props: {
              size: { required: true, tsType: { name: 'union', raw: "'sm' | 'md'" } },
              disabled: { required: false, tsType: { name: 'boolean' } },
            },
          },
        },
      },
    }),
  )
  const list = new ProjectComponents({ root: dir }).current()
  expect(list?.source).toBe('Storybook manifest (storybook-static/manifests/components.json)')
  expect(list?.components).toEqual([
    {
      name: 'Button',
      path: 'src/components/Button/Button.tsx',
      props: ["size: 'sm' | 'md'", 'disabled?: boolean'],
      title: 'Forms/Button',
      stories: ['Primary'],
    },
  ])
})

it('without Storybook, component folders are scanned (React, Vue, Svelte)', () => {
  put('src/components/Button.tsx', BUTTON)
  put('src/components/Button.test.tsx', BUTTON)
  put(
    'src/components/Card.tsx',
    'export const Card = ({ title, children, ...rest }: { title: string; children: any }) => <div {...rest}>{title}{children}</div>\n',
  )
  put(
    'src/ui/Input.tsx',
    `import { forwardRef } from 'react'
type InputProps = { label: string; error?: string }
export const Input = forwardRef<HTMLInputElement, InputProps>((p, ref) => <input ref={ref} />)
`,
  )
  put(
    'src/ui/Badge.vue',
    '<script setup lang="ts">\ndefineProps<{ tone: "info" | "warn" }>()\n</script>\n<template><span/></template>\n',
  )
  put(
    'src/ui/Toggle.svelte',
    '<script>\n  export let checked = false\n</script>\n<input type="checkbox" bind:checked />\n',
  )
  put('src/pages/Home.tsx', 'export function Home() { return <main/> }')
  const list = new ProjectComponents({ root: dir }).current()
  expect(list?.source).toBe('scan of 5 files in component folders')
  expect(list?.components).toEqual([
    {
      name: 'Button',
      path: 'src/components/Button.tsx',
      props: [
        "variant?: 'primary' | 'ghost'",
        "size: 'sm' | 'md'",
        'onClick?: () => void',
        'children: ReactNode',
      ],
    },
    { name: 'Card', path: 'src/components/Card.tsx', props: ['title', 'children'] },
    { name: 'Badge', path: 'src/ui/Badge.vue', props: ['tone: "info" | "warn"'] },
    { name: 'Input', path: 'src/ui/Input.tsx', props: ['label: string', 'error?: string'] },
    { name: 'Toggle', path: 'src/ui/Toggle.svelte', props: ['checked'] },
  ])
})

it('a repo with no components gives nothing', () => {
  put('src/index.ts', 'export const x = 1')
  expect(new ProjectComponents({ root: dir }).current()).toBeUndefined()
})

it('get_workspace lists the repo components, and query narrows them', async () => {
  const root = join(dir, 'shop')
  put('shop/.storybook/main.ts', 'export default {}')
  put('shop/src/components/Button/Button.tsx', BUTTON)
  put('shop/src/components/Button/Button.stories.tsx', STORY)
  const home = join(dir, 'home')
  const oldHome = process.env.CANVAS_HOME
  process.env.CANVAS_HOME = home
  const port = 7600 + Math.floor(Math.random() * 200)
  const id = new Registry(home).ensure(root).id
  const srv = await startServer({
    workspaceDir: join(root, '.canvas'),
    port,
    thumbnails: false,
    project: { id, name: 'shop', root },
  })
  const client = new Client({ name: 'test', version: '1.0.0' })
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)))
    // biome-ignore lint/suspicious/noExplicitAny: JSON bodies
    const ws = async (args: Record<string, unknown> = {}): Promise<any> => {
      const r = await client.callTool({ name: 'get_workspace', arguments: args })
      return JSON.parse((r.content as { text: string }[])[0]?.text ?? '{}')
    }
    const all = await ws()
    expect(all.project.components).toMatchObject({
      source: 'Storybook stories (1 files)',
      count: 1,
      items: [{ name: 'Button', path: 'src/components/Button/Button.tsx', title: 'Forms/Button' }],
    })
    expect(all.project.components.items[0].props).toContain("variant?: 'primary' | 'ghost'")
    expect((await ws({ query: 'card' })).project.components.items).toEqual([])
  } finally {
    await client.close()
    await srv.stop()
    if (oldHome === undefined) delete process.env.CANVAS_HOME
    else process.env.CANVAS_HOME = oldHome
  }
})
