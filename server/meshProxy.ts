import type { Plugin } from 'vite';
import { createMeshApi, type MeshEnv } from './meshApi.mjs';
import { createMlApi } from './mlApi.mjs';
import { computeStamp } from './buildStamp.mjs';

/**
 * Mounts the Ask Mesh API (server/meshApi.mjs) and the scenario ML API (server/mlApi.mjs) on the Vite dev server. In
 * production, server/prod.mjs serves the same APIs next to the built frontend. Locally the credential is a
 * role-restricted PAT from .env.local.
 */
export function meshProxy(env: MeshEnv, root: string): Plugin {
  // Recomputed per health call in dev so it tracks edits (~35 ms).
  const mesh = createMeshApi(env, { stamp: () => computeStamp(root) });
  const ml = createMlApi(env);
  return {
    name: 'ask-mesh-proxy',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        mesh(req, res)
          .then((handled) => handled || ml(req, res))
          .then((handled) => {
            if (!handled) next();
          })
          .catch(next);
      });
    },
  };
}
