import { publishPageAs } from '@peblish/core/pages/publish';
import { PageParams } from '@peblish/schema/api/admin-pages';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';

export const operation = defineOperation({
  method: 'POST',
  path: '/admin/pages/{slug}/{language}/publish',
  scope: 'admin:pages',
  summary: "Publish a page's draft in one language, with the operator's details filled in.",
  params: PageParams,
  status: 204,
  handle: async ({ caller, params }) => {
    unwrap(await publishPageAs(caller.principal, { slug: params.slug, language: params.language }));
  },
});
