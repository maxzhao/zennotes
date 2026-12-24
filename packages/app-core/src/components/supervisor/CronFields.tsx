import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { MeetingIcon } from '../sessions/SessionIndicator'
import type {
  CronConfig,
  CronInput,
  CronJob,
  CronRuntimeState,
  CronScheduleSpec,
  CronSourceGate,
  CronValidation,
  MeetingPack,
  RadarCollector,
  SupervisorProject,
  TagDefinition,
} from '@zennotes/bridge-contract/supervisor'
import { Empty, ProjectSelect, RoleSelect, useItems, usePlane, when } from './controls'
import { IconSelect, type IconSelectOption } from './IconSelect'
import { LoadMoreBar, usePages } from './LoadMoreBar'

export type EditorDraft = CronInput &
  Required<Pick<CronConfig, 'schedule_spec' | 'source_gate' | 'idle_policy' | 'target_spec'>>

// Supply the nested editor state for legacy five-field jobs and generated drafts.
export function editorDraft(input: CronInput): EditorDraft {
  const spec: CronScheduleSpec = {
    trigger_kind: 'cron',
    cron_expr: input.schedule_expr,
    calendar_filter: 'any',
    window_unit: 'day',
    window_quota: 1,
    min_interval_sec: 3600,
    catchup_policy: 'coalesce_once',
    misfire_grace_sec: 86400,
    quota_count_mode: 'attempted',
    ...input.schedule_spec,
  }
  const gate = input.source_gate
  const target = input.target_spec ?? { session_kind: 'single_role', role_id: input.role }
  return {
    ...input,
    schedule_expr: spec.cron_expr || input.schedule_expr,
    schedule_spec: spec,
    role: target.session_kind === 'single_role' ? target.role_id : input.role,
    target_spec: target,
    idle_policy: { require_idle: false, idle_grace_sec: 60, ...input.idle_policy },
    source_gate: {
      enabled: false,
      combinator: 'any',
      min_match: 1,
      debounce_sec: 300,
      ...gate,
      selector: { ...gate?.selector },
      predicate: { min_new_items: 1, ...gate?.predicate },
    },
  }
}
export function cronPayload(
  draft: EditorDraft,
  owner: SupervisorProject | undefined,
  test: boolean,
): CronInput {
  const spec = draft.schedule_spec
  const expr = spec.trigger_kind === 'cron' ? draft.schedule_expr.trim() : ''
  return {
    ...draft,
    project_id: owner?.project_id ?? null,
    scope: owner ? 'project' : 'global',
    enabled: !test,
    is_draft: test,
    schedule_expr: expr,
    schedule_spec: {
      ...spec,
      cron_expr: expr,
      window_hours: spec.window_unit === 'rolling_hours' ? spec.window_hours : null,
      allowed_hours: spec.allowed_hours?.trim() || undefined,
    },
    source_gate: draft.source_gate.enabled ? draft.source_gate : undefined,
    target_spec:
      draft.target_spec.session_kind === 'meeting'
        ? draft.target_spec
        : { session_kind: 'single_role', role_id: draft.role },
  }
}
const reasons: Record<NonNullable<CronRuntimeState['pending_reason']>, string> = {
  get paused() { return tr('supervisor.paused') },
  get draft_disabled() { return tr('supervisor.draftDisabled') },
  get off_calendar() { return tr('supervisor.dateExcluded') },
  get outside_hours() { return tr('supervisor.outsideAllowedHours') },
  get quota_reached() { return tr('supervisor.windowQuotaReached') },
  get cooldown() { return tr('supervisor.coolingDown') },
  get waiting_source_gate() { return tr('supervisor.waitingForLeads') },
  get waiting_source_debounce() { return tr('supervisor.waitingForSourceDebounce') },
  get waiting_idle() { return tr('supervisor.waitingForWSLIdle') },
  get in_flight() { return tr('supervisor.running') },
}
const units = { get day() { return tr('supervisor.today') }, get cn_workday() { return tr('supervisor.weekdays') }, get week() { return tr('supervisor.thisWeek') }, get month() { return tr('supervisor.thisMonth') }, get rolling_hours() { return tr('supervisor.rollingWindow') } }
const calendars = { get any() { return tr('supervisor.anyDate') }, get cn_workday() { return tr('supervisor.officialWorkdays') }, get cn_offday() { return tr('supervisor.holidaysAndWeekends') } }
export function GateSummary({ job }: { job: CronJob }) {
  useLiveLocale()

  const { schedule_spec: s, source_gate, idle_policy, target_spec } = job.config
  const state = job.runtime_state
  const windowed = s?.trigger_kind === 'window_quota'
  const pills = [
    windowed ? tr('supervisor.windowQuota') : tr('supervisor.5FieldCron'),
    calendars[s?.calendar_filter ?? 'any'],
    source_gate?.enabled && tr('supervisor.sourceGate'),
    idle_policy?.require_idle && tr('supervisor.wslIdle'),
    target_spec?.session_kind === 'meeting' && tr('supervisor.meeting0', {0: target_spec.meeting_type}),
  ]
  return (
    <>
      <div className="sv-row">
        {pills.map(
          (label) =>
            label && (
              <span className="sv-pill" key={label}>
                {label}
              </span>
            ),
        )}
      </div>
      <small>
        {[
          windowed && `${units[s.window_unit]} ${state?.window_run_count ?? 0}/${s.window_quota}`,
          s?.allowed_hours,
          state?.pending_reason && reasons[state.pending_reason],
        ]
          .filter(Boolean)
          .join(' · ')}
      </small>
    </>
  )
}
export function GatePreview({ result }: { result: CronValidation }) {
  useLiveLocale()

  const gates = result.current_gate_status
  return (
    <div className="sv-stack" role="status">
      <strong>{tr('supervisor.checkPassed')} {gates.pending_reason ? reasons[gates.pending_reason] : tr('supervisor.readyNow')}</strong>
      <div>
        {tr('supervisor.calendar')}{gates.calendar_ok ? tr('supervisor.matches') : tr('supervisor.doesNotMatch')} {tr('supervisor.sourceGate2')}{gates.source_gate_ok ? tr('supervisor.passed') : tr('supervisor.failed')} {tr('supervisor.wsl')}{gates.is_idle ? tr('supervisor.idle') : tr('supervisor.busy')}
      </div>
      <small>{tr('supervisor.upcomingWindowsLocalTime')}</small>
      {result.next_eligible_windows.length
        ? result.next_eligible_windows.map((t) => (
            <time dateTime={t} key={t}>
              {when(t)}
            </time>
          ))
        : tr('supervisor.noEligibleWindows')}
    </div>
  )
}
function Numeric({
  label,
  value,
  change,
  min = 0,
  max,
  optional = false,
}: {
  label: string
  value?: number | null
  change: (n: number) => void
  min?: number
  max?: number
  optional?: boolean
}) {
  return (
    <label>
      {label}
      <input
        aria-label={label}
        type="number"
        required={!optional}
        min={min}
        max={max}
        value={value != null && Number.isFinite(value) ? value : ''}
        onChange={(e) => change(e.target.valueAsNumber)}
      />
    </label>
  )
}
function Many({
  label,
  items,
  selected = [],
  change,
}: {
  label: string
  items: [string, string][]
  selected?: string[]
  change: (items: string[]) => void
}) {
  const options = new Map(items)
  for (const id of selected) if (!options.has(id)) options.set(id, id)
  return (
    <label>
      {label}
      <select
        multiple
        size={4}
        aria-label={label}
        value={selected}
        onChange={(e) => change(Array.from(e.target.selectedOptions, (o) => o.value))}
      >
        {[...options].map(([id, name]) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  )
}
function Sources({ gate, change }: { gate: CronSourceGate; change: (g: Partial<CronSourceGate>) => void }) {
  useLiveLocale()

  const { selector, predicate } = gate
  const collectors = usePages<RadarCollector>('/radar/collectors', { project_id: selector.project_id })
  const tags = useItems<TagDefinition>('/tags', { project_id: selector.project_id, enabled: '1' })
  const { project } = usePlane()
  const set = (partial: Partial<CronSourceGate['predicate']>) =>
    change({ predicate: { ...predicate, ...partial } })
  return (
    <>
      {!project && (
        <ProjectSelect
          label={tr('supervisor.sourceProject')}
          emptyLabel={tr('sessions.allProjects')}
          value={selector.project_id ?? ''}
          onChange={(id) => change({ selector: { project_id: id || undefined } })}
        />
      )}
      <small>{tr('supervisor.selectMultipleSourcesOrTagsLeaveBlank')}</small>
      <div className="sv-grid">
        <Many
          label={tr('supervisor.sources')}
          items={collectors.items.map((c) => [c.source_id, c.source_id])}
          selected={selector.source_ids}
          change={(source_ids) => change({ selector: { ...selector, source_ids } })}
        />
        <Many
          label={tr('supervisor.leadTags')}
          items={tags.items.map((t) => [t.tag_id, t.name])}
          selected={selector.tags}
          change={(tags) => change({ selector: { ...selector, tags } })}
        />
      </div>
      <Empty empty={false} error={collectors.error || tags.error} />
      <LoadMoreBar page={collectors} />
      <div className="sv-grid">
        <label>
          {tr('supervisor.eligibleSources')}
          <select
            value={gate.combinator}
            onChange={(e) => change({ combinator: e.target.value as CronSourceGate['combinator'] })}
          >
            <option value="any">{tr('supervisor.any')}</option>
            <option value="all">{tr('sessions.all')}</option>
            <option value="at_least">{tr('supervisor.atLeast')}</option>
          </select>
        </label>
        {gate.combinator === 'at_least' && (
          <Numeric
            label={tr('supervisor.minimumSources')}
            value={gate.min_match}
            min={1}
            change={(min_match) => change({ min_match })}
          />
        )}
        <Numeric
          label={tr('supervisor.newLeadsPerSource')}
          min={1}
          value={predicate.min_new_items}
          change={(min_new_items) => set({ min_new_items })}
        />
        <Numeric
          label={tr('supervisor.debounceSeconds')}
          value={gate.debounce_sec}
          change={(debounce_sec) => change({ debounce_sec })}
        />
        <Numeric
          optional
          label={tr('supervisor.lastSuccessfulCollectionWithinS')}
          min={1}
          value={predicate.updated_within_sec}
          change={(n) => set({ updated_within_sec: Number.isFinite(n) ? n : undefined })}
        />
        <label>
          {tr('supervisor.minimumImpact')}
          <select
            value={predicate.min_impact ?? ''}
            onChange={(e) =>
              set({ min_impact: (e.target.value as typeof predicate.min_impact) || undefined })
            }
          >
            <option value="">{tr('supervisor.any2')}</option>
            <option value="low">{tr('supervisor.low')}</option>
            <option value="medium">{tr('supervisor.medium')}</option>
            <option value="high">{tr('supervisor.high')}</option>
            <option value="critical">{tr('supervisor.critical')}</option>
          </select>
        </label>
        <Many
          label={tr('supervisor.sourceStatus')}
          items={['observe', 'active', 'paused', 'degraded', 'quarantined'].map((id) => [id, id])}
          selected={predicate.required_status}
          change={(items) =>
            set({ required_status: items.length ? (items as RadarCollector['status'][]) : undefined })
          }
        />
      </div>
    </>
  )
}
const interactive = new Set(['default', 'brainstorm', 'solution-design', 'game-design-workshop'])
export function unattended(pack: MeetingPack) {
  return !interactive.has(pack.type) && pack.unattended_recommended !== false
}
type Props = {
  draft: EditorDraft
  patch: (value: Partial<EditorDraft>) => void
  owner?: SupervisorProject
  packs: MeetingPack[]
  error?: string
}
export function CronFields({ draft, patch, owner, packs, error }: Props) {
  useLiveLocale()

  const { schedule_spec: s, source_gate: gate, idle_policy: idle, target_spec: target } = draft
  const schedule = (next: Partial<CronScheduleSpec>) => patch({ schedule_spec: { ...s, ...next } })
  const source = (next: Partial<CronSourceGate>) => patch({ source_gate: { ...gate, ...next } })
  const windowed = s.trigger_kind === 'window_quota'
  const { data } = usePlane()
  return (
    <>
      <fieldset className="sv-stack">
        <legend>{tr('supervisor.target2')}</legend>
        <label>
          {tr('supervisor.sessionMode')}
          <select
            aria-label={tr('supervisor.sessionMode')}
            value={target.session_kind}
            onChange={(e) =>
              patch({
                target_spec:
                  e.target.value === 'meeting'
                    ? { session_kind: 'meeting', meeting_type: '' }
                    : { session_kind: 'single_role', role_id: draft.role },
              })
            }
          >
            <option value="single_role">{tr('sessions.singleRoleChat')}</option>
            <option value="meeting">{tr('supervisor.unattendedMultiRoleMeeting')}</option>
          </select>
        </label>
        {target.session_kind === 'meeting' && !owner ? (
          <small role="status">{tr('supervisor.selectAProjectFirstThenAMeeting')}</small>
        ) : target.session_kind === 'meeting' ? (
          <>
            {owner?.automation_tier === 'observe' && (
              <small>{tr('supervisor.observationProjectsAllowReadOnlyMeetingsServer')}</small>
            )}
            <IconSelect
              label={tr('supervisor.meetingPackage')}
              required
              value={target.meeting_type}
              placeholder={tr('supervisor.chooseMeetingPackage')}
              options={[
                {
                  value: '',
                  label: tr('supervisor.chooseMeetingPackage'),
                  icon: <MeetingIcon size={16} />,
                },
                ...packs.map<IconSelectOption>((p) => ({
                  value: p.type,
                  label: p.display_name?.trim() || p.type,
                  hint: !unattended(p)
                    ? tr('supervisor.requiresParticipation')
                    : p.require_human_verdict
                      ? tr('supervisor.finalApprovalRequired')
                      : undefined,
                  icon: <MeetingIcon type={p.type} icon={p.icon} size={16} />,
                  disabled: !unattended(p),
                })),
              ]}
              onChange={(meeting_type) =>
                patch({ target_spec: { session_kind: 'meeting', meeting_type } })
              }
            />
            <Empty empty={!packs.length} error={error} hint={tr('supervisor.noAvailablePackages')} />
          </>
        ) : (
          <RoleSelect
            value={draft.role}
            onChange={(role) => patch({ role, target_spec: { session_kind: 'single_role', role_id: role } })}
          />
        )}
      </fieldset>
      <fieldset className="sv-stack">
        <legend>{tr('supervisor.calendarAndSchedule')}</legend>
        <div className="sv-grid">
          <label>
            {tr('supervisor.triggers')}
            <select
              aria-label={tr('supervisor.triggers')}
              value={s.trigger_kind}
              onChange={(e) => schedule({ trigger_kind: e.target.value as CronScheduleSpec['trigger_kind'] })}
            >
              <option value="cron">{tr('supervisor.fixedFiveFieldCron')}</option>
              <option value="window_quota">{tr('supervisor.windowQuota')}</option>
            </select>
          </label>
          <label>
            {tr('supervisor.calendarFilter')}
            <select
              aria-label={tr('supervisor.calendarFilter')}
              value={s.calendar_filter}
              onChange={(e) =>
                schedule({ calendar_filter: e.target.value as CronScheduleSpec['calendar_filter'] })
              }
            >
              <option value="any">{tr('supervisor.anyDate')}</option>
              <option value="cn_workday">{tr('supervisor.chineseWorkdaysIncludingAdjustedWeekends')}</option>
              <option value="cn_offday">{tr('supervisor.chineseHolidaysAndWeekends')}</option>
            </select>
          </label>
          {!windowed && (
            <label>
              {tr('supervisor.localFiveFieldCron')}
              <input
                required
                value={draft.schedule_expr}
                onChange={(e) => patch({ schedule_expr: e.target.value })}
              />
            </label>
          )}
          <label>
            {tr('supervisor.ianaTimeZone')}
            <input required value={draft.timezone} onChange={(e) => patch({ timezone: e.target.value })} />
          </label>
          {windowed && (
            <>
              <label>
                {tr('supervisor.quotaWindow')}
                <select
                  aria-label={tr('supervisor.quotaWindow')}
                  value={s.window_unit}
                  onChange={(e) =>
                    schedule({ window_unit: e.target.value as CronScheduleSpec['window_unit'] })
                  }
                >
                  <option value="day">{tr('supervisor.daily')}</option>
                  <option value="cn_workday">{tr('supervisor.eachOfficialWorkday')}</option>
                  <option value="week">{tr('supervisor.weekly')}</option>
                  <option value="month">{tr('supervisor.monthly')}</option>
                  <option value="rolling_hours">{tr('supervisor.rollingHours')}</option>
                </select>
              </label>
              {s.window_unit === 'rolling_hours' && (
                <Numeric
                  label={tr('supervisor.rollingHourCount')}
                  min={1}
                  max={720}
                  value={s.window_hours}
                  change={(window_hours) => schedule({ window_hours })}
                />
              )}
              <Numeric
                label={tr('supervisor.runsPerWindow')}
                min={1}
                max={24}
                value={s.window_quota}
                change={(window_quota) => schedule({ window_quota })}
              />
              <label>
                {tr('supervisor.countingMethod')}
                <select
                  value={s.quota_count_mode}
                  onChange={(e) =>
                    schedule({ quota_count_mode: e.target.value as CronScheduleSpec['quota_count_mode'] })
                  }
                >
                  <option value="attempted">{tr('supervisor.countStarts')}</option>
                  <option value="succeeded_only">{tr('supervisor.countSuccessesOnly')}</option>
                </select>
              </label>
            </>
          )}
          <label>
            {tr('supervisor.allowedHoursCanSpanMidnight')}
            <input
              placeholder="09:00-22:30"
              pattern="([01][0-9]|2[0-3]):[0-5][0-9]-([01][0-9]|2[0-3]):[0-5][0-9]"
              value={s.allowed_hours ?? ''}
              onChange={(e) => schedule({ allowed_hours: e.target.value })}
            />
          </label>
          <Numeric
            label={tr('supervisor.minimumCooldownAfterFinishS')}
            value={s.min_interval_sec}
            change={(min_interval_sec) => schedule({ min_interval_sec })}
          />
          <label>
            {tr('supervisor.catchUpPolicy')}
            <select
              aria-label={tr('supervisor.catchUpPolicy')}
              value={s.catchup_policy}
              onChange={(e) =>
                schedule({ catchup_policy: e.target.value as CronScheduleSpec['catchup_policy'] })
              }
            >
              <option value="coalesce_once">{tr('supervisor.combineIntoOneRun')}</option>
              <option value="fill_quota">{tr('supervisor.fillWindowQuota')}</option>
              <option value="skip">{tr('supervisor.skipMissedWindows')}</option>
            </select>
          </label>
          <Numeric
            label={tr('supervisor.catchUpGraceS')}
            value={s.misfire_grace_sec}
            change={(misfire_grace_sec) => schedule({ misfire_grace_sec })}
          />
        </div>
      </fieldset>
      <fieldset className="sv-stack">
        <legend>{tr('supervisor.sourceThresholdGate')}</legend>
        <label>
          <input
            type="checkbox"
            checked={gate.enabled}
            onChange={(e) =>
              source({
                enabled: e.target.checked,
                selector: { ...gate.selector, project_id: gate.selector.project_id ?? owner?.project_id },
              })
            }
          />{' '}
          {tr('supervisor.runOnlyWhenLeadThresholdMet')}
        </label>
        {gate.enabled && <Sources gate={gate} change={source} />}
      </fieldset>
      <fieldset className="sv-stack">
        <legend>{tr('supervisor.wslIdle2')}</legend>
        <label>
          <input
            type="checkbox"
            checked={idle.require_idle}
            onChange={(e) => patch({ idle_policy: { ...idle, require_idle: e.target.checked } })}
          />{' '}
          {tr('supervisor.runSeriallyOnlyWhenWSLAgentsAre')}
        </label>
        {idle.require_idle && (
          <>
            {data.idle_status && <small>{tr('supervisor.current')}{data.idle_status.is_idle ? tr('sessions.idle') : tr('supervisor.busyOrObserving')}</small>}
            <div className="sv-grid">
              <Numeric
                label={tr('supervisor.continuousIdleS')}
                min={15}
                max={3600}
                value={idle.idle_grace_sec}
                change={(idle_grace_sec) => patch({ idle_policy: { ...idle, idle_grace_sec } })}
              />
              <Numeric
                optional
                label={tr('supervisor.allowBusyFallbackBeforeWindowClosesS')}
                value={idle.fallback_before_window_end_sec}
                change={(n) =>
                  patch({
                    idle_policy: {
                      ...idle,
                      fallback_before_window_end_sec: Number.isFinite(n) ? n : undefined,
                    },
                  })
                }
              />
            </div>
          </>
        )}
      </fieldset>
    </>
  )
}
