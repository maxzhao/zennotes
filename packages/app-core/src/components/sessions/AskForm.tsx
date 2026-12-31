import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { InlineMarkdown } from '../../lib/inline-markdown'
import { useId, useState } from 'react'
import type { AskQuestion, AskAnswer, AskResponse } from '@zennotes/bridge-contract/web-chat'
import { assetFromPath, localPath } from './actions'
import type { SessionChannel } from './channel'
import { Media, RichText } from './RichContent'
import { askKey, useSettled } from './summary'
import { verdictLabel } from '../supervisor/NoticeCard'

interface Props {
  id: string
  question: AskQuestion & { questions?: AskQuestion[] }
  channel?: SessionChannel
  verdicts?: string[]
  disabled?: boolean
  onAnswer: (answer: AskResponse) => void | Promise<unknown>
}

export function formatAskMessage(text: string, parseMode?: 'Markdown' | 'HTML'): string {
  if (!text) return ''
  if (parseMode !== 'HTML') return text
  // Match Neovim ask_display.lua: display HTML asks as fenced code blocks instead of raw HTML.
  const longestTickRun = Math.max(3, ...Array.from(text.matchAll(/`+/g), (m) => m[0].length))
  const fence = '`'.repeat(Math.max(4, longestTickRun + 1))
  return `${fence}html\n${text}\n${fence}`
}

function AskPhoto({ photo, channel }: { photo?: string; channel?: SessionChannel }) {
  if (!photo || !photo.trim()) return null
  const trimmed = photo.trim()
  if (channel) {
    try {
      const resolved = localPath(trimmed)
      return <Media channel={channel} asset={assetFromPath(resolved)} />
    } catch {
      /* Remote URLs or non-local paths degrade safely to inline text without auto-loading. */
    }
  }
  return (
    <p className="zn-ask-photo-fallback text-xs text-ink-600">
      图片：<code className="break-all">{trimmed}</code>
    </p>
  )
}

export function AskForm({ id, question, channel, verdicts, disabled, onAnswer }: Props) {
  useLiveLocale()

  const baseId = useId()
  const closed = useSettled((ids) => ids.has(askKey(id)))
  const [sending, setSending] = useState(false)
  const [problem, report] = useState('')
  const [guidance, setGuidance] = useState('')
  if (closed) return null
  const batch = question.mode === 'batch'
  const items = batch ? (question.questions ?? []) : [question]
  const busy = disabled || sending
  async function send(answer: AskResponse) {
    if (busy) return
    setSending(true)
    report('')
    try {
      await onAnswer(answer)
    } catch (e) {
      report(String(e))
    } finally {
      setSending(false)
    }
  }
  if (verdicts)
    return (
      <div className="sv-stack">
        <label>
          {tr('sessions.additionalInstructionsOptional')}
          <textarea value={guidance} maxLength={4000} onChange={(e) => setGuidance(e.target.value)} />
        </label>
        <div className="sv-row">
          {verdicts.length ? (
            verdicts.map((v) => (
              <button
                type="button"
                key={v}
                disabled={busy}
                title={verdictLabel(v)}
                onClick={() => void send({ selected: v, guidance: guidance.trim() })}
              >
                {v}
              </button>
            ))
          ) : (
            <p role="alert">{tr('sessions.noValidDecisionOptionsRefreshToVerify')}</p>
          )}
        </div>
        {problem && <p role="alert">{problem}</p>}
      </div>
    )
  return (
    <form
      className="zn-ask-form flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        const answers: AskAnswer[] = []
        for (const [i, q] of items.entries()) {
          const text = String(data.get(`text-${i}`) || '').trim()
          const selected = data.get(`choice-${i}`)
          if (text) answers.push({ id: q.id, text })
          else if (selected) answers.push({ id: q.id, selected: String(selected) })
          else return report(tr('sessions.pleaseAnswerAllQuestions'))
        }
        if (!answers.length) return report(tr('sessions.missingQuestionsPleaseRefresh'))
        const first = answers[0]
        void send(batch ? { answers } : 'text' in first ? { text: first.text } : { selected: first.selected })
      }}
    >
      {batch && question.message && (
        <div className="zn-ask-overview">
          <RichText text={formatAskMessage(question.message, question.parse_mode)} channel={channel} />
        </div>
      )}
      {!batch && <AskPhoto photo={question.photo} channel={channel} />}
      {items.map((q, i) => {
        const headingId = `${baseId}-q-${i}`
        const parseMode = q.parse_mode ?? question.parse_mode
        return (
          <fieldset
            key={q.id || i}
            disabled={busy}
            aria-labelledby={q.message ? headingId : undefined}
            className="flex min-w-0 flex-col gap-1"
          >
            {q.message && (
              <div id={headingId} className="zn-ask-question font-medium">
                <RichText text={formatAskMessage(q.message, parseMode)} channel={channel} />
              </div>
            )}
            {q.choices?.flat().map((choice) => (
              <label key={choice.value} className="zn-ask-choice flex items-start gap-2">
                <input type="radio" className="mt-1 shrink-0" name={`choice-${i}`} value={choice.value} />
                <span className="min-w-0 flex-1">
                  <InlineMarkdown text={choice.label} interactiveLinks={false} />
                </span>
              </label>
            ))}
            <textarea
              name={`text-${i}`}
              rows={2}
              aria-label={q.message || tr('sessions.reply')}
              className="w-full rounded border border-paper-300 bg-transparent p-2"
              placeholder={q.choices?.length ? tr('sessions.orEnterAnotherAnswer') : tr('sessions.enterAnswer')}
            />
          </fieldset>
        )
      })}
      {problem && <p role="alert">{problem}</p>}
      <button type="submit" disabled={busy} className="sv-primary rounded bg-accent px-3 py-1 text-paper-50">
        {tr('sessions.submitReply')}
      </button>
    </form>
  )
}
