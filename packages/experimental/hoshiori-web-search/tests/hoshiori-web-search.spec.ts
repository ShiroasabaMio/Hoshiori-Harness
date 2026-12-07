import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { WebRuntime } from '@deepseek-ai/dsh-web'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import HoshioriWebSearchService from '../src/index.ts'

describe('HoshioriWebSearchService', () => {
  it('registers into ctx.web, supports Tavily/Bocha/Custom, and isolates secrets per endpoint', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'hoshiori-web-search-'))
    onTestFinished(() => rm(dir, { recursive: true, force: true }))

    const fetchMock = vi.fn<typeof fetch>(async (url) => {
      const target = String(url)
      if (target.includes('tavily.com')) {
        return Response.json({
          answer: 'Tavily 摘要',
          results: [{ title: 'Tavily Result', url: 'https://example.com/t', content: 'snippet' }],
        })
      }
      if (target.includes('bochaai.com')) {
        return Response.json({
          data: { webPages: { value: [{ name: '博查结果', url: 'https://example.com/b', summary: '中文摘要' }] } },
        })
      }
      return Response.json({
        results: [{ title: 'Custom Result', url: 'https://example.com/c', snippet: 'custom snippet' }],
      })
    })

    const ctx = new Context()
    await ctx.plugin(WebRuntime, { searchProvider: 'hoshiori-web-search' })
    await ctx.plugin(HoshioriWebSearchService, { storageDir: dir, fetchImpl: fetchMock })
    try {
      const svc = ctx.get('hoshioriWebSearch')
      expect(svc).toBeDefined()
      if (!svc) throw new Error('service missing')
      expect(svc.getStatus().available).toBe(false)

      // Configure Tavily with direct key
      const tavilyStatus = await svc.updateConfig({
        provider: 'tavily',
        apiKey: 'tvly-secret-123456',
        maxResults: 5,
      })
      expect(tavilyStatus.available).toBe(true)
      expect(tavilyStatus.config.hasApiKey).toBe(true)
      const cfgRaw = await readFile(join(dir, 'hoshiori_web_search_config.json'), 'utf8')
      expect(cfgRaw).not.toContain('tvly-secret-123456')

      // Partial update preserves provider and key
      const afterPartial = await svc.updateConfig({ maxResults: 8 })
      expect(afterPartial.config.provider).toBe('tavily')
      expect(afterPartial.config.maxResults).toBe(8)
      expect(afterPartial.config.hasApiKey).toBe(true)

      const paused = await svc.updateConfig({ enabled: false })
      expect(paused).toMatchObject({ available: false, config: { enabled: false, provider: 'tavily', hasApiKey: true } })
      await expect(svc.search({ query: 'Hoshiori' })).rejects.toThrow('尚未启用')
      expect(fetchMock).not.toHaveBeenCalled()
      expect(await svc.updateConfig({ enabled: true })).toMatchObject({ available: true, config: { hasApiKey: true } })

      // Execute through native ctx.web.search()
      const res = await ctx.web.search({ query: 'Hoshiori' })
      expect(res.content).toBe('Tavily 摘要')
      expect(res.sources[0]?.title).toBe('Tavily Result')

      // Switching endpoint clears old bound key
      const switched = await svc.updateConfig({
        provider: 'bocha',
        baseUrl: 'https://api.bochaai.com/v1/web-search',
      })
      expect(switched.config.hasApiKey).toBe(false)

      await svc.updateConfig({ apiKey: 'bocha-key-9999' })
      const bochaRes = await svc.testSearch('星瑶')
      expect(bochaRes.ok).toBe(true)
      expect(bochaRes.resultCount).toBe(1)

      // Custom endpoint without key works
      await svc.updateConfig({
        provider: 'custom',
        baseUrl: 'https://search.example.org/query',
        customMethod: 'GET',
      })
      const customRes = await svc.testSearch('test')
      expect(customRes.ok).toBe(true)
      expect(customRes.preview).toContain('Custom Result')
    } finally {
      await ctx.fiber.dispose()
    }
  })
})
