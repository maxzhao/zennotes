import { useState, type ReactNode } from 'react'

function hash(str: string): number {
  // djb2 — compact, deterministic, collision-friendly enough for hueing.
  let h = 5381
  for (let i = 0; i < str.length; i++) {
    h = ((h << 5) + h + str.charCodeAt(i)) | 0
  }
  return Math.abs(h)
}

export function vaultHue(name: string): number {
  return hash(name || 'zen') % 360
}

// Keyed by the full URL so a new asset fingerprint retries after a failed load.
function BrandImage({ src, children, loading }: {
  src?: string | null
  children?: ReactNode
  loading?: 'lazy' | 'eager'
}): JSX.Element {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  return <>
    {state !== 'ready' && children}
    {src && state !== 'failed' && (
      <img
        alt=""
        src={src}
        loading={loading}
        {...(loading === 'eager' ? { fetchpriority: 'high' } : {})}
        decoding="async"
        className={`absolute inset-0 h-full w-full rounded-[inherit] object-cover ${state === 'ready' ? '' : 'opacity-0'}`}
        onLoad={() => setState('ready')}
        onError={() => setState('failed')}
      />
    )}
  </>
}

export function ProjectPreview({ src, seedName, className = '', loading = 'lazy' }: {
  src?: string | null
  seedName: string
  className?: string
  loading?: 'lazy' | 'eager'
}): JSX.Element {
  const hue = vaultHue(seedName)
  return (
    <div
      aria-hidden="true"
      className={`relative aspect-video w-full shrink-0 overflow-hidden ${className}`}
      style={{ background: `linear-gradient(135deg, hsl(${hue} 68% 55% / 0.3), hsl(${(hue + 42) % 360} 64% 62% / 0.1))` }}
    >
      <BrandImage key={src} src={src} loading={loading} />
    </div>
  )
}

export function VaultBadge({
  name,
  seedName,
  iconUrl,
  size = 28
}: {
  name: string
  seedName?: string
  iconUrl?: string | null
  size?: number
}): JSX.Element {
  const hue = vaultHue(seedName || name)
  const bgTop = `hsl(${hue} 78% 62%)`
  const bgBottom = `hsl(${(hue + 18) % 360} 72% 46%)`
  const shine = `hsl(${hue} 90% 80% / 0.6)`
  const initial = (Array.from(name.trim())[0] || 'Z').toUpperCase()

  return (
    <span
      className="relative flex shrink-0 items-center justify-center overflow-hidden rounded-lg font-semibold text-white shadow-[0_1px_0_rgba(255,255,255,0.25)_inset,0_6px_14px_-6px_rgba(0,0,0,0.35)]"
      style={{
        width: size,
        height: size,
        background: `linear-gradient(145deg, ${bgTop}, ${bgBottom})`,
        fontSize: Math.round(size * 0.48),
        lineHeight: 1
      }}
      aria-hidden="true"
    >
      <BrandImage key={iconUrl} src={iconUrl}>
        <span
          className="pointer-events-none absolute inset-x-0 top-0 h-1/2"
          style={{ background: `linear-gradient(180deg, ${shine}, transparent)` }}
        />
        <span className="relative drop-shadow-[0_1px_0_rgba(0,0,0,0.2)]">{initial}</span>
      </BrandImage>
    </span>
  )
}
