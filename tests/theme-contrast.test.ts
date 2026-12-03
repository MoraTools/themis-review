import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8')
type Color = [number, number, number]
const linear = (c: number) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
const gamma = (c: number) => c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055

function toLab(rgb: Color): Color {
  const [r, g, b] = rgb.map(linear)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s]
}
function fromLab([L, a, b]: Color): Color {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map(c => Math.max(0, Math.min(1, gamma(c)))) as Color
}
function luminance(rgb: Color) {
  const [r, g, b] = rgb.map(linear)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a: Color, b: Color) {
  const x = luminance(a), y = luminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}
function hue([, a, b]: Color) {
  return (Math.atan2(b, a) * 180 / Math.PI + 360) % 360
}
function hueGap(x: number, y: number) {
  const d = Math.abs(x - y) % 360
  return Math.min(d, 360 - d)
}
function tokens(block: string) {
  return Object.fromEntries([...block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]))
}
const palette = tokens(css.match(/^:root \{([^}]+)\}/m)![1])
const darkBlock = css.match(/:root\[data-theme="dark"\] \{([^}]+)\}/)![1]
const darkOverrides = tokens(darkBlock)
function themeTokens(theme: 'light' | 'dark') {
  const values = Object.fromEntries(Object.entries(palette).map(([name, value]) => {
    const pair = value.match(/^light-dark\(([^,]+),\s*([^,]+)\)$/)
    return [name, pair ? pair[theme === 'light' ? 1 : 2].trim() : value]
  }))
  return theme === 'dark' ? { ...values, ...darkOverrides } : values
}
function resolve(value: string, values: Record<string, string>): Color {
  if (/^#[\da-f]{6}$/i.test(value)) return [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16) / 255) as Color
  const variable = value.match(/^var\((--[\w-]+)\)$/)
  if (variable) return resolve(values[variable[1]], values)
  const mix = value.match(/^color-mix\(in oklab, (var\(--[\w-]+\)) (\d+)%, (var\(--[\w-]+\))\)$/)
  if (!mix) throw new Error(`Unsupported color expression: ${value}`)
  const a = toLab(resolve(mix[1], values)), b = toLab(resolve(mix[3], values)), weight = Number(mix[2]) / 100
  return fromLab(a.map((v, i) => v * weight + b[i] * (1 - weight)) as Color)
}

const grades = ['a', 'b', 'c', 'd', 'f']
for (const theme of ['light', 'dark'] as const) {
  describe(`${theme} grade tokens`, () => {
    const values = themeTokens(theme)
    const colors = grades.map(grade => resolve(values[`--grade-${grade}`], values))
    it('computes at least 4.5:1 against every report ground', () => {
      const rows = grades.map((grade, i) => {
        const ratios = ['--bg', '--surface', '--surface-raised'].map(bg => contrast(colors[i], resolve(values[bg], values)))
        for (const ratio of ratios) expect(ratio, `${theme} grade ${grade}`).toBeGreaterThanOrEqual(4.5)
        return { grade: grade.toUpperCase(), rgb: colors[i].map(c => Math.round(c * 255)).join(', '), bg: ratios[0].toFixed(2), surface: ratios[1].toFixed(2), raised: ratios[2].toFixed(2) }
      })
      console.table(rows)
    })
    it('keeps every grade perceptually distinct, including A and B', () => {
      const labs = colors.map(toLab)
      for (let i = 0; i < labs.length; i++) for (let j = i + 1; j < labs.length; j++) {
        const distance = Math.hypot(...labs[i].map((v, k) => v - labs[j][k]))
        expect(distance, `${theme} grades ${grades[i]}/${grades[j]}`).toBeGreaterThan(0.04)
      }
      // B is not the info blue, C is not the gold (fill or text), and C and D are not two close browns
      const pairs: [string, string][] = [['--grade-b', '--info'], ['--grade-c', '--accent'], ['--grade-c', '--accent-text'], ['--grade-c', '--grade-d']]
      for (const [x, y] of pairs) {
        const [p, q] = [x, y].map(token => toLab(resolve(values[token], values)))
        expect(Math.hypot(...p.map((v, k) => v - q[k])), `${theme} ${x}/${y}`).toBeGreaterThan(0.075)
      }
    })
    it('keeps map lines, node borders and rail text readable', () => {
      const surfaces = ['--rail', '--bg', '--surface', '--surface-raised', '--surface-strong', '--field-bg']
      const pairs: [string, string[], number][] = [
        ['--edge-call', ['--bg', '--surface', '--surface-raised'], 3],
        ['--border-strong', surfaces, 3],
        ['--warn', ['--rail', '--bg', '--surface'], 4.5],
        ['--grade-b', ['--rail', '--surface-strong'], 4.5],
        ['--grade-d', ['--rail'], 4.5],
        ['--grade-f', ['--rail', '--surface-strong'], 4.5],
        // inline links: text at rest, gold on hover and focus; the suggested fix is text
        ['--text', ['--bg', '--surface', '--surface-raised'], 4.5],
        ['--accent-text', ['--bg', '--surface', '--surface-raised'], 4.5],
        // code-action glyphs and file icons are marks in --text-subtle
        ['--text-subtle', ['--surface', '--surface-raised', '--surface-strong'], 3],
        // the List type is a mark on every surface
        ['--type-list', surfaces, 3],
      ]
      const rows = []
      for (const [fg, grounds, min] of pairs) for (const bg of grounds) {
        const ratio = contrast(resolve(values[fg], values), resolve(values[bg], values))
        rows.push({ fg, bg, ratio: ratio.toFixed(2) })
        expect(ratio, `${theme} ${fg} on ${bg}`).toBeGreaterThanOrEqual(min)
      }
      console.table(rows)
    })
    it('draws the taskbot node edge at 3:1 against the canvas and the node', () => {
      const border = css.match(/\.tb-node \{[^}]*border: 1px solid ([^;]+);/)![1]
      expect(border).toBe('var(--border-strong)')
      for (const ground of ['--bg', '--surface', '--surface-raised']) {
        const ratio = contrast(resolve(border, values), resolve(values[ground], values))
        expect(ratio, `${theme} node border on ${ground}`).toBeGreaterThanOrEqual(3.0)
      }
    })
    it('keeps the D and F grade chips readable on their tinted node heads', () => {
      for (const grade of ['D', 'F']) {
        const tint = css.match(new RegExp(`\\.tb-node\\.g-${grade} \\.tb-head, \\.tb-node\\.compact\\.g-${grade} \\{ background: ([^;]+); \\}`))![1]
        const ratio = contrast(resolve(values[`--grade-${grade.toLowerCase()}`], values), resolve(tint, values))
        expect(ratio, `${theme} grade ${grade} on its tint`).toBeGreaterThanOrEqual(4.5)
      }
    })
    it('gives every grade its own value, not a mix of a status token', () => {
      for (const grade of grades) expect(values[`--grade-${grade}`], `${theme} grade ${grade}`).toMatch(/^#[\da-f]{6}$/i)
    })
    it('keeps every grade chip readable on its own tinted fill', () => {
      const rule = css.match(/\n\.grade-chip \{([^}]+)\}/)![1]
      const mix = rule.match(/background: color-mix\(in oklab, currentColor (\d+)%, (var\(--[\w-]+\))\);/)!
      grades.forEach((grade, i) => {
        const fill = resolve(`color-mix(in oklab, var(--grade-${grade}) ${mix[1]}%, ${mix[2]})`, values)
        expect(contrast(colors[i], fill), `${theme} grade ${grade} on its chip`).toBeGreaterThanOrEqual(4.5)
      })
    })
    it('keeps dark F a cooler red than D, 25 degrees of hue or more', () => {
      // light F already parts from D by lightness (it is the darker one)
      if (theme !== 'dark') return
      const [, , , d, f] = colors.map(toLab)
      expect(hueGap(hue(d), hue(f)), `${theme} D/F hue`).toBeGreaterThanOrEqual(25)
    })
    it('gives the List type a hue that no status, grade or the accent uses', () => {
      const list = hue(toLab(resolve(values['--type-list'], values)))
      for (const token of ['--accent', '--ok', '--warn', '--crit', '--info', ...grades.map(g => `--grade-${g}`)]) {
        const gap = hueGap(list, hue(toLab(resolve(values[token], values))))
        expect(gap, `${theme} --type-list vs ${token}`).toBeGreaterThanOrEqual(20)
      }
    })
    it('draws the call handle and the legend call swatch like a call edge at rest, gold only when active', () => {
      expect(css).toMatch(/\.react-flow__edge\.edge-call path \{ stroke: var\(--border-strong\); stroke-width: 1\.5; \}/)
      expect(css).toMatch(/\.react-flow__edge\.edge-call\.active path \{ stroke: var\(--edge-call\); stroke-width: 2\.5; \}/)
      expect(css).toMatch(/\.call-handle \{[^}]*background: var\(--border-strong\)/)
      expect(css).toMatch(/\.leg-call \{[^}]*background: var\(--border-strong\)/)
    })
    it('draws F at least as strong as D: not lighter, and in dark not less saturated', () => {
      const [, , , d, f] = colors.map(toLab)
      expect(f[0], `${theme} F lightness`).toBeLessThanOrEqual(d[0])
      // light F is darker than D at the same chroma; dark F was the pale one
      if (theme === 'dark') expect(Math.hypot(f[1], f[2]), `${theme} F chroma`).toBeGreaterThanOrEqual(Math.hypot(d[1], d[2]))
    })
  })
}

describe('palette blocks', () => {
  const nonColors = ['--chip-ink-mix', '--seal-blend', '--seal-filter', '--shadow-overlay']
  const system = css.match(/@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme\]\) \{([^}]+)\}/)![1]
  const print = css.match(/@media print \{\s*:root, :root\[data-theme\] \{([^}]+)\}/)![1]
  it('keeps the non-color overrides equal in system and explicit dark, token for token', () => {
    expect(css).toMatch(/^:root \{\s*color-scheme:\s*light dark;/m)
    expect(css).toMatch(/:root\[data-theme="light"\] \{\s*color-scheme:\s*light;\s*\}/)
    expect(darkBlock).toMatch(/color-scheme:\s*dark;/)
    expect(Object.keys(darkOverrides).sort()).toEqual(nonColors)
    expect(tokens(system)).toEqual(darkOverrides)
  })
  it('uses the light tokens for print, apart from the listed print overrides', () => {
    expect(print).toMatch(/color-scheme:\s*light;/)
    const light = themeTokens('light')
    expect(tokens(print)).toEqual({ '--bg': '#ffffff', ...Object.fromEntries(nonColors.map(name => [name, light[name]])) })
  })
  it('defines the same token names in light and dark', () => {
    expect(Object.keys(themeTokens('dark')).sort()).toEqual(Object.keys(themeTokens('light')).sort())
  })
})

describe('style recipes', () => {
  it('draws the suggested fix in the text color, on screen and in print', () => {
    expect(css).toMatch(/\.finding-fix \{ color: var\(--text\); \}/)
    expect(css.slice(css.indexOf('@media print {'))).not.toMatch(/\.finding-fix[^{]*\{[^}]*color/)
  })
  it('keeps gold off the code-action glyphs and file icons', () => {
    expect(css).toMatch(/\.code-glyph \{[^}]*color: var\(--text-subtle\)/)
    expect(css).toMatch(/\.file-icon \{[^}]*color: var\(--text-subtle\)/)
  })
  it('has one call arrowhead color source: the JS marker, no CSS rule', () => {
    expect(css).not.toMatch(/react-flow__arrowhead/)
  })
})
