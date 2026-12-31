import { useStore } from 'zustand'
import { getLocale } from '@shared/i18n'
import type { CallerState, SessionOriginInfo, WebSession } from '@zennotes/bridge-contract/web-chat'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useSupervisor } from '../supervisor/feed'
import { Glyph } from '../supervisor/Glyph'
import { canSend, resolveCallerState, type SessionChannel } from './channel'
import { openApprovals, openChatSessionAt } from './navigation'

export const CONCLUDE_MEETING_PROMPT = '请总结本次会议讨论结论并调用 conclude_meeting 交付给父单聊。'

function asText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed || undefined
}

export function resolveMeetingUserPresent(session?: WebSession): boolean | undefined {
  if (!session) return undefined
  const withFlag = session as WebSession & { userPresent?: boolean; user_present?: boolean }
  if (typeof withFlag.userPresent === 'boolean') return withFlag.userPresent
  if (typeof withFlag.user_present === 'boolean') return withFlag.user_present
  const ext = session.external_ref
  if (typeof ext?.userPresent === 'boolean') return ext.userPresent
  if (typeof ext?.user_present === 'boolean') return ext.user_present
  const origin = session.origin as
    | (SessionOriginInfo & { userPresent?: boolean; user_present?: boolean })
    | undefined
  if (typeof origin?.userPresent === 'boolean') return origin.userPresent
  if (typeof origin?.user_present === 'boolean') return origin.user_present
  return undefined
}

export interface CallerBannerMeta {
  parentSessionKey?: string
  sourceTitle: string
  callerState: CallerState
}

export function resolveCallerBannerMeta(
  session?: WebSession,
  liveCallerState?: CallerState | null,
): CallerBannerMeta | null {
  if (!session) return null
  const direction = asText(session.origin?.direction)
  const ext = session.external_ref
  const sourceSaveId = asText(session.origin?.source_save_id) || asText(ext?.derived_from_save_id)
  const parentSessionKey =
    asText(ext?.derived_from_session_key) ||
    (direction === 'call_meeting' && sourceSaveId ? `nvim:${sourceSaveId}` : undefined)
  const explicitCallerState = liveCallerState ?? resolveCallerState(ext)
  const isCallMeeting =
    direction === 'call_meeting' ||
    (!!parentSessionKey && explicitCallerState != null) ||
    (!!parentSessionKey && !direction && (session.session_mode === 'meeting' || session.is_group === true))
  if (!isCallMeeting) return null
  const sourceTitle = asText(session.origin?.source_title) || parentSessionKey || '父单聊'
  return {
    parentSessionKey,
    sourceTitle,
    callerState: explicitCallerState ?? 'waiting',
  }
}

export function CallerBanner({
  channel,
  userPresent,
  onFocusVerdict,
}: {
  channel: SessionChannel
  userPresent?: boolean
  onFocusVerdict?: () => boolean
}) {
  useLiveLocale()
  const isEn = getLocale() === 'en-US'
  const view = useStore(channel.state)
  const { overview } = useSupervisor()
  const session = view.session
  const meta = resolveCallerBannerMeta(session, view.callerState)
  if (!session || !meta) return null

  const { parentSessionKey, sourceTitle, callerState } = meta
  const writable = canSend(view)
  const isUserPresent = userPresent ?? resolveMeetingUserPresent(session) ?? writable
  const isIdle = session.execution_state === 'idle' && !view.running
  const showConclude = isUserPresent && writable && callerState === 'waiting' && isIdle

  const toneClass =
    callerState === 'delivered'
      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200'
      : callerState === 'cancelled_by_caller'
        ? 'border-amber-500/40 bg-amber-500/12 text-amber-900 dark:text-amber-200'
        : callerState === 'failed'
          ? 'border-red-500/35 bg-red-500/10 text-red-900 dark:text-red-200'
          : 'border-paper-300 bg-paper-100/95 text-ink-800'

  const statusText =
    callerState === 'delivered'
      ? isEn
        ? `Conclusion delivered to "${sourceTitle}".`
        : `结论已交付至父单聊「${sourceTitle}」。`
      : callerState === 'cancelled_by_caller'
        ? isEn
          ? `Caller "${sourceTitle}" cancelled this call; concluding will archive locally only.`
          : `父单聊「${sourceTitle}」已取消等待，本次结会结论仅在本地归档。`
        : callerState === 'failed'
          ? isEn
            ? `Caller "${sourceTitle}" call ended with failure; this meeting can still archive locally.`
            : `父单聊「${sourceTitle}」调用已失败结束，本会议仍可继续本地归档。`
          : isEn
            ? `Called by "${sourceTitle}". Concluding returns the result to the parent chat.`
            : `来自父单聊「${sourceTitle}」的同步调用，结会后结论将直接返回父单聊。`

  const backLabel =
    callerState === 'delivered'
      ? isEn
        ? 'Return to parent chat'
        : '返回父单聊查看'
      : isEn
        ? 'Return to parent chat'
        : '返回父单聊'

  const handleBack = () => {
    if (!parentSessionKey) return
    openChatSessionAt(parentSessionKey, { title: sourceTitle })
  }

  const handleConclude = () => {
    const leafSaveId = view.info.saveId || session.leaf_save_id
    const pendingCard = overview?.needs_you?.find((card) => {
      if (card.status !== 'pending' || card.kind !== 'meeting_verdict') return false
      const prompt = card.prompt as Record<string, unknown>
      return (
        prompt.session_key === channel.key ||
        prompt.meeting_session_key === channel.key ||
        (!!leafSaveId && prompt.save_id === leafSaveId)
      )
    })
    if (pendingCard) {
      openApprovals(pendingCard.request_id, session.project_id === '__global__')
      return
    }
    if (onFocusVerdict?.()) return
    if (view.waitingFor === 'meeting_verdict' || session.waiting_for === 'meeting_verdict') {
      openApprovals('', session.project_id === '__global__')
      return
    }
    void channel.submit(CONCLUDE_MEETING_PROMPT, [], 'send').catch(channel.report)
  }

  return (
    <section
      className={`zn-chat-width mb-2 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-xs ${toneClass}`}
      role={callerState === 'cancelled_by_caller' ? 'alert' : 'status'}
      data-caller-banner=""
      data-caller-state={callerState}
    >
      <Glyph
        name={
          callerState === 'cancelled_by_caller' || callerState === 'failed'
            ? 'alert-triangle'
            : 'network'
        }
        size={14}
      />
      <span className="min-w-0 flex-1 break-words">{statusText}</span>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        {showConclude && (
          <button
            type="button"
            className="rounded-md bg-accent px-2.5 py-1 font-medium text-paper-50 hover:opacity-90 disabled:opacity-50"
            disabled={view.sending || view.network !== 'online'}
            data-caller-conclude=""
            onClick={handleConclude}
          >
            {isEn ? 'Summarize & deliver' : '总结并结会交付'}
          </button>
        )}
        {parentSessionKey && (
          <button
            type="button"
            className={
              callerState === 'delivered'
                ? 'rounded-md bg-emerald-600 px-2.5 py-1 font-medium text-white hover:opacity-90'
                : 'rounded-md border border-paper-300 bg-paper-50 px-2.5 py-1 font-medium text-ink-800 hover:bg-paper-200'
            }
            data-caller-return=""
            onClick={handleBack}
          >
            {backLabel}
          </button>
        )}
      </div>
    </section>
  )
}
