import { type } from 'arktype';
import { Uuid } from '../ids.ts';

// The site admin role, given or taken (core admins/). The modlog row (public) holds the reason.
export const events = {
  /** `admin` true: actorId made targetActorId an admin; false: removed them, or stepped down when the two are the same. */
  'admin.changed': type({
    type: "'admin.changed'",
    v: '1',
    actorId: Uuid,
    targetActorId: Uuid,
    admin: 'boolean',
    modlogId: Uuid,
  }),
};
