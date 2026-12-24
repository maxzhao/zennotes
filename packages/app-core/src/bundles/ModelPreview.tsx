import { useEffect, useRef, useState } from 'react'

export function ModelPreview({ root, src, label }: { root: string; src: string; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const reset = useRef<(() => void) | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'error' | 'unsupported'>('loading')
  const [attempt, retry] = useState(0)

  useEffect(() => {
    const node = canvas.current!
    const controller = new AbortController()
    const { signal } = controller
    const fail = () => {
      if (signal.aborted) return
      controller.abort()
      setState('error')
    }
    setState('loading')
    node.addEventListener('webglcontextlost', fail, { signal })
    void import('./model-viewport')
      .then(async ({ showModel }) => {
        if (signal.aborted) return
        const fit = await showModel(node, root, src, signal)
        if (signal.aborted) return
        reset.current = fit
        setState(fit ? 'ready' : 'unsupported')
      })
      .catch(fail)
    return () => {
      reset.current = null
      controller.abort()
    }
  }, [src, root, attempt])

  return (
    <div className="space-y-2">
      <div className="relative overflow-hidden rounded bg-paper-200">
        <canvas
          key={attempt}
          ref={canvas}
          aria-label={`${label} · 3D 模型`}
          className={
            state === 'ready'
              ? 'block h-[clamp(15rem,55vh,38rem)] w-full cursor-grab active:cursor-grabbing'
              : 'hidden'
          }
        />
        {state !== 'ready' && (
          <div
            role="status"
            className="flex min-h-32 flex-wrap items-center justify-center gap-2 p-4 text-ink-600"
          >
            {state === 'loading'
              ? '正在加载模型…'
              : state === 'unsupported'
                ? '此浏览器未启用 WebGL 2，可下载原文件查看。'
                : '模型或贴图加载失败，可重试或下载原文件。'}
            {state === 'error' && (
              <button
                type="button"
                className="rounded bg-paper-100 px-2 py-1"
                onClick={() => retry((n) => n + 1)}
              >
                重试
              </button>
            )}
          </div>
        )}
      </div>
      {state === 'ready' && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-600">
          <span>拖动旋转 · 滚轮或双指缩放 · 右键或双指平移</span>
          <button
            type="button"
            className="rounded bg-paper-200 px-2 py-1 hover:bg-paper-300"
            onClick={() => reset.current?.()}
          >
            重置视角
          </button>
        </div>
      )}
    </div>
  )
}
