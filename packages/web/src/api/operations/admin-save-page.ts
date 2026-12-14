import { savePageAs } from '@peblish/core/pages/save';
import { PageDetail, PageParams, PageSaveBody } from '@peblish/schema/api/admin-pages';
import { defineOperation } from '../operation.ts';
import { unwrap } from '../problem.ts';
import { pageDetail } from './_admin-pages.ts';

export const operation = defineOperation({
  method: 'PUT',
  path: '/admin/pages/{slug}/{language}',
  scope: 'admin:pages',
  summary: "Save a page's draft in one language; visitors see it once it is published.",
  params: PageParams,
  body: PageSaveBody,
  response: PageDetail,
  handle: async ({ caller, params, body }) => {
    const page = { slug: params.slug, language: params.language };
    unwrap(await savePageAs(caller.principal, page, { title: body.title, bodyMd: body.body }));
    return pageDetail(caller.principal, page.slug, page.language);
  },
});
