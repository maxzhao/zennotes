import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../../lib/i18n'
import { useState } from 'react'
import type { ApprovalCard, MemoryOverview, MemoryProposal } from '@zennotes/bridge-contract/supervisor'
import { Empty, meta, openHost, usePlane, useResource, when } from './controls'
import { CopyButton } from '../CopyButton'
import { enc } from './feed'
import { useHistoryFilters, LoadMoreBar, usePages } from './LoadMoreBar'
import { useCleanup } from './ConfirmCleanupDialog'

const filenames = { global_agents: '~/.maxa/AGENTS.md', project_agents: '.maxa/AGENTS.md' }

export function MemoryChangePreview({ prompt }: { prompt: ApprovalCard['prompt'] }) {
  useLiveLocale()

  const target = prompt.target
  if (!target || !filenames[target]) return <p role="alert">{tr('supervisor.missingMemoryDocumentTarget')}</p>
  return (
    <div className="space-y-2 rounded-md p-3 text-xs">
      <div className="inline-flex items-center gap-1">
        <strong>{filenames[target]}</strong>
        <CopyButton value={filenames[target]} label="记忆文件路径" />
      </div>
      <p className="flex items-center gap-1">
        <span>{tr('supervisor.sourceMandate')}{prompt.source_mandate_id ?? '—'}</span>
        <CopyButton value={prompt.source_mandate_id} label="source_mandate_id" />
      </p>
      {prompt.pinned_sha256 && (
        <p>
          {tr('supervisor.proposalBaseVersion')} <code title={prompt.pinned_sha256}>{prompt.pinned_sha256.slice(0, 12)}</code>
        </p>
      )}
      {prompt.operations?.map((op, index) => {
        const old = prompt.matched_entries?.find((m) => m.op_index === index)?.matched_entry
        return (
          <div className="whitespace-pre-wrap font-mono" key={index}>
            {op.op !== 'add' && <div className="text-danger">− {old ?? op.old_text}</div>}
            {op.op !== 'remove' && (
              <div className="text-accent">+ {op.op === 'add' ? op.content : op.new_text}</div>
            )}
          </div>
        )
      })}
    </div>
  )
}

export function MemoryStatus() {
  useLiveLocale()

  const { project, go } = usePlane()
  const overview = useResource<MemoryOverview>('/memory/overview', { project_id: project?.project_id })
  // Project and global workspaces can both contain AGENTS.md. Always open
  // the current Vault's relative path; never follow an API filesystem path.
  const doc = project ? overview.data?.project : overview.data?.global
  if (overview.error) return <p role="alert">{tr('supervisor.failedToReadMemory')}{overview.error}</p>
  if (!overview.data) return <p role="status">{tr('supervisor.loadingMemory')}</p>
  if (!doc) return <p className="sv-card">{tr('supervisor.vaultNotMounted')}</p>
  const budget = doc.limit || 3600
  const over = doc.chars > budget
  return (
    <section className="sv-card space-y-3" aria-label={tr('supervisor.memory')}>
      <div className="sv-row">
        <h2 className="sv-grow">{project ? tr('supervisor.projectRulesAndMemory') : tr('supervisor.personalMemory')}</h2>
        <div className="inline-flex items-center gap-1">
          <code>{project ? filenames.project_agents : filenames.global_agents}</code>
          <CopyButton value={project ? filenames.project_agents : filenames.global_agents} label="记忆文件路径" />
        </div>
      </div>
      <div className="sv-row">
        <strong className={over ? 'text-danger' : ''}>
          {doc.chars.toLocaleString('en-US')} / {budget.toLocaleString('en-US')} {tr('supervisor.characters')}
        </strong>
        <span>{Math.round((doc.chars / budget) * 100)}%</span>
      </div>
      <progress
        className="block w-full accent-accent"
        aria-label={tr('supervisor.characterBudget')}
        max={budget}
        value={Math.min(doc.chars, budget)}
      />
      {over && <p role="alert">{tr('supervisor.overBudgetMoveDetailedMaterialIntoTopic')}</p>}
      <p className="text-xs text-ink-500">
        {doc.exists ? (
          <>
            {tr('supervisor.lastUpdated')}{doc.updated_at ? when(doc.updated_at) : '—'}
            {doc.read_only ? (" "+tr('supervisor.readOnly')+"") : ''}
          </>
        ) : (
          tr('supervisor.noAGENTSMdInThisVault')
        )}
      </p>
      <div className="sv-row">
        <button className="sv-primary" disabled={!doc.exists} onClick={() => openHost('AGENTS.md')}>
          {tr('supervisor.openAGENTSMdInVault')}
        </button>
        <button onClick={() => go('approvals', 'memory_write')}>
          {tr('supervisor.pendingRevisions')} {overview.data.pending_proposals_count}
        </button>
      </div>
    </section>
  )
}

export function MemoryPanel() {
  useLiveLocale()

  const [status, setStatus] = useState('all')
  const history = useHistoryFilters(tr('supervisor.searchProposals'))
  const cleanup = useCleanup()
  const audit = usePages<MemoryProposal>('/memory/proposals', { status, ...history.params })
  return (
    <section aria-label={tr('supervisor.memoryAndSettings')} className="space-y-4 [overflow-wrap:anywhere]">
      <h1>{tr('supervisor.longTermMemory')}</h1>
      <MemoryStatus />
      <p className="text-xs text-ink-600">{tr('supervisor.vaultEditsApplyToNewSessionsNot')}</p>
      <details className="sv-card" open>
        <summary className="cursor-pointer font-medium">
          {tr('supervisor.memoryProposals')}{audit.data && ' · ' + audit.total_count + (" "+tr('supervisor.items3')+"")}
        </summary>
        {history.controls}
        <div className="sv-row">
          <select aria-label={tr('supervisor.proposalStatus')} value={status} onChange={(e) => setStatus(e.target.value)}>
            {Object.entries({
              all: tr('supervisor.allStatuses'),
              pending: tr('supervisor.pendingReview'),
              applied: tr('supervisor.applied'),
              rejected: tr('supervisor.rejected'),
              filtered_noise: tr('supervisor.filtered'),
              conflict_drifted: tr('supervisor.conflicts'),
            }).map(([key, label]) => (
              <option value={key} key={key}>
                {label}
              </option>
            ))}
          </select>
          <button
            onClick={() =>
              cleanup.open({
                title: tr('supervisor.clearRejectedFiltered'),
                scope: tr('supervisor.allRejectedAndFilteredProposalsGlobally'),
                path: '/memory/proposals/cleanup',
                body: { scope: 'rejected_and_noise' },
              })
            }
          >
            {tr('supervisor.clearRejectedFiltered')}
          </button>
        </div>
        {cleanup.dialog}
        <Empty error={audit.error} loading={!audit.data} empty={!audit.items.length} />
        <ul className="mt-2 divide-y divide-paper-300 text-xs">
          {audit.items.map((p) => (
            <li key={p.id} className="flex flex-wrap gap-2 py-2">
              <strong className="inline-flex items-center gap-1">
                <span>{filenames[p.target] || tr('supervisor.pastProposals')}</span>
                <CopyButton value={filenames[p.target]} label="记忆文件路径" />
              </strong>
              <span>{p.action}</span>
              <span>{p.status}</span>
              <span className="inline-flex items-center gap-0.5">
                <code>{p.id}</code>
                <CopyButton value={p.id} label="proposal_id" />
              </span>
              {p.status !== 'pending' && (
                <button
                  onClick={() =>
                    cleanup.open({
                      title: tr('supervisor.deleteProposal'),
                      path: '/memory/proposals/' + enc(p.id),
                      scope: meta(p.target, p.status, p.id),
                    })
                  }
                >
                  {tr('supervisor.deleteProposal')}
                </button>
              )}
              {p.source_mandate_id && (
                <span className="inline-flex items-center gap-0.5">
                  <span>{p.source_mandate_id}</span>
                  <CopyButton value={p.source_mandate_id} label="source_mandate_id" />
                </span>
              )}
              <time>{new Date(p.resolved_at ?? p.created_at).toLocaleString()}</time>
            </li>
          ))}
        </ul>
        <LoadMoreBar page={audit} />
      </details>
    </section>
  )
}
