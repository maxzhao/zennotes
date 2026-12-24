/** Wire contract: znserver docs/bundles.md (zennotes.bundle/v1). */
export type Decision = 'approve' | 'revise' | 'reject'
export type BundleKind = 'audio' | 'image' | 'video' | 'sprite' | 'model' | 'file'
export type ReviewRole = 'required' | 'reference'
export interface BundleItem {
  id: string
  asset: string
  sha256: string
  label?: string
  kind?: BundleKind
  review?: ReviewRole
  duration_ms?: number
  cues?: { start_ms: number; label: string }[]
}
export interface BundleManifest {
  schema: 'zennotes.bundle/v1'
  title: string
  entry?: string
  source?: string
  items: BundleItem[]
  review?: {
    purpose: 'release' | 'final'
    label: string
    decisions: Decision[]
    note_required: Decision[]
  }
}
export type MarkPosition = {
  start_ms?: number
  end_ms?: number
  compareWith?: string
  frame?: number
  x?: number
  y?: number
  z?: number
  w?: number
  h?: number
}
export type Mark = MarkPosition & { id: string; note: string; by: 'user' | 'page'; at: number }
export type MarkDraft = { marksRev: number; marks: Mark[] }
export interface BundleReview {
  v: 1
  rev: number
  scope: { hash: string; purpose: 'release' | 'final' } | null
  note: string
  items: Record<
    string,
    {
      decision: Decision
      sha256: string
      note?: string
      via: 'host' | 'ask'
      ask_ref?: string
      at: number
      marks: Mark[]
    }
  >
  drafts: Record<string, MarkDraft>
}
export type BundleListing = {
  manifest: string
  title: string | null
  entry: string | null
  valid: boolean
  error: string | null
}
export type BundleIndex = { status: 'loading' | 'ready' | 'error'; bundles: BundleListing[] }
export interface BundleInfo {
  manifest: string
  manifestVersion: string
  bundle: BundleManifest
  scopeHash: string | null
  scopeOk: boolean
  items: {
    id: string
    kind: BundleKind
    review: ReviewRole | null
    manifestSha256: string
    sha256: string | null
    exists: boolean
  }[]
  review: BundleReview
}
export type PreviewTarget = { manifest: string } | { html: string }
export type BundlePreview = { root: string; url: string | null; expiresAt: number }
export type ReviewAction =
  | { op: 'clear'; item: string }
  | { op: 'confirm-scope'; scopeHash: string }
  | { op: 'note'; note: string }
  | {
      op: 'decide'
      item: string
      manifestVersion: string
      scopeHash: string
      decision: Decision
      note?: string
      expectedAssetHash: string
      marksRev: number
    }
export type ReviewMutation = { manifest: string; rev: number } & ReviewAction
export type ReviewReceipt = { rev: number; review: BundleReview; manifestVersion: string }
export type MarkMutation = { manifest: string; item: string; markId: string } & (
  | { op: 'delete' }
  | ({ op: 'add' | 'update'; by: 'user' | 'page'; note: string } & MarkPosition)
)
export type MarkReceipt = { item: string } & MarkDraft
export class BundleError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly reason?: string
  ) {
    super(message)
  }
}
