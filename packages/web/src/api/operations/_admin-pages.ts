import type { PageRow } from '@peblish/core/pages/read';
import { listPages, readDraft, unresolvedTokens } from '@peblish/core/pages/read';
import { localHandles } from '@peblish/core/identity/handles';
import type { PageDetail, PageSummary } from '@peblish/schema/api/admin-pages';
import type { ActingPrincipal } from '@peblish/schema/authz';
import { refuse, unwrap } from '../problem.ts';
import { localHandle } from './_admin-refs.ts';

export const pageSummary = (row: PageRow, host: string): typeof PageSummary.infer => ({
  slug: row.slug,
  language: row.language,
  status: row.status,
  published: row.published && { at: row.published.at, by: localHandle(row.published.by, host) },
  edited: row.edited && { at: row.edited.at, by: localHandle(row.edited.by, host) },
});

/** One page in one language as the editor shows it; a slug or language the instance does not have is target.not_found. */
export async function pageDetail(principal: ActingPrincipal, slug: string, language: string): Promise<typeof PageDetail.infer> {
  const [listed, read, checked, { host }] = await Promise.all([
    listPages(principal),
    readDraft(principal, slug, language),
    unresolvedTokens(principal, slug, language),
    localHandles(),
  ]);
  const row = unwrap(listed).pages.find((page) => page.slug === slug && page.language === language);
  const { draft } = unwrap(read);
  const { unresolved } = unwrap(checked);
  if (!row) refuse('target.not_found');
  return {
    ...pageSummary(row, host),
    draft: draft && { title: draft.title, body: draft.bodyMd, updatedAt: draft.updatedAt },
    unresolved,
  };
}
