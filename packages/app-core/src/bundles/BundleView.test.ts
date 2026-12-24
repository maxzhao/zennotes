// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { BundleError, type BundleInfo } from '@zennotes/bridge-contract/bundles'
import { BundleView, SandboxHtmlView } from './BundleView'
vi.mock('../lib/navigation-context', () => ({ captureNavigationContext: () => () => true }))
const manifest = 'notes/demo/zenbundle.json',
  sha = '1'.repeat(64)
let host: HTMLDivElement, root: Root, info: BundleInfo
const submit = vi.fn(),
  sign = vi.fn(),
  mark = vi.fn()
const btn = (text: string) =>
  Array.from(host.querySelectorAll('button')).find((el) => el.textContent === text)!
beforeEach(() => {
  vi.clearAllMocks()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const item = { id: 'a', asset: 'test.wav', sha256: sha }
  info = {
    manifest,
    manifestVersion: sha,
    scopeOk: true,
    scopeHash: 'scope',
    bundle: {
      schema: 'zennotes.bundle/v1',
      title: 'Demo',
      entry: 'index.html',
      items: [item],
      review: {
        purpose: 'final',
        label: 'Review',
        decisions: ['approve', 'revise'],
        note_required: ['revise']
      }
    },
    items: [
      { id: 'a', kind: 'audio', review: 'required', manifestSha256: sha, sha256: sha, exists: true }
    ],
    review: {
      v: 1,
      rev: 2,
      scope: null,
      note: '',
      items: {},
      drafts: { a: { marksRev: 3, marks: [] } }
    }
  }
  sign.mockResolvedValue({
    root: '/preview/temporary/',
    url: '/preview/temporary/index.html?v=abc',
    expiresAt: Date.now() + 43200000
  })
  Object.defineProperty(window, 'zen', {
    configurable: true,
    value: {
      getBundleInfo: async () => structuredClone(info),
      getCapabilities: () => ({ supportsBundles: true, supportsBundleReview: true }),
      createBundlePreviewUrl: sign,
      onVaultChange: () => () => {},
      mutateBundleReview: submit,
      mutateBundleMarks: mark
    }
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})
const open = () =>
  act(async () => root.render(createElement(BundleView, { manifest, vaultId: 'v' })))
it.each(['iframe', 'audio'])(
  'starts the healthy preview with the %s content, without a toolbar',
  async (kind) => {
    if (kind === 'audio') delete info.bundle.entry
    await open()
    const main = host.querySelector('section')!
    const media = main.querySelector(kind)!
    expect(main.firstElementChild?.contains(media)).toBe(true)
    expect(main.textContent).not.toContain(info.bundle.title)
    expect(main.textContent).not.toContain('沙箱预览')
    expect(btn('重新载入')).toBeUndefined()
  }
)
it('offers reload on preview failure and removes the banner after recovery', async () => {
  sign.mockRejectedValueOnce(new Error('预览加载失败'))
  await open()
  expect(host.querySelector('[role="status"]')?.textContent).toBe('预览加载失败')
  await act(async () => btn('重新载入').click())
  expect(host.querySelector('iframe')).not.toBeNull()
  expect(host.textContent).not.toContain('预览加载失败')
  expect(btn('重新载入')).toBeUndefined()
})
it('submits the observed review bindings, retains input on marks conflict and keeps the player mounted', async () => {
  submit.mockRejectedValueOnce(new BundleError('conflict', '409', 'marks_changed'))
  await open()
  const frame = host.querySelector('iframe')!
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts allow-downloads')
  expect(frame.referrerPolicy || frame.getAttribute('referrerpolicy')).toBe('no-referrer')
  const note = host.querySelector('textarea')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      note,
      'keep this'
    )
    note.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => btn('需修改').click())
  expect(submit).toHaveBeenCalledWith({
    manifest,
    rev: 2,
    op: 'decide',
    item: 'a',
    note: 'keep this',
    decision: 'revise',
    scopeHash: 'scope',
    expectedAssetHash: sha,
    manifestVersion: sha,
    marksRev: 3
  })
  expect(note.value).toBe('keep this')
  expect(host.textContent).toContain('标注已变化')
  submit.mockImplementationOnce(async () => {
    info.review.rev++
    return { rev: info.review.rev, manifestVersion: sha, review: structuredClone(info.review) }
  })
  await act(async () => btn('通过').click())
  expect(host.querySelector('iframe')).toBe(frame)
  expect(sign).toHaveBeenCalledTimes(1)
})
it('prevents decisions on stale bytes, including keyboard activation', async () => {
  info.items[0].sha256 = '2'.repeat(64)
  await open()
  expect(host.textContent).toContain('清单过期')
  expect(btn('通过').disabled).toBe(true)
  await act(async () =>
    host
      .querySelector('aside')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
  )
  expect(submit).not.toHaveBeenCalled()
})
it('never embeds raw HTML when preview-url refuses a broad scope', async () => {
  sign.mockRejectedValueOnce(new BundleError('scope_too_broad', 'broad'))
  await act(async () => root.render(createElement(SandboxHtmlView, { path: 'notes/index.html' })))
  expect(host.textContent).toContain('预览范围过大')
  expect(host.querySelector('iframe')).toBeNull()
  expect(sign).toHaveBeenCalledWith({ html: 'notes/index.html' })
})
