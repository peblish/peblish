import { googleEnabled } from '@peblish/core/identity/google';
import { createServerFn } from '@tanstack/react-start';

/** Whether the instance offers Google (core identity/google-config.ts): the pages show its button only then. */
export const loadGoogle = createServerFn({ method: 'GET' }).handler(async () => ({ google: await googleEnabled() }));
