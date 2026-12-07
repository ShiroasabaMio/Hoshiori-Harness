import { readFileSync } from 'node:fs'
import { clientBundle } from '../tsdown.client.ts'

const manifest: { version?: string } = JSON.parse(
  readFileSync(new URL('../../../apps/hoshiori-desktop/package.json', import.meta.url), 'utf8'),
)
if (!manifest.version) throw new Error('Hoshiori Desktop package version is required')

const bundle = clientBundle(import.meta.dirname, ['lib/types/index.js'])
export default ((input) => bundle(input).map((config) => ({
  ...config,
  define: { ...config.define, HOSHIORI_PRODUCT_VERSION: JSON.stringify(manifest.version) },
}))) satisfies ReturnType<typeof clientBundle>
