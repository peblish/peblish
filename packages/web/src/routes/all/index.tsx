import { createFileRoute } from '@tanstack/react-router';
import { feedRedirect } from '../index/-feed/route.ts';

// All is Home now (2026-12-12): its old address answers with a permanent redirect there, its sort and period kept.
export const Route = createFileRoute('/all/')(feedRedirect());
