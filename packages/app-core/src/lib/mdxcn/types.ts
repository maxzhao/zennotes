// Shared MDXCN contract for ZenNotes app-core.
// Adapted from shadcn-labs/mdxcn@884eba5 and Maxa Chat components (MIT; see ./LICENSE.mdxcn).
// Frozen interface between the pipeline/decoration and drawing modules: change it only by
// agreement of their owners.

/** Semantic text roles of the MDXCN standard. `undefined` means Normal (body text). */
export type Role = 'frame' | 'title' | 'accent' | 'accent2' | 'accent3' | 'muted'

/** One styled run of text inside a character-grid line. */
export interface Segment {
  text: string
  role?: Role
}

/** One rendered character-grid line. */
export type Line = Segment[]

export type GlyphName =
  | 'dot_full'
  | 'dot_empty'
  | 'dot_half'
  | 'cell_on'
  | 'cell_off'
  | 'playhead'
  | 'intensity_1'
  | 'intensity_2'
  | 'intensity_3'
  | 'intensity_4'

/** ZenNotes uses the upstream characters for every glyph role (no substitution). */
export const GLYPHS: Readonly<Record<GlyphName, string>> = {
  dot_full: '●',
  dot_empty: '○',
  dot_half: '◐',
  cell_on: '█',
  cell_off: '░',
  playhead: '▾',
  intensity_1: '░',
  intensity_2: '▒',
  intensity_3: '▓',
  intensity_4: '█'
}

/** Input of a drawn (graph) component after YAML/attribute merge. */
export interface DrawSpec {
  /** Full tag, for example `graph-meter`. */
  tag: string
  /** Attributes merged with the YAML section (YAML wins); not yet numerically coerced. */
  props: Record<string, unknown>
  /** Markdown children source with the YAML section removed. */
  children: string
}

export type DrawResult = { ok: true; lines: Line[] } | { ok: false; reason: string }

function isWideCodePoint(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    cp === 0x2329 ||
    cp === 0x232a ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3041 && cp <= 0x33ff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0xa000 && cp <= 0xa4cf) ||
    (cp >= 0xa960 && cp <= 0xa97f) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe19) ||
    (cp >= 0xfe30 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x20000 && cp <= 0x3fffd)
  )
}

const ZERO_WIDTH_RE = /^[\p{Mn}\p{Me}\p{Cf}]$/u
const EMOJI_PRESENTATION_RE = /^\p{Emoji_Presentation}$/u

/**
 * Display columns of `text`, matching Neovim `strdisplaywidth` with `ambiwidth=single`:
 * East Asian Wide/Fullwidth and Emoji_Presentation characters take 2 columns, combining
 * and format characters take 0, everything else 1.
 */
export function displayWidth(text: string): number {
  let width = 0
  for (const char of text) {
    const cp = char.codePointAt(0) ?? 0
    if (cp < 0x20 || ZERO_WIDTH_RE.test(char)) continue
    width += isWideCodePoint(cp) || EMOJI_PRESENTATION_RE.test(char) ? 2 : 1
  }
  return width
}

/** Display columns of a line. */
export function lineWidth(line: Line): number {
  let width = 0
  for (const segment of line) width += displayWidth(segment.text)
  return width
}
