import { cloudflareTest } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      remoteBindings: false,
      miniflare: { bindings: { SIGN_IN_CODE: 'a-test-code-that-is-long-enough-1234' } },
    }),
  ],
  test: { include: ['tests/**/*.test.ts'] },
})
