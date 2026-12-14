import { FormSkeleton, ListSkeleton } from '@peblish/ui/skeleton/skeletons';
import { useTranslate } from '../../i18n/use-translate.ts';
import { AdminPage } from './-page.tsx';

type Translate = ReturnType<typeof useTranslate>['t'];

/**
 * An admin tab's loading host (the route's pendingComponent): the view header with the tab's name and the
 * admin tabs stay in place, and under them a form's fields or a table's rows stand in until the data comes.
 */
export function adminPending(title: (t: Translate) => string, shape: 'form' | 'list', { root }: { root?: boolean } = {}) {
  return function AdminPending() {
    const { t } = useTranslate();
    const label = t('shell', 'loading.page');
    return (
      <AdminPage title={title(t)} className="adm-page" root={root} busy>
        {shape === 'form' ? <FormSkeleton label={label} /> : <ListSkeleton label={label} />}
      </AdminPage>
    );
  };
}
