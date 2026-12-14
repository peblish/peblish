import { PageDetail, PageParams } from '@peblish/schema/api/admin-pages';
import { defineOperation } from '../operation.ts';
import { pageDetail } from './_admin-pages.ts';

export const operation = defineOperation({
  method: 'GET',
  path: '/admin/pages/{slug}/{language}',
  scope: 'admin:read',
  summary: "A page's draft in one language, where it stands, and the placeholders a publish would still find unfilled.",
  params: PageParams,
  response: PageDetail,
  handle: async ({ caller, params }) => pageDetail(caller.principal, params.slug, params.language),
});
