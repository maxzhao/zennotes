export interface LinkReference {
  source: string
  line: number | null
  nodeId: string | null
  kind: 'wikilink' | 'embed' | 'markdown' | 'canvas' | 'maxa-note' | 'maxa-pipeline'
  raw: string
  anchor: string
  status: 'resolved' | 'missing' | 'ambiguous'
  path: string | null
  candidates: string[]
}

export interface UriBacklinkReference {
  source: string
  title?: string
  line: number
  raw: string
  context?: string
}

export interface UriBacklinksResult {
  uri: string
  canonical: string
  count: number
  references: UriBacklinkReference[]
}

export interface WriteOptions {
  baseVersion?: string
  force?: boolean
}
export interface VersionConflict {
  code: 'VERSION_CONFLICT'
  version: string
  body: string
}
export class VersionConflictError extends Error {
  readonly code = 'VERSION_CONFLICT'
  constructor(
    readonly path: string,
    readonly version: string,
    readonly body: string
  ) {
    super(`The file ${path} changed on disk. Your unsaved changes have been kept.`)
    this.name = 'VersionConflictError'
  }
}
/** A sibling server listed by the deployment (`GET /peers`). Clients link to
 *  it by port on the host they already use; each server keeps its own login. */
export interface PeerProject {
  name: string
  port: number
  current: boolean
  online: boolean
  scheme?: 'http' | 'https'
  hostname?: string
}
export interface TranslationResult {
  cacheHit: boolean
  state: 'untranslated' | 'translated' | 'translating' | 'failed'
  error?: { code: string; message: string }
  cachePath: string
  body: string
}
