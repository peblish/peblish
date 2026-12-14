import { createFileRoute } from '@tanstack/react-router';
import { handleApi } from '../../api/dispatch.ts';

// /api/...: the token-authenticated JSON API (api/dispatch.ts), every method. The dispatcher
// answers paths outside /api/v1 with its own 404.
export const Route = createFileRoute('/api/$')({
  server: {
    handlers: {
      ANY: ({ request }) => handleApi(request),
    },
  },
});
