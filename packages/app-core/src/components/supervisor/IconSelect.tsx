import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { dropdownRectForElement, type DropdownRect } from '../../lib/dropdown-placement'

export interface IconSelectOption {
  value: string
  label: string
  hint?: string
  icon?: ReactNode
  disabled?: boolean
}

function nextEnabledIndex(options: readonly IconSelectOption[], start: number, step: 1 | -1) {
  for (let i = start; i >= 0 && i < options.length; i += step) {
    if (!options[i].disabled) return i
  }
  return -1
}

function initialActiveIndex(options: readonly IconSelectOption[], value: string) {
  const current = options.findIndex((option) => option.value === value && !option.disabled)
  return current >= 0 ? current : nextEnabledIndex(options, 0, 1)
}

export function IconSelect({
  label,
  value,
  options,
  onChange,
  placeholder = '',
  placeholderIcon,
  required = false,
  disabled = false,
}: {
  label: string
  value: string
  options: readonly IconSelectOption[]
  onChange: (value: string) => void
  placeholder?: string
  placeholderIcon?: ReactNode
  required?: boolean
  disabled?: boolean
}) {
  const id = useId()
  const labelId = `${id}-label`
  const triggerId = `${id}-trigger`
  const listId = `${id}-list`
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const [rect, setRect] = useState<DropdownRect | null>(null)

  const selected = options.find((option) => option.value === value)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  // Render fixed inside the dialog top layer so modal overflow:auto never clips the menu.
  useLayoutEffect(() => {
    if (!open) return
    const update = () => {
      const el = triggerRef.current
      if (!el) return
      const triggerRect = el.getBoundingClientRect()
      const raw = dropdownRectForElement(el, {
        estHeight: Math.max(options.length, 1) * 36 + 10,
        maxHeight: 320,
        minWidth: triggerRect.width,
      })
      const maxWidth = window.innerWidth > 16 ? window.innerWidth - 16 : raw.width
      const width = raw.width > 0 ? Math.min(raw.width, maxWidth) : 0
      const left =
        window.innerWidth > 16
          ? Math.max(8, Math.min(raw.left, window.innerWidth - width - 8))
          : raw.left
      setRect({ ...raw, left, width })
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [open, options.length])

  const menuStyle: CSSProperties | undefined = rect
    ? {
        position: 'fixed',
        left: rect.left,
        width: rect.width > 0 ? rect.width : undefined,
        maxHeight: rect.maxHeight > 0 ? rect.maxHeight : undefined,
        ...(rect.bottom !== undefined ? { bottom: rect.bottom } : { top: rect.top }),
      }
    : undefined

  useEffect(() => {
    if (!open || activeIndex < 0) return
    menuRef.current?.querySelector<HTMLElement>(`[data-idx="${activeIndex}"]`)?.scrollIntoView?.({
      block: 'nearest',
    })
  }, [open, activeIndex])

  useEffect(() => {
    if (disabled && open) setOpen(false)
  }, [disabled, open])

  const openMenu = () => {
    if (disabled) return
    setActiveIndex(initialActiveIndex(options, value))
    setOpen(true)
  }

  const closeMenu = (restoreFocus = false) => {
    setOpen(false)
    if (restoreFocus) triggerRef.current?.focus()
  }

  const commit = (option: IconSelectOption | undefined) => {
    if (!option || option.disabled) return
    onChange(option.value)
    closeMenu(true)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        openMenu()
      }
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      closeMenu(true)
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      const start = activeIndex >= 0 ? activeIndex + 1 : 0
      const next = nextEnabledIndex(options, start, 1)
      if (next >= 0) setActiveIndex(next)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      const start = activeIndex >= 0 ? activeIndex - 1 : options.length - 1
      const prev = nextEnabledIndex(options, start, -1)
      if (prev >= 0) setActiveIndex(prev)
    } else if (event.key === 'Home') {
      event.preventDefault()
      const first = nextEnabledIndex(options, 0, 1)
      if (first >= 0) setActiveIndex(first)
    } else if (event.key === 'End') {
      event.preventDefault()
      const last = nextEnabledIndex(options, options.length - 1, -1)
      if (last >= 0) setActiveIndex(last)
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      commit(options[activeIndex])
    } else if (event.key === 'Tab') {
      setOpen(false)
    }
  }

  return (
    <div className="sv-field">
      <label id={labelId} htmlFor={triggerId}>
        {label}
      </label>
      <div ref={containerRef} className="sv-select">
        <button
          ref={triggerRef}
          id={triggerId}
          type="button"
          className="sv-select-trigger"
          aria-label={label}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={open && activeIndex >= 0 ? `${listId}-opt-${activeIndex}` : undefined}
          aria-required={required || undefined}
          disabled={disabled}
          onClick={() => (open ? closeMenu(false) : openMenu())}
          onKeyDown={onKeyDown}
        >
          <span className="sv-select-value">
            {selected?.icon ?? placeholderIcon}
            <span className="sv-select-text">{selected ? selected.label : placeholder}</span>
            {selected?.hint && <span className="sv-select-hint">{selected.hint}</span>}
          </span>
          <svg
            aria-hidden="true"
            className="sv-select-chevron"
            width={14}
            height={14}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
        {open && (
          <div
            ref={menuRef}
            id={listId}
            role="listbox"
            aria-labelledby={labelId}
            className="sv-select-menu"
            style={menuStyle}
          >
            {options.map((option, index) => {
              const isSelected = option.value === value
              return (
                <button
                  key={`${option.value}:${index}`}
                  id={`${listId}-opt-${index}`}
                  type="button"
                  role="option"
                  tabIndex={-1}
                  data-idx={index}
                  data-value={option.value}
                  data-active={index === activeIndex ? 'true' : undefined}
                  aria-selected={isSelected}
                  disabled={option.disabled}
                  className="sv-select-option"
                  onMouseEnter={() => {
                    if (!option.disabled) setActiveIndex(index)
                  }}
                  onClick={() => commit(option)}
                >
                  {option.icon}
                  <span className="sv-select-text">{option.label}</span>
                  {option.hint && <span className="sv-select-hint">{option.hint}</span>}
                  {isSelected && (
                    <svg
                      aria-hidden="true"
                      className="sv-select-check"
                      width={14}
                      height={14}
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M20 6 9 17l-5-5" />
                    </svg>
                  )}
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
