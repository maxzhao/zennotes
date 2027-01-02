import { getLocale, t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useCleanup } from './ConfirmCleanupDialog'
import { useHistoryFilters, LoadMoreBar, usePages } from './LoadMoreBar'
import { useEffect, useState } from 'react'
import type {
  ChannelHealth,
  ChannelId,
  DecisionModelOption,
  DecisionProbeResult,
  DecisionProviderOption,
  DecisionSettings,
  Quota,
  QuotaAccount,
  QuotaBucket,
  QuotaCredits,
  QuotaPool,
  StorageTarget,
  TagDefinition,
  TagInput,
  StorageStats,
  SupervisorProject,
  SupervisorDecision,
  TelegramTopic,
} from '@zennotes/bridge-contract/supervisor'
import { confirmApp } from '../../lib/confirm-requests'
import {
  decisionLabel,
  display,
  Empty,
  matches,
  meta,
  Modal,
  openHost,
  projectLabel,
  projectName,
  projectSearchTerms,
  ProjectSelect,
  relativeTime,
  useItems,
  usePlane,
  useResource,
  when,
} from './controls'
import { api, enc, post, refreshOverview, refreshQuota, useRead } from './feed'
import { sessionMembershipChanged } from '../sessions/session-list'
import { tiers } from './Governance'


export function Access({ p }: { p: SupervisorProject }) {
  useLiveLocale()

  const { base, run, busy } = usePlane()
  const [tier, setTier] = useState(p.automation_tier),
    [scope, setScope] = useState(p.worktree_scope)
  const [paths, setPaths] = useState(p.approved_checkouts.map((c) => c.path))
  const dirty =
    tier !== p.automation_tier ||
    scope !== p.worktree_scope ||
    (scope === 'listed' &&
      (paths.length !== p.approved_checkouts.length ||
        p.approved_checkouts.some((c) => !paths.includes(c.path))))
  const submit = async () => {
    if (busy || !dirty) return
    const approved_checkouts = scope === 'listed' ? [...new Set([p.project_root, ...paths])] : undefined
    if (
      !(await confirmApp({
        title: tr('supervisor.changeAuthorizationBoundaries'),
        description: `${projectLabel(p)} · ${tier} · ${scope} · revision ${p.registry_revision}`,
        confirmLabel: tr('supervisor.confirmSave'),
        cancelLabel: tr('sessions.cancel'),
        danger: scope === 'repository',
      }))
    )
      return
    run(async () => {
      await post(`${base}/projects/${enc(p.project_id)}/access`, {
        revision: p.registry_revision,
        automation_tier: tier,
        worktree_scope: scope,
        approved_checkouts,
        confirm: true,
      })
      return tr('supervisor.permissionsUpdated')
    })
  }
  return (
    <form
      className="sv-card"
      aria-label={tr('supervisor.projectPermissions')}
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <h2>{tr('supervisor.permissionsAndSafetyBoundaries')}</h2>
      <div className="sv-row">
        {tiers.map((t) => (
          <label key={t}>
            <input type="radio" name="tier" checked={t === tier} onChange={() => setTier(t)} />
            {t}
          </label>
        ))}
      </div>
      <div className="sv-row">
        {(['repository', 'listed'] as const).map((t) => (
          <label key={t}>
            <input type="radio" name="scope" value={t} checked={t === scope} onChange={() => setScope(t)} />
            {t}
          </label>
        ))}
      </div>
      {scope === 'repository' ? (
        <div className="sv-row">
          <small>{tr('supervisor.discoveredReadOnly')}</small>
          {p.checkouts.map((c) => (
            <code key={c.path} title={c.path}>
              {c.label}
            </code>
          ))}
        </div>
      ) : (
        <>
          <strong>{tr('supervisor.mainRootLocked')} {p.project_root}</strong>
          {p.checkouts
            .filter((c) => !c.is_primary && c.path !== p.project_root)
            .map((c) => (
              <label key={c.path}>
                <input
                  type="checkbox"
                  checked={paths.includes(c.path)}
                  onChange={(e) =>
                    setPaths(e.target.checked ? [...paths, c.path] : paths.filter((path) => path !== c.path))
                  }
                />
                {meta(c.label, c.path)}
              </label>
            ))}
        </>
      )}
      <button disabled={busy || !dirty} className="sv-primary">
        {tr('supervisor.savePermissions')}
      </button>
    </form>
  )
}
interface TopicReconcileResult {
  ok?: boolean
  created_count?: number
  recreated_count?: number
  updated_count?: number
  verified_count?: number
  errors?: Array<{ project_id?: string; name?: string; error?: string; detail?: string } | string>
  error?: string
  detail?: string
  retry_after?: number
}

function formatTopicSyncError(err: {
  error?: string
  detail?: string
  retry_after?: number
  created_count?: number
  recreated_count?: number
}): string {
  if (err.error === 'private_topics_disabled') {
    return err.detail || '请先在 BotFather 为当前 Bot 开启 Threaded Mode (Topics)。'
  }
  if (err.error === 'rate_limited') {
    const done = (err.created_count ?? 0) + (err.recreated_count ?? 0)
    const wait = err.retry_after ? `，请 ${err.retry_after} 秒后再试` : '，请稍后重试'
    return `触发 Telegram 频率限制，已恢复 ${done} 个${wait}。`
  }
  return err.detail || err.error || '同步主题失败'
}

export function Topics({
  displayName,
  notifyEnabled,
  askEnabled,
  lastError,
}: {
  displayName?: string | null
  notifyEnabled?: boolean
  askEnabled?: boolean
  lastError?: string | null
} = {}) {
  useLiveLocale()

  const { base, busy, data, project, filter } = usePlane()
  const [refreshTick, setRefreshTick] = useState(0)
  const [syncing, setSyncing] = useState(false)
  const [syncNotice, setSyncNotice] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null)
  const tg = data.channel_health?.telegram
  const topicRevision = `${refreshTick}:${tg?.bound_topics_count ?? ''}:${data.channel_health?.received_at ?? ''}`
  const topics = useRead<{ items: TelegramTopic[] }>(
    base + '/channels/telegram/topics',
    topicRevision,
  )
  const topicItems = topics.data?.items ?? []
  const bound = topicItems.filter((t) => !project || t.project_id === project.project_id)
  const visible = bound.filter((t) => matches(filter, ...projectSearchTerms(data, t.project_id), t.topic_name))
  const tgDisplayName = displayName !== undefined ? displayName : tg?.display_name
  const tgNotifyEnabled = notifyEnabled !== undefined ? notifyEnabled : tg?.notify_enabled
  const tgAskEnabled = askEnabled !== undefined ? askEnabled : tg?.ask_enabled
  const tgLastError = lastError !== undefined ? lastError : tg?.last_error

  async function syncTopics() {
    if (busy || syncing) return
    setSyncing(true)
    setSyncNotice(null)
    try {
      const response = await fetch(`${base}/channels/telegram/topics/reconcile`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
      let payload: TopicReconcileResult = {}
      try {
        payload = (await response.json()) as TopicReconcileResult
      } catch {
        payload = {}
      }
      if (!response.ok || (payload.ok === false && (payload.error || payload.detail))) {
        setSyncNotice({
          tone: 'warn',
          text: formatTopicSyncError(payload.error || payload.detail ? payload : { detail: `HTTP ${response.status}` }),
        })
        setRefreshTick((n) => n + 1)
        refreshOverview()
        return
      }
      const restored = (payload.created_count ?? 0) + (payload.recreated_count ?? 0)
      const updated = payload.updated_count ?? 0
      const verified = payload.verified_count ?? 0
      const errors = Array.isArray(payload.errors) ? payload.errors : []
      if (errors.length) {
        const errorText = errors
          .map((item) =>
            typeof item === 'string'
              ? item
              : [item.name || item.project_id, item.detail || item.error].filter(Boolean).join('：'),
          )
          .filter(Boolean)
          .join('；')
        setSyncNotice({
          tone: 'warn',
          text: `已同步（新建/恢复 ${restored} 个，更新 ${updated} 个，正常 ${verified} 个），部分失败：${errorText}`,
        })
      } else {
        setSyncNotice({
          tone: 'ok',
          text: `已同步主题（新建/恢复 ${restored} 个，更新 ${updated} 个，正常 ${verified} 个）`,
        })
      }
      setRefreshTick((n) => n + 1)
      refreshOverview()
    } catch (err) {
      setSyncNotice({
        tone: 'warn',
        text: err instanceof Error ? err.message : String(err),
      })
    } finally {
      setSyncing(false)
    }
  }

  return (
    <section className="sv-card">
      <div className="sv-row">
        <h2 className="sv-grow">{tr('supervisor.telegramPrivateTopics')}</h2>
        <button
          type="button"
          disabled={busy || syncing || data.channel_health?.bridge_stale}
          onClick={() => void syncTopics()}
        >
          {syncing ? '同步中…' : '同步主题'}
        </button>
      </div>
      <small>
        {meta(
          tgDisplayName,
          tg?.bot_username,
          tg?.polling_healthy ? tr('supervisor.pollingNormally') : tr('supervisor.onlineUnconfirmed'),
          tg?.last_poll_ok_at && when(tg.last_poll_ok_at),
        )}
      </small>
      <ChannelDisplayNameForm
        channel="telegram"
        label="Telegram 显示名称"
        value={tgDisplayName}
        placeholder={tg?.bot_username || 'Telegram Bot'}
      />
      <ChannelDeliveryToggles
        channel="telegram"
        label="Telegram"
        notifyEnabled={tgNotifyEnabled}
        askEnabled={tgAskEnabled}
      />
      {syncNotice && (
        <p role={syncNotice.tone === 'warn' ? 'alert' : 'status'} className={syncNotice.tone === 'warn' ? 'sv-warn' : undefined}>
          {syncNotice.text}
        </p>
      )}
      {tgLastError && (
        <p role="alert" className="sv-warn">
          Telegram 通道错误：{tgLastError}
        </p>
      )}
      <small>项目主题由后端按项目别名自动创建与同步；手动清理后可点「同步主题」恢复。</small>
      <Empty
        error={topics.error}
        loading={!topics.data}
        empty={!visible.length}
        hint="暂无已同步的项目主题，后端启动或点击「同步主题」后将自动创建。"
      />
      {visible.map((t) => (
        <div className="sv-row" key={t.thread_id}>
          <strong>#{display(t.topic_name)}</strong>
          <span>{projectName(data, t.project_id)}</span>
          {/^https:\/\/t\.me\//i.test(t.deep_link) && (
            <a href={t.deep_link} target="_blank" rel="noopener noreferrer">
              {tr('supervisor.originalTopic')}
            </a>
          )}
        </div>
      ))}
    </section>
  )
}

export function ProjectRouting({ p }: { p: SupervisorProject }) {
  useLiveLocale()

  const { base, busy, run } = usePlane()
  const [editing, edit] = useState<SupervisorProject>()
  const source = editing ?? p
  const rules = source.routing_rules
  // Keep the revision paired with the fields first shown, even across SSE refreshes.
  const lines = (s: FormDataEntryValue | null) =>
    String(s ?? '')
      .split('\n')
      .map((v) => v.trim())
      .filter(Boolean)
  return (
    <form
      key={source.registry_revision}
      className="sv-card"
      onChange={() => edit(source)}
      onSubmit={(e) => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        run(async () => {
          await api(base).updateProjectMeta(p.project_id, {
            responsibility: String(form.get('responsibility')).trim(),
            base_revision: source.registry_revision,
            routing_rules: {
              keywords: lines(form.get('keywords')),
              scope_notes: String(form.get('scope_notes')).trim(),
              exclusions: lines(form.get('exclusions')),
            },
          })
          edit(undefined)
          return tr('supervisor.routingUpdated')
        })
      }}
    >
      <h2>{tr('supervisor.projectRouting')}</h2>
      <label>
        {tr('supervisor.responsibilities')}
        <textarea name="responsibility" defaultValue={source.responsibility} />
      </label>
      <label>
        {tr('supervisor.keywordsOnePerLine')}
        <textarea name="keywords" defaultValue={rules?.keywords?.join('\n')} />
      </label>
      <label>
        {tr('supervisor.scopeDescription')}
        <textarea name="scope_notes" defaultValue={rules?.scope_notes} />
      </label>
      <label>
        {tr('supervisor.exclusionsOnePerLine')}
        <textarea name="exclusions" defaultValue={rules?.exclusions?.join('\n')} />
      </label>
      {source.registry_revision !== p.registry_revision && (
        <small role="alert">{tr('supervisor.projectChangedReloadFirst')}</small>
      )}
      <div className="sv-row">
        <button disabled={busy || !editing || source.registry_revision !== p.registry_revision}>
          {tr('supervisor.saveRouting')}
        </button>
        {editing && (
          <button type="reset" disabled={busy} onClick={() => edit(undefined)}>
            {tr('supervisor.discardAndReload')}
          </button>
        )}
      </div>
    </form>
  )
}
function TagEditor({ tag, close }: { tag?: TagDefinition; close: () => void }) {
  useLiveLocale()

  const { base, project, busy, run } = usePlane()
  const [value, set] = useState<TagInput>(() => ({
    tag_id: tag?.tag_id ?? '',
    name: tag?.name ?? '',
    description: tag?.description ?? '',
    routing_hint: tag?.routing_hint ?? '',
    project_id: tag ? tag.project_id : (project?.project_id ?? null),
    enabled: tag ? !!tag.enabled : true,
  }))
  const { tag_id, ...body } = value
  const invalid = !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(tag_id) || !body.name.trim()
  return (
    <Modal title={tag ? tr('supervisor.editTag') : tr('supervisor.newTag')} close={close}>
      <form
        className="sv-stack"
        onSubmit={(e) => {
          e.preventDefault()
          if (invalid) return
          run(async () => {
            const input = { ...body, name: body.name.trim() }
            if (tag) await api(base).updateTag(tag_id, { ...input, base_revision: tag.revision })
            else await api(base).createTag({ ...input, tag_id })
            close()
            return tr('supervisor.tagSaved')
          })
        }}
      >
        <label>
          {tr('supervisor.tagID')}
          <input
            name="tag_id"
            required
            readOnly={!!tag}
            maxLength={63}
            value={tag_id}
            placeholder={tr('supervisor.startWithLowercaseLetterOrDigitAnd')}
            onChange={(e) => set({ ...value, tag_id: e.target.value })}
          />
        </label>
        <label>
          {tr('supervisor.tagName')}
          <input
            name="name"
            required
            maxLength={64}
            value={value.name}
            onChange={(e) => set({ ...value, name: e.target.value })}
          />
        </label>
        {!project && (
          <ProjectSelect
            label={tr('supervisor.tagScope')}
            emptyLabel={tr('supervisor.globalTags')}
            value={value.project_id ?? ''}
            onChange={(id) => set({ ...value, project_id: id || null })}
          />
        )}
        <label>
          {tr('supervisor.description')}
          <textarea
            maxLength={500}
            value={value.description}
            onChange={(e) => set({ ...value, description: e.target.value })}
          />
        </label>
        <label>
          {tr('supervisor.routingHints')}
          <textarea
            maxLength={500}
            value={value.routing_hint}
            onChange={(e) => set({ ...value, routing_hint: e.target.value })}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={value.enabled}
            onChange={(e) => set({ ...value, enabled: e.target.checked })}
          />{' '}
          {tr('supervisor.enableTag')}
        </label>
        <button className="sv-primary" disabled={busy || invalid}>
          {tr('supervisor.saveTag')}
        </button>
      </form>
    </Modal>
  )
}
function Tags() {
  useLiveLocale()

  const { base, project, data, busy, run, filter } = usePlane()
  const tags = useItems<TagDefinition>('/tags', { project_id: project?.project_id })
  const [editor, edit] = useState<{ tag?: TagDefinition }>()
  const items = tags.items.filter(
    (t) =>
      (!project || !t.project_id || t.project_id === project.project_id) &&
      matches(filter, t.name, t.tag_id, t.description, t.routing_hint),
  )
  async function remove(t: TagDefinition) {
    if (
      !(await confirmApp({
        title: tr('supervisor.deleteTag'),
        description: `${t.name} · ${t.tag_id} · ${projectName(data, t.project_id)}`,
        confirmLabel: tr('supervisor.confirmDeletion'),
        cancelLabel: tr('sessions.cancel'),
        danger: true,
      }))
    )
      return
    run(async () => {
      await api(base).deleteTag(t.tag_id, true)
      return tr('supervisor.tagDeleted')
    })
  }
  return (
    <section className="sv-card">
      <div className="sv-row">
        <h2 className="sv-grow">{tr('supervisor.tagDictionary')}</h2>
        <button disabled={busy} onClick={() => edit({})}>
          {tr('supervisor.newTag')}
        </button>
      </div>
      <Empty loading={!tags.data} error={tags.error} empty={!items.length} hint={tr('supervisor.noTags')} />
      {items.map((t) => (
        <div key={t.tag_id} className="sv-row">
          <div className="sv-grow">
            <strong>{t.name}</strong> <code>{t.tag_id}</code>
            <small>
              {meta(projectName(data, t.project_id), !t.enabled && tr('supervisor.notEnabled'), t.description, t.routing_hint)}
            </small>
          </div>
          {(!project || t.project_id === project.project_id) && (
            <>
              <button disabled={busy} onClick={() => edit({ tag: t })}>
                {tr('supervisor.editTag')}
              </button>
              <button disabled={busy} onClick={() => void remove(t)}>
                {tr('supervisor.deleteTag2')}
              </button>
            </>
          )}
        </div>
      ))}
      {editor && <TagEditor tag={editor.tag} close={() => edit(undefined)} />}
    </section>
  )
}
function Overrule({ decision, close }: { decision: SupervisorDecision; close: () => void }) {
  useLiveLocale()

  const { base, busy, run } = usePlane()
  const [reason, setReason] = useState('')
  const [wake, setWake] = useState(false)
  return (
    <Modal title={tr('supervisor.correctDecision')} close={close}>
      <p>{meta(decision.suite_id, decisionLabel(decision))}</p>
      <p className="sv-warn">{tr('supervisor.correctionsArePermanentAndLogged')}</p>
      <label>
        {tr('supervisor.reason2')}
        <textarea value={reason} required maxLength={4000} onChange={(e) => setReason(e.target.value)} />
      </label>
      <label>
        <input type="checkbox" checked={wake} onChange={(e) => setWake(e.target.checked)} />
        {tr('supervisor.alsoWakeLinkedTask')}
      </label>
      <div className="sv-row">
        <button disabled={busy} onClick={close}>
          {tr('sessions.cancel')}
        </button>
        <button
          className="sv-primary"
          disabled={busy || !reason.trim()}
          onClick={() =>
            run(async () => {
              await post(`${base}/decisions/${enc(decision.id)}/overrule`, {
                reason: reason.trim(),
                wake_mandate: wake,
              })
              close()
              return tr('supervisor.decisionCorrected')
            })
          }
        >
          {tr('supervisor.confirmCorrection')}
        </button>
      </div>
    </Modal>
  )
}
function toEpochMs(value?: number | string | null): number | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null
    return value > 1e12 ? value : value * 1000
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  return null
}
function quotaHint(quota?: Quota): string | undefined {
  return [quota?.last_error_message, quota?.message, quota?.reason].find(
    (message): message is string => !!message && !/^[a-z0-9_]+$/i.test(message),
  )
}
function quotaCachedAtMs(quota?: Quota): number | null {
  if (!quota) return null
  return quota.cached_at_ms ?? toEpochMs(quota.updated_at)
}
function resolveQuotaAccounts(quota: Quota | undefined, fallbackAccountId: string): QuotaAccount[] {
  if (!quota) return []
  if (quota.accounts?.length) return quota.accounts
  if (quota.groups?.length || quota.pools) {
    return [
      {
        account_id: quota.default_account_id ?? fallbackAccountId,
        is_default: true,
        groups: quota.groups ?? [],
        pools: quota.pools,
        plan_type: quota.plan_type,
        credits: quota.credits,
        status: quota.status,
        stale: false,
        last_error_message: quotaHint(quota),
        last_error: quota.last_error,
        updated_at: quota.updated_at,
      },
    ]
  }
  return []
}
function formatQuotaCredits(credits: QuotaCredits | null | undefined, isEn: boolean): string | null {
  if (!credits) return null
  if (credits.unlimited) return isEn ? 'Unlimited' : '无限'
  if (credits.balance != null && String(credits.balance).trim() !== '') return String(credits.balance)
  if (credits.has_credits === false) return isEn ? 'None' : '无'
  return null
}
function quotaPoolLabel(pool: QuotaPool, isEn: boolean): string {
  if (pool === 'gemini') return tr('supervisor.geminiPool')
  if (pool === '3p') return tr('supervisor.claudeGPTThirdPartyPool')
  return isEn ? 'Codex pool' : 'Codex 池'
}
function Bucket({ bucket, window }: { bucket?: QuotaBucket; window: '5h' | 'weekly' }) {
  useLiveLocale()

  const pct =
    bucket?.remaining_percent ?? (bucket?.remaining_fraction != null ? bucket.remaining_fraction * 100 : null)
  const label = window === 'weekly' ? tr('supervisor.week') : '5h'
  const reset = bucket?.reset_at
  return (
    <div>
      {label} {tr('supervisor.remaining')}{' '}
      {pct == null ? '—' : pct > 0 && pct < 0.05 ? '<0.1%' : `${pct.toFixed(pct > 0 && pct < 1 ? 1 : 0)}%`}
      {pct != null && <progress aria-label={tr('supervisor.0Remaining', {0: label})} max={100} value={pct} />}
      <small>{tr('sessions.reset')} {when(toEpochMs(reset))}</small>
    </div>
  )
}
function ProviderQuotaSection({
  title,
  provider,
  quota,
  pools,
  isEn,
  dimmed,
}: {
  title: string
  provider: 'antigravity' | 'codex'
  quota?: Quota
  pools: readonly QuotaPool[]
  isEn: boolean
  dimmed: boolean
}) {
  const hint = quotaHint(quota)
  const accounts = resolveQuotaAccounts(quota, tr('supervisor.defaultAccount'))
  const cachedAt = quotaCachedAtMs(quota)
  if (dimmed) {
    return (
      <details
        className="sv-stack"
        data-quota-provider={provider}
        data-quota-configured="false"
        style={{ opacity: 0.6 }}
      >
        <summary className="sv-row" style={{ cursor: 'pointer' }}>
          <strong>{title}</strong>
          <span className="sv-pill">{isEn ? 'Not configured' : '未配置'}</span>
        </summary>
        <small>{hint || (isEn ? 'This quota provider is not configured on Supervisor.' : '当前 Supervisor 未配置此配额源。')}</small>
      </details>
    )
  }
  return (
    <div className="sv-stack" data-quota-provider={provider} data-quota-configured="true">
      <div className="sv-row">
        <h4 className="sv-grow">{title}</h4>
        {cachedAt != null && (
          <small title={relativeTime(cachedAt)}>{tr('supervisor.cachedAt')} {when(cachedAt)}</small>
        )}
      </div>
      {quota?.stale && !accounts.some((a) => a.stale) && (
        <p className="sv-warn" role="alert">
          {tr('supervisor.showingCachedDataRefreshFailed')}{hint || tr('supervisor.quotaProbeFailed')}
        </p>
      )}
      {!accounts.length && <p>{hint || tr('supervisor.quotaUnavailableTryLater')}</p>}
      {accounts.map((a) => {
        const buckets = a.groups?.flatMap((g) => g.buckets) ?? []
        const planType = a.plan_type ?? quota?.plan_type
        const creditsText = formatQuotaCredits(a.credits ?? quota?.credits, isEn)
        const updatedMs = toEpochMs(a.updated_at)
        return (
          <div className="sv-stack" key={a.account_id}>
            <div className="sv-row">
              <strong>{a.account_id}</strong>
              {(a.is_default || quota?.default_account_id === a.account_id) && (
                <span className="sv-pill">{tr('supervisor.default')}</span>
              )}
              {planType && <span className="sv-pill" data-quota-plan="">{planType}</span>}
              {creditsText && (
                <small data-quota-credits="">
                  {isEn ? 'Credits' : '余额'} {creditsText}
                </small>
              )}
              {updatedMs != null && <small>{tr('supervisor.validSnapshot')} {when(updatedMs)}</small>}
            </div>
            {(a.stale || a.status === 'unavailable') && (
              <p className="sv-warn" role="alert">
                {a.stale ? tr('supervisor.showingCacheRefreshFailed') : tr('supervisor.noQuotaSnapshot')}：
                {a.last_error_message || hint || tr('supervisor.probeFailed')}
              </p>
            )}
            {pools.map((pool) => (
              <div key={pool} className="sv-pool">
                <strong>{quotaPoolLabel(pool, isEn)}</strong>
                {(['5h', 'weekly'] as const).map((window) => (
                  <Bucket
                    key={window}
                    window={window}
                    bucket={
                      a.pools?.[pool]?.[window] ??
                      buckets.find(
                        (b) => b.id === `${pool}-${window}` || (b.pool === pool && b.window === window),
                      )
                    }
                  />
                ))}
              </div>
            ))}
          </div>
        )
      })}
    </div>
  )
}
export function QuotaPanel() {
  useLiveLocale()

  const { base, busy, run, data } = usePlane()
  const isEn = getLocale() === 'en-US'
  const agyQuota = data.agy_quota
  const codexQuota = data.codex_quota
  const timestamps = [quotaCachedAtMs(agyQuota), quotaCachedAtMs(codexQuota)].filter((t): t is number => t != null)
  const cachedAt = timestamps.length ? Math.max(...timestamps) : null
  const [refreshing, setRefreshing] = useState(false)
  return (
    <section className="sv-card">
      <div className="sv-row">
        <h3 className="sv-grow">{isEn ? 'Model Quotas' : '模型配额'}</h3>
        {cachedAt != null && (
          <small title={relativeTime(cachedAt)}>{tr('supervisor.cachedAt')} {when(cachedAt)}</small>
        )}
        <button
          type="button"
          aria-busy={refreshing}
          disabled={busy}
          onClick={() =>
            run(async () => {
              setRefreshing(true)
              try {
                const result = await refreshQuota(base)
                if ('agy_quota' in result || 'codex_quota' in result) {
                  const entries = [
                    result.agy_quota ? { label: 'Antigravity', quota: result.agy_quota } : undefined,
                    result.codex_quota ? { label: 'Codex', quota: result.codex_quota } : undefined,
                  ].filter((item): item is { label: string; quota: Quota } => Boolean(item))
                  const configured = entries.filter((e) => e.quota.reason !== 'quota_not_configured')
                  const failed = configured.filter((e) => e.quota.stale || e.quota.status === 'unavailable')
                  if (configured.length > 0 && failed.length === configured.length) {
                    const first = failed[0].quota
                    throw Error(
                      tr('supervisor.quotaRefreshFailed0', {
                        0: first.last_error_message || first.message || tr('supervisor.quotaProbeFailed'),
                      }),
                    )
                  }
                  if (failed.length > 0) {
                    const summary = failed
                      .map((e) => `${e.label}: ${quotaHint(e.quota) || tr('supervisor.quotaProbeFailed')}`)
                      .join('；')
                    return `${tr('supervisor.quotaRefreshed')}（${summary}）`
                  }
                  return entries.some((e) => e.quota.coalesced)
                    ? tr('supervisor.latestQuotaLoaded')
                    : tr('supervisor.quotaRefreshed')
                }
                if (result.stale || result.status === 'unavailable')
                  throw Error(tr('supervisor.quotaRefreshFailed0', {0: result.last_error_message || result.message || tr('supervisor.quotaProbeFailed')}))
                return result.coalesced ? tr('supervisor.latestQuotaLoaded') : tr('supervisor.quotaRefreshed')
              } finally {
                setRefreshing(false)
              }
            })
          }
        >
          {refreshing ? tr('supervisor.refreshing') : tr('supervisor.refreshNow')}
        </button>
      </div>
      <div className="sv-grid">
        <ProviderQuotaSection
          title="Antigravity / agy"
          provider="antigravity"
          quota={agyQuota}
          pools={['gemini', '3p']}
          isEn={isEn}
          dimmed={agyQuota?.reason === 'quota_not_configured'}
        />
        <ProviderQuotaSection
          title="OpenAI / codex"
          provider="codex"
          quota={codexQuota}
          pools={['codex']}
          isEn={isEn}
          dimmed={!codexQuota || codexQuota.reason === 'quota_not_configured'}
        />
      </div>
    </section>
  )
}
function defaultModelId(provider?: DecisionProviderOption): string {
  if (!provider?.models.length) return ''
  return (provider.models.find((m) => m.default) ?? provider.models[0]).id
}
function formatModelOptionLabel(model: DecisionModelOption): string {
  const parts = [model.label]
  if (model.price_input_per_1m_usd != null)
    parts.push(tr('supervisor.decisionPricePer1m', { 0: String(model.price_input_per_1m_usd) }))
  if (model.zdr_verified) parts.push(tr('supervisor.decisionZdrVerified'))
  return parts.join(' · ')
}
export function DecisionModelPanel() {
  useLiveLocale()

  const { base, busy, run } = usePlane()
  const settings = useResource<DecisionSettings>('/decisions/settings')
  const [savedSettings, setSavedSettings] = useState<DecisionSettings>()
  const [probeState, setProbeState] = useState<DecisionProbeResult | null>(null)
  const [probing, setProbing] = useState(false)
  const current = savedSettings ?? settings.data
  const active = current?.active
  const activeKey = active ? `${active.provider}:${active.model}:${active.zdr}` : ''
  const syncKey = current ? `${current.source}:${activeKey}:${active?.updated_at ?? ''}` : ''
  const [providerId, setProviderId] = useState('')
  const [modelId, setModelId] = useState('')
  const [zdr, setZdr] = useState(true)

  useEffect(() => {
    if (settings.data) setSavedSettings(undefined)
  }, [settings.data])

  useEffect(() => {
    setProbeState(null)
  }, [activeKey])

  useEffect(() => {
    if (!current) return
    setProviderId(current.active.provider)
    setModelId(current.active.model)
    setZdr(current.active.zdr)
  }, [syncKey])

  const providers = current?.providers ?? []
  const selectedProvider = providers.find((p) => p.id === providerId)
  const selectedModels = selectedProvider?.models ?? []
  const selectedModel = selectedModels.find((m) => m.id === modelId) ?? selectedModels[0]
  const missingProviders = providers.filter((p) => !p.key_configured)
  const breaker = probeState?.circuit_breaker ?? current?.circuit_breaker
  const dirty =
    !!active &&
    (providerId !== active.provider ||
      modelId !== active.model ||
      (selectedProvider?.supports_zdr ? zdr !== active.zdr : false))
  const canSave =
    !!selectedProvider &&
    selectedProvider.key_configured &&
    !!selectedModel &&
    dirty &&
    !busy

  function handleProviderChange(nextId: string) {
    setProviderId(nextId)
    const nextProvider = providers.find((p) => p.id === nextId)
    if (!nextProvider) {
      setModelId('')
      return
    }
    if (active && nextId === active.provider) {
      setModelId(active.model)
      setZdr(active.zdr)
    } else {
      setModelId(defaultModelId(nextProvider))
      setZdr(nextProvider.supports_zdr)
    }
  }

  return (
    <section className="sv-card" data-decision-settings="">
      <div className="sv-row">
        <div className="sv-grow">
          <h3>{tr('supervisor.decisionModel')}</h3>
          <small>{tr('supervisor.decisionModelDesc')}</small>
        </div>
        {current && (
          <>
            <span className="sv-pill" data-decision-source={current.source}>
              {current.source === 'kv'
                ? tr('supervisor.decisionSourceKv')
                : tr('supervisor.decisionSourceEnv')}
            </span>
            {breaker && (
              <span
                className="sv-pill"
                data-decision-breaker={breaker.blocking ? 'blocking' : breaker.state}
                style={breaker.blocking ? { color: 'var(--warn)' } : undefined}
              >
                {breaker.blocking
                  ? tr('supervisor.decisionBreakerOpen')
                  : tr('supervisor.decisionBreakerClosed')}
                {breaker.blocking && breaker.cooldown_remaining_s > 0
                  ? ` · ${tr('supervisor.decisionBreakerCooldown', { 0: Math.ceil(breaker.cooldown_remaining_s) })}`
                  : ''}
              </span>
            )}
          </>
        )}
      </div>

      <Empty
        error={settings.error}
        loading={!current && !settings.error}
        empty={!!current && !providers.length}
        hint={tr('supervisor.decisionNoProviders')}
      />

      {current && active && providers.length > 0 && (
        <form
          className="sv-stack"
          onSubmit={(e) => {
            e.preventDefault()
            if (!canSave || !selectedProvider || !selectedModel) return
            run(async () => {
              const res = await api(base).updateDecisionSettings({
                provider: selectedProvider.id,
                model: selectedModel.id,
                ...(selectedProvider.supports_zdr ? { zdr } : {}),
              })
              setSavedSettings(res)
              setProbeState(null)
              return tr('supervisor.decisionSaved', {
                0: res.active.provider,
                1: res.active.model,
              })
            })
          }}
        >
          {!active.key_configured && (
            <p className="sv-warn" role="alert">
              {tr('supervisor.decisionActiveMissingKey')}
            </p>
          )}
          {breaker?.blocking && breaker.reason && (
            <p className="sv-warn" role="alert">
              {meta(
                breaker.reason,
                breaker.status_code != null ? `HTTP ${breaker.status_code}` : null,
                breaker.cooldown_remaining_s > 0
                  ? tr('supervisor.decisionBreakerCooldown', {
                      0: Math.ceil(breaker.cooldown_remaining_s),
                    })
                  : null,
              )}
            </p>
          )}

          <div className="sv-grid">
            <label className="sv-stack">
              <span>{tr('supervisor.decisionProvider')}</span>
              <select
                aria-label={tr('supervisor.decisionProvider')}
                value={providerId}
                disabled={busy}
                onChange={(e) => handleProviderChange(e.target.value)}
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id} disabled={!p.key_configured}>
                    {p.key_configured
                      ? p.label
                      : `${p.label}（${tr('supervisor.decisionKeyMissingHint', { 0: p.key_env_name })}）`}
                  </option>
                ))}
              </select>
            </label>

            {selectedModels.length > 1 ? (
              <label className="sv-stack">
                <span>{tr('supervisor.decisionModelSelect')}</span>
                <select
                  aria-label={tr('supervisor.decisionModelSelect')}
                  value={selectedModel?.id ?? ''}
                  disabled={busy}
                  onChange={(e) => setModelId(e.target.value)}
                >
                  {selectedModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {formatModelOptionLabel(m)}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <div className="sv-stack" data-decision-single-model="">
                <span>{tr('supervisor.decisionModelSelect')}</span>
                <div className="sv-row">
                  <code>{selectedModel?.id || active.model}</code>
                  <small>
                    {meta(
                      selectedModel?.label,
                      tr('supervisor.decisionSingleModel'),
                      selectedModel?.price_input_per_1m_usd != null
                        ? tr('supervisor.decisionPricePer1m', {
                            0: String(selectedModel.price_input_per_1m_usd),
                          })
                        : null,
                    )}
                  </small>
                </div>
              </div>
            )}
          </div>

          {selectedProvider?.supports_zdr && (
            <div className="sv-row">
              <label className="sv-row">
                <input
                  type="checkbox"
                  aria-label={tr('supervisor.decisionZdrLabel')}
                  checked={zdr}
                  disabled={busy}
                  onChange={(e) => setZdr(e.target.checked)}
                />
                <span>{tr('supervisor.decisionZdrLabel')}</span>
              </label>
              {selectedModel && (
                <span className="sv-pill">
                  {selectedModel.zdr_verified
                    ? tr('supervisor.decisionZdrVerified')
                    : tr('supervisor.decisionZdrUnverified')}
                </span>
              )}
            </div>
          )}

          {missingProviders.length > 0 && (
            <small data-decision-missing-keys="">
              {missingProviders
                .map((p) => `${p.label}：${tr('supervisor.decisionKeyMissingHint', { 0: p.key_env_name })}`)
                .join('；')}
            </small>
          )}

          <small>
            {meta(
              tr('supervisor.decisionEnvDefault', {
                0: current.env_default.provider,
                1: current.env_default.model,
              }),
              active.endpoint_host
                ? tr('supervisor.decisionEndpointHost', { 0: active.endpoint_host })
                : null,
              active.updated_at ? when(active.updated_at) : null,
            )}
          </small>

          {probeState && (
            <p
              role={probeState.ok ? 'status' : 'alert'}
              className={probeState.ok ? undefined : 'sv-warn'}
              data-decision-probe-result={probeState.ok ? 'ok' : 'error'}
            >
              {probeState.ok
                ? tr('supervisor.decisionProbeOk', {
                    0: probeState.resolved_model || `${probeState.provider} / ${probeState.model}`,
                    1: probeState.latency_ms ?? '—',
                    2: probeState.input_tokens ?? '—',
                  })
                : tr('supervisor.decisionProbeFailed', {
                    0: meta(
                      probeState.reason,
                      probeState.status_code != null ? `HTTP ${probeState.status_code}` : null,
                    ) || tr('supervisor.probeFailed'),
                  })}
            </p>
          )}

          <div className="sv-row">
            <button type="submit" className="sv-primary" disabled={!canSave}>
              {tr('supervisor.decisionSaveApply')}
            </button>
            <button
              type="button"
              disabled={busy || current.source !== 'kv'}
              onClick={() =>
                run(async () => {
                  const res = await api(base).updateDecisionSettings({ reset_to_env: true })
                  setSavedSettings(res)
                  setProbeState(null)
                  return tr('supervisor.decisionResetDone', {
                    0: res.active.provider,
                    1: res.active.model,
                  })
                })
              }
            >
              {tr('supervisor.decisionResetEnv')}
            </button>
            <button
              type="button"
              aria-busy={probing}
              disabled={busy || probing}
              onClick={() =>
                run(async () => {
                  setProbing(true)
                  setProbeState(null)
                  try {
                    const res = await api(base).probeDecisionSettings()
                    setProbeState(res)
                    if (!res.ok) {
                      throw new Error(
                        tr('supervisor.decisionProbeFailed', {
                          0: meta(
                            res.reason,
                            res.status_code != null ? `HTTP ${res.status_code}` : null,
                          ) || tr('supervisor.probeFailed'),
                        }),
                      )
                    }
                    return tr('supervisor.decisionProbeOk', {
                      0: res.resolved_model || `${res.provider} / ${res.model}`,
                      1: res.latency_ms ?? '—',
                      2: res.input_tokens ?? '—',
                    })
                  } finally {
                    setProbing(false)
                  }
                })
              }
            >
              {probing ? tr('supervisor.decisionProbing') : tr('supervisor.decisionProbe')}
            </button>
          </div>
        </form>
      )}
    </section>
  )
}
function ChannelDisplayNameForm({
  channel,
  label,
  value,
  placeholder,
}: {
  channel: ChannelId
  label: string
  value?: string | null
  placeholder: string
}) {
  const { base, busy, run } = usePlane()
  const saved = value?.trim() ?? ''
  const [draft, setDraft] = useState(saved)
  useEffect(() => {
    setDraft(saved)
  }, [saved])
  const trimmed = draft.trim()
  const dirty = trimmed !== saved
  return (
    <form
      className="sv-stack"
      onSubmit={(e) => {
        e.preventDefault()
        if (busy || !dirty) return
        run(async () => {
          await api(base).updateChannelSettings({
            channel,
            display_name: trimmed || null,
          })
          refreshOverview()
          sessionMembershipChanged()
          return trimmed ? `${label}已保存` : `${label}已恢复默认`
        })
      }}
    >
      <div className="sv-row">
        <label className="sv-grow">
          {label}
          <input
            aria-label={label}
            maxLength={60}
            placeholder={placeholder}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
        </label>
        <button type="submit" disabled={busy || !dirty}>
          保存名称
        </button>
      </div>
      <small>留空保存可恢复默认名称，保存后会话列表与回复目标将同步更新。</small>
    </form>
  )
}
function ChannelDeliveryToggles({
  channel,
  label,
  notifyEnabled,
  askEnabled,
}: {
  channel: ChannelId
  label: string
  notifyEnabled?: boolean
  askEnabled?: boolean
}) {
  const { base, busy, run } = usePlane()
  const notifyOn = notifyEnabled !== false
  const askOn = askEnabled !== false
  const toggle = (field: 'notify_enabled' | 'ask_enabled', next: boolean, fieldLabel: string) => {
    if (busy) return
    run(async () => {
      await api(base).updateChannelSettings({
        channel,
        [field]: next,
      })
      refreshOverview()
      return `${label}${fieldLabel}已${next ? '开启' : '禁用'}`
    })
  }
  return (
    <div className="sv-row" role="group" aria-label={`${label} 投递开关`}>
      <label className="sv-row">
        <input
          type="checkbox"
          aria-label={`${label} 接收通知`}
          checked={notifyOn}
          disabled={busy}
          onChange={(e) => toggle('notify_enabled', e.target.checked, '接收通知')}
        />
        接收通知 (notify)
      </label>
      <label className="sv-row">
        <input
          type="checkbox"
          aria-label={`${label} 接收提问/拍板`}
          checked={askOn}
          disabled={busy}
          onChange={(e) => toggle('ask_enabled', e.target.checked, '接收提问/拍板')}
        />
        接收提问/拍板 (ask)
      </label>
    </div>
  )
}
export function Channels() {
  useLiveLocale()

  const { base, data, busy, run } = usePlane()
  const status = useResource<ChannelHealth>('/channels/status')
  const health = status.data ?? data.channel_health
  const w = health?.wecom
  const tg = health?.telegram
  return (
    <div className="sv-grid sv-wide">
      <Topics
        displayName={tg?.display_name}
        notifyEnabled={tg?.notify_enabled}
        askEnabled={tg?.ask_enabled}
        lastError={tg?.last_error}
      />
      <section className="sv-card">
        <h2>{tr('supervisor.wecomConnection')}</h2>
        <small>
          {tr('supervisor.openwsWorkWeixinQqComHeartbeat')} {when(w?.last_ping_at)}
        </small>
        <ChannelDisplayNameForm
          channel="wecom"
          label="企业微信显示名称"
          value={w?.display_name}
          placeholder="企业微信 Bot"
        />
        <ChannelDeliveryToggles
          channel="wecom"
          label="企业微信"
          notifyEnabled={w?.notify_enabled}
          askEnabled={w?.ask_enabled}
        />
        <p>
          {health?.bridge_stale
            ? tr('supervisor.bridgeHeartbeatExpired')
            : w?.ws_connected
              ? tr('supervisor.connected')
              : tr('supervisor.disconnected')}{' '}
          · {w?.owner_count ?? '—'} {tr('supervisor.owners')}
        </p>
        {status.error && <p role="alert" className="sv-warn">{status.error}</p>}
        {w?.last_error && (
          <p role="alert" className="sv-warn">
            企业微信通道错误：{w.last_error}
          </p>
        )}
        <button
          disabled={busy || health?.bridge_stale || !w?.ws_connected}
          onClick={() =>
            run(async () => {
              await post(base + '/channels/test-receipt', { channel: 'wecom' })
              return tr('supervisor.testReceiptSent')
            })
          }
        >
          {tr('supervisor.sendTestReceipt')}
        </button>
      </section>
    </div>
  )
}
export function DecisionAudit() {
  useLiveLocale()

  const { data, busy, id } = usePlane()
  const quota = data.agy_quota,
    dr = quota?.deep_research,
    b = data.budget
  const [review, setReview] = useState('')
  const [suite, setSuite] = useState(''),
    [overruled, only] = useState(false)
  const history = useHistoryFilters(tr('supervisor.searchDecisions'))
  const decisions = usePages<SupervisorDecision>('/decisions', {
    suite_id: suite,
    overruled_only: overruled ? 'true' : undefined,
    ...history.params,
  })
  const decision = decisions.items.find((d) => d.id === review && !d.overruled_at)
  const audit = decisions.items.slice().sort((a, b) => Number(b.id === id) - Number(a.id === id))
  return (
    <>
      <h2>Google AI Ultra</h2>
      <QuotaPanel />
      <div className="sv-grid">
        <section className="sv-card">
          <h3>{b.active_model || 'gemini-decision-2'}</h3>
          {b.active_provider && <small>{meta(b.active_provider, b.active_zdr ? 'ZDR' : null)}</small>}
          {tr('supervisor.month')}{b.monthly_spend_usd} / ${b.monthly_soft_cap_usd}
          <small>
            {tr('supervisor.today2')}{b.daily_spend_usd} / ${b.daily_soft_cap_usd}
          </small>
        </section>
        <section className="sv-card">
          <h3>Deep Research</h3>
          {dr
            ? tr('supervisor.today01Month23', {0: dr.daily_used, 1: dr.daily_limit, 2: dr.monthly_used, 3: dr.monthly_limit})
            : tr('supervisor.quotaUnavailable')}
        </section>
      </div>
      <Tags />
      <h2>{tr('supervisor.decisiongateFrozenSets')}</h2>
      <div className="sv-grid sv-three">
        {Object.entries(data.suite_thresholds).map(([key, v]) => (
          <div key={key} className="sv-card">
            {key} · {v.toFixed(2)}
            {v >= 0.9 ? (" "+tr('supervisor.tightened')+"") : ''}
          </div>
        ))}
      </div>
      <section className="sv-card">
        <h2>{tr('supervisor.recentDecisions')}</h2>
        {history.controls}
        <div className="sv-row">
          <select value={suite} onChange={(e) => setSuite(e.target.value)} aria-label={tr('supervisor.decisionSets')}>
            <option value="">{tr('supervisor.allSets')}</option>
            {Object.keys(data.suite_thresholds).map((key) => (
              <option key={key}>{key}</option>
            ))}
          </select>
          <label>
            <input type="checkbox" checked={overruled} onChange={(e) => only(e.target.checked)} />
            {tr('supervisor.correctedOnly')}
          </label>
        </div>
        {audit.map((d) => (
          <div key={d.id} className="sv-row">
            <small>{meta(when(d.created_at), d.suite_id)}</small>
            <span className="sv-grow">{decisionLabel(d)}</span>
            {d.overruled_at ? (
              tr('supervisor.corrected')
            ) : (
              <button disabled={busy} onClick={() => setReview(d.id)}>
                {tr('supervisor.correctOverrule')}
              </button>
            )}
          </div>
        ))}
        <Empty empty={!audit.length} loading={!decisions.data} error={decisions.error} />
        <LoadMoreBar page={decisions} />
        {decision && <Overrule decision={decision} close={() => setReview('')} />}
      </section>

    </>
  )
}
const ledgers: Record<string, string> = {
  get chat_thread() { return tr('nav.sessions') },
  get chat_message() { return tr('sessions.message') },
  get approval_card() { return tr('supervisor.approvals2') },
  get mandate() { return tr('supervisor.tickets') },
  get mandate_run() { return tr('supervisor.runs') },
  get cron_job() { return tr('supervisor.schedules') },
  get radar_collector() { return tr('supervisor.sources') },
  get radar_lead() { return tr('supervisor.leads') },
  get memory_proposal() { return tr('supervisor.memoryProposals') },
  get decision_audit() { return tr('supervisor.decisionAudit') },
  get trigger_log() { return tr('supervisor.triggerLogs') },
  get inbound_queue() { return tr('supervisor.inboundQueue') },
}
const counts: Record<string, string> = {
  get total() { return tr('supervisor.total') },
  get active() { return tr('sessions.active') },
  get archived() { return tr('sessions.archived') },
  get pending() { return tr('supervisor.pending') },
  get settled() { return tr('supervisor.processed') },
  get open() { return tr('supervisor.open') },
  get terminal() { return tr('supervisor.finished') },
  get enabled() { return tr('supervisor.enable') },
  get disabled_drafts() { return tr('supervisor.inactiveDrafts') },
  get noise_unarchived() { return tr('supervisor.unarchivedNoise') },
  get older_than_30d() { return tr('supervisor.olderThan30Days') },
  get log_bytes() { return tr('supervisor.logBytes') },
}
const retention = { mandate_run_blobs: 30, radar_lead_archived: 14, chat_thread_archived: 30, trigger_log: 7 }
export function Storage() {
  useLiveLocale()

  const { base, busy, run } = usePlane()
  const [days, setDays] = useState(retention)
  const [full, setFull] = useState(false)
  async function vacuum(stats: StorageStats) {
    const mode = full || stats.auto_vacuum_mode !== 'incremental' ? 'full' : 'incremental'
    if (
      !(await confirmApp({
        title: tr('supervisor.compactToFreeDiskSpace'),
        description:
          mode === 'full'
            ? tr('supervisor.fullVACUUMLocksTheDatabaseAndEnables')
            : tr('supervisor.incrementalVACUUMFreesUnusedPagesAndKeeps'),
        confirmLabel: tr('supervisor.compact'),
        cancelLabel: tr('sessions.cancel'),
      }))
    )
      return
    run(async () => {
      const result = await api(base).vacuum({ mode, confirm: true })
      return tr('supervisor.vacuum0B1B2B', {0: result.before_db_bytes.toLocaleString(), 1: result.after_db_bytes.toLocaleString(), 2: result.reclaimed_bytes.toLocaleString()})
    })
  }
  const stats = useResource<StorageStats>('/storage/stats')
  const cleanup = useCleanup()
  const [age, setAge] = useState('30')
  const s = stats.data
  const risk = tr('supervisor.removingRecentRecordsResetsAdaptiveOverruleThresholds')
  const targets: Record<StorageTarget, string> = {
    decision_audit: age ? tr('supervisor.decisionAuditsOlderThan30Days') : tr('supervisor.allDecisionAudits'),
    mandate_run_blobs: tr('supervisor.largeLogsKeepSummaries'),
    radar_lead_archived: tr('supervisor.archivedUnfiledLeads'),
    chat_thread_archived: tr('supervisor.archivedSessionsIncludingMessages'),
    inbound_queue: tr('supervisor.processedInboundQueue'),
    trigger_log: tr('supervisor.deduplicationLogs'),
    orphan_workers: tr('supervisor.orphanWorkerDirectories'),
  }
  return (
    <section className="sv-card">
      <h2>{tr('supervisor.storageAndHistoryMaintenance')}</h2>
      <Empty error={stats.error} loading empty={!s} />
      {s && (
        <>
          <div className="sv-row">
            {Object.entries({
              数据库: s.db_bytes,
              WAL: s.wal_bytes,
              服务日志: s.log_bytes,
              运行冷日志: s.blob_bytes,
              可回收空闲页: s.freelist_bytes,
              本地冷归档: s.archives_bytes,
            }).map(([name, bytes]) => (
              <strong key={name}>
                {name} {bytes?.toLocaleString() ?? '—'} B
              </strong>
            ))}
          </div>
          {s.vacuum_recommended && <p className="sv-warn">{tr('supervisor.largeDatabaseOrHighFreeSpaceConsider')}</p>}
          <div className="sv-row">
            <small className="sv-grow">
              {tr('supervisor.freePageRatio')} {s.reclaimable_ratio == null ? '—' : `${(100 * s.reclaimable_ratio).toFixed(1)}%`} ·{' '}
              {s.archive_count ?? 0} {tr('supervisor.archives')}
            </small>
            {s.auto_vacuum_mode === 'incremental' && (
              <label>
                <input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} /> {tr('supervisor.fullCompaction')}
              </label>
            )}
            <button disabled={busy || !s.auto_vacuum_mode} onClick={() => void vacuum(s)}>
              {tr('supervisor.compactVACUUM')}
            </button>
          </div>
          <div className="sv-grid">
            {Object.entries(s.tables).map(([key, table]) => (
              <div key={key}>
                <strong>{ledgers[key] || key}</strong>
                <small>
                  {meta(...Object.entries(table).map(([field, n]) => (counts[field] || field) + ' ' + n))}
                </small>
              </div>
            ))}
          </div>
          <p>{tr('supervisor.orphanWorkerDirectories2')}{s.orphan_worker_count}</p>
          {(Object.keys(targets) as StorageTarget[]).map((target) => {
            const key = Object.hasOwn(days, target) ? (target as keyof typeof retention) : undefined
            const min = key === 'trigger_log' ? 7 : key === 'radar_lead_archived' ? 0 : 1
            const older_than_days = key ? days[key] : target === 'decision_audit' && age ? 30 : undefined
            const name = targets[target]
            return (
              <div key={target} className="sv-row">
                {target === 'decision_audit' ? (
                  <>
                    <select aria-label={tr('supervisor.decisionCleanupScope')} value={age} onChange={(e) => setAge(e.target.value)}>
                      <option value="30">{tr('supervisor.decisionAuditsOlderThan30Days')}</option>
                      <option value="">{tr('supervisor.allDecisionAudits')}</option>
                    </select>
                    {!age && <small className="sv-warn">{risk}</small>}
                  </>
                ) : (
                  <span className="sv-grow">{name}</span>
                )}
                {key && (
                  <label className="sv-row">
                    <input
                      type="number"
                      className="sv-age"
                      aria-label={name + tr('supervisor.daysToKeep')}
                      min={min}
                      value={Number.isFinite(days[key]) ? days[key] : ''}
                      onChange={(e) => setDays({ ...days, [key]: e.target.valueAsNumber })}
                    />{' '}
                    {tr('supervisor.daysAgo')}
                  </label>
                )}
                <button
                  disabled={busy || (!!key && (!Number.isSafeInteger(days[key]) || days[key] < min))}
                  aria-label={name + (" "+tr('supervisor.previewAndClear')+"")}
                  onClick={() =>
                    cleanup.open({
                      title: tr('supervisor.previewAndClear2'),
                      scope: meta(tr('nav.global2'), name, key && tr('supervisor.0DaysAgo', {0: older_than_days})),
                      path: '/storage/cleanup',
                      body: { target, older_than_days },
                      note: target === 'decision_audit' && !age ? risk : undefined,
                    })
                  }
                >
                  {tr('supervisor.previewAndClear2')}
                </button>
              </div>
            )
          })}
        </>
      )}
      {cleanup.dialog}
    </section>
  )
}
