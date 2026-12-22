// Ambiente vitest "browser minimo": compila i moduli .svelte.ts per il client, così $state crea proxy veri
// (in ambiente node verrebbero compilati per il server, senza proxy). Niente DOM: solo ciò che serve ai test.
import type { Environment } from 'vitest/runtime';

export default {
  name: 'svelte-client',
  viteEnvironment: 'client',
  setup() {
    return { teardown() {} };
  }
} satisfies Environment;
