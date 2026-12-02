/** Contract tests for Hoshiori's native P0 three-layer design token sheets. */
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parseRules } from './stylesheet-scan.ts'

const primitivesCss = readFileSync(
  fileURLToPath(new URL('../src/styles/tokens/primitives.css', import.meta.url)), 'utf8')
const semanticCss = readFileSync(
  fileURLToPath(new URL('../src/styles/tokens/semantic.css', import.meta.url)), 'utf8')
const baseCss = readFileSync(
  fileURLToPath(new URL('../src/styles/base.css', import.meta.url)), 'utf8')
const retiredPatchPath = fileURLToPath(new URL('../src/styles/hoshiori-celestial.css', import.meta.url))

function declaredVars(css: string, selectorMatch: (selectors: string[]) => boolean): Set<string> {
  return new Set(
    parseRules(css)
      .filter(rule => selectorMatch(rule.selectors))
      .flatMap(rule => rule.declarations)
      .filter(([property]) => property.startsWith('--'))
      .map(([property]) => property),
  )
}

describe('Hoshiori native design tokens (P0)', () => {
  it('retires the standalone hoshiori-celestial.css patch overlay', () => {
    expect(existsSync(retiredPatchPath)).toBe(false)
  })

  it('defines Layer 1 primitives for color, spacing, radii, typography, motion, and z-index', () => {
    const rootVars = declaredVars(primitivesCss, selectors => selectors.includes(':root'))
    for (const required of [
      '--ho-color-iris-500',
      '--ho-color-sky-500',
      '--ho-color-teal-500',
      '--ho-color-amber-500',
      '--ho-color-crimson-500',
      '--ho-color-neutral-0',
      '--ho-color-slate-900',
      '--ho-space-1',
      '--ho-space-4',
      '--ho-radius-sm',
      '--ho-radius-md',
      '--ho-radius-full',
      '--ho-font-sans',
      '--ho-font-mono',
      '--ho-text-base',
      '--ho-duration-base',
      '--ho-ease-celestial',
      '--ho-z-modal',
    ]) {
      expect(rootVars.has(required), `missing primitive token ${required}`).toBe(true)
    }
  })

  it('maintains Light/Dark parity for Layer 2 semantic tokens under data-ho-theme', () => {
    const lightVars = declaredVars(semanticCss, selectors => selectors.length === 1 && selectors[0] === 'body')
    const darkVars = declaredVars(
      semanticCss,
      selectors => selectors.includes("body[data-ho-theme='dark']") && selectors.includes('body[data-ds-dark-theme]'),
    )
    expect(lightVars.size).toBeGreaterThan(30)
    expect([...lightVars].toSorted()).toEqual([...darkVars].toSorted())
  })

  it('bridges legacy base.css radii, fonts, and motion from native --ho-* primitives', () => {
    const rootDecls = new Map(
      parseRules(baseCss)
        .filter(rule => rule.selectors.includes(':root'))
        .flatMap(rule => rule.declarations),
    )
    expect(rootDecls.get('--dsh-font-family-text-default')).toBe('var(--ho-font-sans)')
    expect(rootDecls.get('--dsh-font-family-code-default')).toBe('var(--ho-font-mono)')
    expect(rootDecls.get('--ds-transition-duration')).toBe('var(--ho-duration-base)')
    expect(rootDecls.get('--dsw-radius-md')).toBe('var(--ho-radius-md)')
  })
})
