import { Link } from '@peblish/ui/components/link';
import { Prose } from '@peblish/ui/components/prose';
import { Text } from '@peblish/ui/components/text';
import { useTranslate } from '../../i18n/use-translate.ts';
import { useRouteHydrated } from '../../shell/hydration.ts';
import { instancesPath } from '../../shell/paths.ts';
import type { LegalPageData } from './load.ts';
import { PageHeader } from '../../shell/view-header.tsx';

/**
 * A public page (the mock's Feddit pages): its title as the h1 in the frame's bar (the route sets
 * `staticData: ownHeader`; it wraps, so a long title is never cut short) and its text, in the language the
 * page is written in (the reader's, else English, so `lang` is set on the title and the article), then the
 * list of every live page and Instances (the site pages the sidebar lists) under a rule.
 */
export function LegalPage({ data }: { data: LegalPageData }) {
  const { t } = useTranslate();
  useRouteHydrated();
  const { page, about, links } = data;
  return (
    <main className="pb-page legal-page">
      {page ? (
        <>
          <PageHeader title={page.title} lang={page.language} />
          <article lang={page.language} className="legal-text">
            <Prose html={page.html} />
          </article>
        </>
      ) : (
        about && (
          <>
            <PageHeader title={t('admin', 'legal.about.title', { name: about.name })} />
            {about.description && (
              <article className="legal-text">
                <Text as="p">{about.description}</Text>
              </article>
            )}
          </>
        )
      )}
      <nav className="legal-list" aria-labelledby="legal-list">
        <Text as="h2" variant="label" size="sm" color="muted" id="legal-list">
          {t('admin', 'legal.list')}
        </Text>
        <ul className="legal-links">
          {links.map((link) => (
            <li key={link.slug}>
              <Link href={`/${link.slug}`} current={link.slug === data.slug}>
                {link.title}
              </Link>
            </li>
          ))}
          <li>
            <Link href={instancesPath}>{t('facts', 'instances.nav')}</Link>
          </li>
        </ul>
      </nav>
    </main>
  );
}
