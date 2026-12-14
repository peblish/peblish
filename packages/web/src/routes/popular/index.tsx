import { createFileRoute } from '@tanstack/react-router';
import { feedRedirect } from '../index/-feed/route.ts';

// Popular is gone (2026-12-12): its old address answers with a permanent redirect to Home, its sort and period kept.
export const Route = createFileRoute('/popular/')(feedRedirect());
