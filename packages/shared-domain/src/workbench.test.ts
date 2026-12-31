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
  const ranged = { ...target, line: 10, endLine: 20 }
  expect(projectTab(ranged)).toContain('?line=10-20')
  expect(parseProjectTab(projectTab(ranged))).toEqual(ranged)
  expect(parseProjectTab(projectTab(target).replace('?line=9', '?line=20-10'))).toBeNull()
  expect(parseProjectTab(projectTab(target).replace('?line=9', '?line=10-10'))).toBeNull()
  expect(projectTab({ ...target, checkout: '/main' })).not.toBe(projectTab(target))
  expect(() => projectTab({ ...target, path: '../outside' })).toThrow('Forbidden project file path')
  expect(parseProjectTab('zen://project-file/p/%2Fdev%2F%E6%B5%8B%E8%AF%95/..%2Foutside')).toBeNull()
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
