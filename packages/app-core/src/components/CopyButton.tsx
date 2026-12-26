import type { MouseEvent } from 'react'
import { copyItemText } from '../lib/copy-item'
import { CopyIcon } from './icons'

export function CopyButton({
  value,
  label,
  title,
  text,
  className = '',
  iconSize = 12,
  stopPropagation = true,
}: {
  value?: string | null
  label?: string
  title?: string
  text?: string
  className?: string
  iconSize?: number
  stopPropagation?: boolean
}): JSX.Element | null {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  if (!trimmed) return null
  const accessible = title || (label ? `复制${label}：${trimmed}` : `复制：${trimmed}`)
  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    if (stopPropagation) e.stopPropagation()
    copyItemText(trimmed, label)
  }
  return (
    <button
      type="button"
      data-copy-btn=""
      aria-label={accessible}
      title={accessible}
      onClick={handleClick}
      className={
        className ||
        'inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 text-[11px] text-ink-500 hover:bg-paper-200/80 hover:text-ink-900'
      }
    >
      <CopyIcon width={iconSize} height={iconSize} aria-hidden="true" />
      {text && <span>{text}</span>}
    </button>
  )
}
