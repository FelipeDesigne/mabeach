import { defineConfig } from 'vitest/config'

/** Reservas das quadras contra o emulador do banco (pagamento simulado). */
export default defineConfig({
  test: {
    include: ['tests/courts/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30000,
    fileParallelism: false,
  },
})
