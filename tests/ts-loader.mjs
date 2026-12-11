import fs from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Lightweight ESM resolution hook so Node's built-in TypeScript stripping can
 * resolve extensionless relative `.ts` imports (e.g., `./eligibility`) without
 * external test runners or build steps.
 */
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !path.extname(specifier) &&
      context.parentURL
    ) {
      const parentPath = new URL(context.parentURL).pathname.replace(
        /^\/([A-Za-z]:)/,
        '$1',
      );
      const tsCandidate = path.resolve(
        path.dirname(parentPath),
        `${specifier}.ts`,
      );
      if (fs.existsSync(tsCandidate)) {
        return {
          url: pathToFileURL(tsCandidate).href,
          shortCircuit: true,
        };
      }
    }

    return nextResolve(specifier, context);
  },
});
