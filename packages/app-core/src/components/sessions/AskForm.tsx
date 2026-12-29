import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useState } from 'react'
import type { AskQuestion, AskAnswer, AskResponse } from '@zennotes/bridge-contract/web-chat'
import { askKey, useSettled } from './summary'
import { verdictLabel } from '../supervisor/NoticeCard'

interface Props {
  id: string
  question: AskQuestion & { questions?: AskQuestion[] }
  verdicts?: string[]
  disabled?: boolean
  onAnswer: (answer: AskResponse) => void | Promise<unknown>
}
export function AskForm({ id, question, verdicts, disabled, onAnswer }: Props) {
  useLiveLocale()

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
      className="flex flex-col gap-2"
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
      {batch && question.message && <p>{question.message}</p>}
      {items.map((q, i) => (
        <fieldset key={q.id || i} disabled={busy} className="flex min-w-0 flex-col gap-1">
          <legend className="font-medium">{q.message}</legend>
          {q.choices?.flat().map((choice) => (
            <label key={choice.value}>
              <input type="radio" name={`choice-${i}`} value={choice.value} /> {choice.label}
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
      ))}
      {problem && <p role="alert">{problem}</p>}
      <button type="submit" disabled={busy} className="sv-primary rounded bg-accent px-3 py-1 text-paper-50">
        {tr('sessions.submitReply')}
      </button>
    </form>
  )
}
