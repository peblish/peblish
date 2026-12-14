import { Text } from '@peblish/ui/components/text';
import { useTranslate } from '../../../i18n/use-translate.ts';
import { FeedPending } from '../../../shell/pending.tsx';
import { ViewHeader } from '../../../shell/view-header.tsx';
import { feedTitleKeys, type FeedRoute } from './names.ts';

/**
 * A feed's loading host: the feed's own view header with its name, as its page draws it but for the glyph
 * and the menus, which come with the page (and its stylesheet, which a loading page may not have yet), over
 * the rows' shapes, so the frame's default bar never shows while a feed loads.
 */
export function feedPending(route: FeedRoute) {
  return function FeedPagePending() {
    const { t } = useTranslate();
    const title = (
      <Text as="h1" variant="label" truncate className="pb-frame-vh__title">
        {t('shell', feedTitleKeys[route])}
      </Text>
    );
    return <FeedPending header={<ViewHeader root title={title} />} />;
  };
}
