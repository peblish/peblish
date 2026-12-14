import { createFileRoute } from '@tanstack/react-router';
import { privateResponses } from '../../server/auth.ts';
import { noGroupPage } from '../auth/-route.ts';
import { loadSettingsFrame } from './-frame.ts';

// Every response under /settings is personal: never from a shared cache (server/auth.ts).
export const Route = createFileRoute('/settings')({
  beforeLoad: noGroupPage('/settings'),
  loader: () => loadSettingsFrame(),
  server: { middleware: [privateResponses] },
});
