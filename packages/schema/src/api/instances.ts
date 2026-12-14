import { type } from 'arktype';

/** A server this one federates with, as the Instances page lists it: by host, with its software when known. */
export const Instance = type({ host: 'string', 'software?': 'string' });
