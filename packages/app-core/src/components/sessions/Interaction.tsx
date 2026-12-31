import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import type { ChatAsk } from '@zennotes/bridge-contract/web-chat'
import type { SessionChannel } from './channel'
import { AskForm } from './AskForm'
import { askKey, useSettled } from './summary'
export function AskCard({ ask, channel }: { ask: ChatAsk; channel: SessionChannel }) {
  const closed = useSettled((ids) => ids.has(askKey(ask.requestId)))
  if (closed) return null
  return (
    <div className="zn-session-card" data-ask-request={askKey(ask.requestId)} tabIndex={-1}>
      <AskForm
        id={ask.requestId}
        question={ask}
        channel={channel}
        onAnswer={(answer) =>
          channel.answer(
            ask,
            'answers' in answer
              ? JSON.stringify(answer)
              : 'selected' in answer
                ? answer.selected
                : answer.text,
          )
        }
      />
    </div>
  )
}
interface Field {
  id?: string
  name?: string
  label?: string
  required?: boolean
  type?: string
  default?: string | boolean | number
  options?: (string | { label: string; value: string })[]
}
export function ClientForm({ args, channel }: { args: Record<string, unknown>; channel: SessionChannel }) {
  useLiveLocale()

  const fields: Field[] = Array.isArray(args.fields) ? args.fields : []
  return (
    <form
      className="zn-session-card"
      onSubmit={(e) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        const entries = fields.map((f, i) => {
          const id = f.name || f.id || 'field' + i,
            value = form.get(id)
          return [
            id,
            f.type === 'multiselect'
              ? form.getAll(id)
              : f.type === 'checkbox'
                ? form.has(id)
                : f.type === 'number' && value !== ''
                  ? Number(value)
                  : value,
          ]
        })
        channel.finishForm(Object.fromEntries(entries))
      }}
    >
      <h3 className="font-medium">{String(args.title || tr('sessions.form'))}</h3>
      {'description' in args && <p>{String(args.description)}</p>}
      {fields.map((f, i) => {
        const name = f.name || f.id || 'field' + i
        return (
          <label key={name}>
            {f.label || name}
            {f.options?.length ? (
              <select
                name={name}
                multiple={f.type === 'multiselect'}
                defaultValue={f.default == null ? undefined : String(f.default)}
                required={f.required}
              >
                {f.options.map((o, j) => (
                  <option key={j} value={typeof o === 'string' ? o : o.value}>
                    {typeof o === 'string' ? o : o.label}
                  </option>
                ))}
              </select>
            ) : f.type === 'textarea' ? (
              <textarea name={name} required={f.required} defaultValue={String(f.default ?? '')} />
            ) : f.type === 'checkbox' ? (
              <input type="checkbox" name={name} defaultChecked={f.default === true} required={f.required} />
            ) : (
              <input
                name={name}
                required={f.required}
                defaultValue={String(f.default ?? '')}
                type={f.type === 'number' ? 'number' : 'text'}
              />
            )}
          </label>
        )
      })}
      <button className="mr-3" type="button" onClick={() => channel.finishForm()}>
        {tr('sessions.cancel')}
      </button>
      <button className="rounded-md bg-accent px-3 py-1 text-paper-50">{tr('sessions.submit')}</button>
    </form>
  )
}
