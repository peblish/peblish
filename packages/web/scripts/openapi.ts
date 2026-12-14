// Writes the OpenAPI document GET /api/v1/openapi.json serves to a file, without a server or a
// database, for the documentation site: `pnpm openapi <file> [origin]`. The instance's origin
// is the only part that differs between servers; it defaults to a placeholder. Exits non-zero
// when a validator does not export (openApiDocument throws, as the served document would) or an
// operation is missing from the document.
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { software } from '@peblish/federation/http';
import { openApiDocument } from '../src/api/openapi.ts';
import { apiOperations } from '../src/registry/api-operations.gen.ts';

const [file, origin = 'https://peblish.example'] = process.argv.slice(2);
try {
  if (!file) throw new Error('usage: pnpm openapi <file> [origin]');
  const document = openApiDocument(apiOperations, { origin: new URL(origin).origin, version: software.version });
  const missing = apiOperations.filter((operation) => !document.paths[operation.path]?.[operation.method.toLowerCase()]);
  if (missing.length > 0)
    throw new Error(`not in the document: ${missing.map((operation) => `${operation.method} ${operation.path}`).join(', ')}`);
  writeFileSync(resolve(process.env.INIT_CWD ?? process.cwd(), file), `${JSON.stringify(document, null, 2)}\n`);
  console.log(`openapi: ${apiOperations.length} operations written to ${file}`);
  process.exit(0);
} catch (error) {
  console.error(`openapi: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
