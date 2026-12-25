// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  PROJECT_CARD_DEFAULT,
  PROJECT_CARD_MAX,
  PROJECT_CARD_MIN,
  PROJECT_CARD_SIZE_KEY,
  PROJECT_RECENT_KEY,
  TERMINAL_CARD_DEFAULT,
  TERMINAL_CARD_SIZE_KEY,
  clampProjectCardSize,
  readProjectCardSize,
  readRecentProjects,
  readTerminalCardSize,
  recordProjectVisit,
  setProjectCardSize,
  setTerminalCardSize,
  sortProjectsByRecent,
  useProjectListPrefs,
} from './project-list-prefs'

beforeEach(() => {
  localStorage.clear()
  useProjectListPrefs.setState({ recent: {}, cardSize: PROJECT_CARD_DEFAULT })
})

afterEach(() => {
  localStorage.clear()
})

it('persists recent project visits and sorts descending with stable unvisited order', () => {
  const items = [{ project_id: 'a' }, { project_id: 'b' }, { project_id: 'c' }, { project_id: 'd' }]
  recordProjectVisit('c', 100)
  recordProjectVisit('b', 300)
  recordProjectVisit('c', 500)
  expect(readRecentProjects()).toEqual({ c: 500, b: 300 })
  expect(sortProjectsByRecent(items, useProjectListPrefs.getState().recent).map((p) => p.project_id)).toEqual([
    'c',
    'b',
    'a',
    'd',
  ])
})

it('ignores invalid JSON and prototype keys in stored recent visits', () => {
  localStorage.setItem(PROJECT_RECENT_KEY, '{bad')
  expect(readRecentProjects()).toEqual({})
  localStorage.setItem(
    PROJECT_RECENT_KEY,
    '{"__proto__":999,"constructor":999,"ok":123,"neg":-1,"str":"x"}',
  )
  expect(readRecentProjects()).toEqual({ ok: 123 })
})

it('clamps and persists card size within supported bounds', () => {
  expect(clampProjectCardSize(120)).toBe(PROJECT_CARD_MIN)
  expect(clampProjectCardSize(900)).toBe(PROJECT_CARD_MAX)
  expect(clampProjectCardSize(Number.NaN)).toBe(PROJECT_CARD_DEFAULT)
  setProjectCardSize(360)
  expect(localStorage.getItem(PROJECT_CARD_SIZE_KEY)).toBe('360')
  expect(readProjectCardSize()).toBe(360)
  expect(useProjectListPrefs.getState().cardSize).toBe(360)
  expect(readTerminalCardSize()).toBe(TERMINAL_CARD_DEFAULT)
  setTerminalCardSize(380)
  expect(localStorage.getItem(TERMINAL_CARD_SIZE_KEY)).toBe('380')
  expect(readTerminalCardSize()).toBe(380)
  expect(useProjectListPrefs.getState().terminalCardSize).toBe(380)
})
