import { expect, it } from 'vitest'
import { parseProjectTab, projectTab, quickQuery, recipeExec } from './workbench'

it('selects CMD mode only for a leading > and parses a trailing line jump', () => {
  expect(quickQuery('> just build')).toEqual({ mode: 'command', text: 'just build' })
  expect(quickQuery('src/main.ts:120')).toEqual({ mode: 'file', text: 'src/main.ts', line: 120 })
  expect(quickQuery('a>b')).toMatchObject({ mode: 'file', text: 'a>b' })
})
it('binds code tabs to the exact checkout, path and line without path traversal', () => {
  const target = { project_id: 'p', checkout: '/dev/测试', path: 'src/a#?.ts', line: 9 }
  expect(parseProjectTab(projectTab(target))).toEqual(target)
  expect(projectTab({ ...target, checkout: '/main' })).not.toBe(projectTab(target))
  expect(parseProjectTab(projectTab({ ...target, path: '../outside' }))).toBeNull()
})
it('keeps every recipe argument separate rather than concatenating shell text', () => {
  const argv = ['two words', 'a;b', '$HOME']
  expect(recipeExec('p', '/dev', 'build', argv)).toEqual({
    project_id: 'p',
    checkout: '/dev',
    command: 'just',
    title: 'just build',
    argv: ['build', ...argv],
  })
})
