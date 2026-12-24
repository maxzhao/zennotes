// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { MediaPlayer } from './AssetPreview'

it('seeks paused thumbnails only, preserving a clean URL and on-demand loading for the full player', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  const host = document.createElement('div')
  const root = createRoot(host)
  const url = '/api/assets/raw?path=sample.mp4'
  try {
    act(() => root.render(createElement(MediaPlayer, { url, video: true, thumbnail: true, compact: true })))
    const video = host.querySelector('video')!
    expect(video.getAttribute('src')).toBe(`${url}#t=0.1`)
    expect(video.preload).toBe('metadata')
    expect(video.muted).toBe(true)
    expect(video.playsInline).toBe(true)
    expect(video.controls).toBe(false)
    Object.defineProperty(video, 'duration', { value: 0.2 })
    video.dispatchEvent(new Event('loadedmetadata'))
    expect(video.currentTime).toBeCloseTo(0.05)
    act(() => root.render(createElement(MediaPlayer, { url, video: true })))
    expect(video.getAttribute('src')).toBe(url)
    expect(video.preload).toBe('none')
    expect(video.controls).toBe(true)
    expect(video.muted).toBe(false)
  } finally {
    act(() => root.unmount())
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
})
