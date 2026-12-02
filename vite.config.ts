// Shared Vite settings for the repository (vite-node in tools/, vitest): @gdrjs/* packages are taken from sources (the "gdr-source" condition).
import { defaultClientConditions, defaultServerConditions, defineConfig } from 'vite';

export const GDR_SOURCE = 'gdr-source';

export default defineConfig({
  resolve: { conditions: [GDR_SOURCE, ...defaultClientConditions] },
  ssr: { resolve: { conditions: [GDR_SOURCE, ...defaultServerConditions], externalConditions: [GDR_SOURCE] } },
});
