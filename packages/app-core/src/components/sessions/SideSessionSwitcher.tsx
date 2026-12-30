import { useRef, useState } from 'react'
import { getLocale, t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { CheckIcon } from '../icons'
import { Glyph } from '../supervisor/Glyph'
import { HoverCard, HoverCardContent } from '../ui/HoverCard'
import { AnchoredPopover } from './AnchoredPopover'
import { SessionIcon, SessionIndicator, WorktreeBadge } from './SessionIndicator'
import type { SideHeaderSessionItem } from './side-header-context'

export function SideSessionSwitcher({
  sessions,
  activeKey,
  onSelect,
}: {
  sessions: SideHeaderSessionItem[]
  activeKey: string
  onSelect: (key: string) => void
}) {
  useLiveLocale()
  const isEn = getLocale() === 'en-US'
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)

  if (sessions.length < 2) return null

  return (
    <>
      <HoverCard
        content={
          open ? null : (
            <HoverCardContent
              title={tr('sessions.dockSession')}
              icon={<Glyph name="chevron-down" size={12} />}
              badge={`${sessions.length}`}
              actionHint={isEn ? 'Click to switch session' : '点击切换停靠会话'}
            />
          )
        }
      >
        <button
          ref={triggerRef}
          type="button"
          data-side-switcher=""
          aria-label={tr('sessions.dockSession')}
          aria-haspopup="menu"
          aria-expanded={open}
          className={`zn-merged-btn zn-merged-chev ${open ? 'zn-merged-btn-active' : ''}`}
          onClick={() => setOpen((prev) => !prev)}
        >
          <Glyph name="chevron-down" size={12} />
        </button>
      </HoverCard>
      <AnchoredPopover
        anchorRef={triggerRef}
        open={open}
        onClose={() => setOpen(false)}
        ariaLabel={tr('sessions.dockSession')}
        width={300}
        maxHeight={340}
        className="flex flex-col overflow-hidden p-1.5"
      >
        <div role="menu" aria-label={tr('sessions.dockSession')} className="flex flex-col gap-0.5 overflow-y-auto">
          {sessions.map((item) => {
            const active = item.key === activeKey
            return (
              <button
                key={item.key}
                type="button"
                role="menuitem"
                data-side-session-option={item.key}
                aria-current={active ? 'true' : undefined}
                onClick={() => {
                  setOpen(false)
                  onSelect(item.key)
                }}
                className={`flex w-full min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors ${
                  active ? 'bg-accent/[0.14] text-accent' : 'text-ink-800 hover:bg-paper-200/80'
                }`}
              >
                <span className="inline-flex shrink-0 items-center text-ink-600">
                  <SessionIcon sessionKey={item.key} />
                </span>
                <span className="min-w-0 flex-1 truncate font-medium">{item.title}</span>
                {item.worktreeBadge && <WorktreeBadge badge={item.worktreeBadge} compact />}
                <SessionIndicator sessionKey={item.key} />
                {active && (
                  <span className="inline-flex shrink-0 text-accent" aria-hidden="true">
                    <CheckIcon width={12} height={12} />
                  </span>
                )}
              </button>
            )
          })}
        </div>
      </AnchoredPopover>
    </>
  )
}
