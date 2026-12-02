// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Card, HoshioriEmblem, HOSHIORI_EMBLEM_PATH, HOSHIORI_EMBLEM_VIEWBOX } from '../src/client/index.ts'

afterEach(cleanup)

describe('Hoshiori native P0/P1 primitives', () => {
  it('renders Card with surface/glass/hero variants and padding presets', () => {
    render(
      <Card variant="glass" padding="lg" interactive data-testid="ho-card">
        <span>Starlight content</span>
      </Card>,
    )
    const card = screen.getByTestId('ho-card')
    expect(card.textContent).toBe('Starlight content')
    expect(card.className).toContain('glass')
    expect(card.className).toContain('padLg')
    expect(card.className).toContain('interactive')
  })

  it('exports HoshioriEmblem with native star geometry', () => {
    const { container } = render(<HoshioriEmblem size={20} />)
    const svg = container.querySelector('svg')
    expect(svg?.getAttribute('width')).toBe('20')
    expect(svg?.getAttribute('height')).toBe('20')
    expect(svg?.getAttribute('aria-hidden')).toBe('true')
    expect(HOSHIORI_EMBLEM_VIEWBOX).toEqual({ width: 24, height: 24 })
    expect(HOSHIORI_EMBLEM_PATH).toContain('M12 3.5')
  })
})
