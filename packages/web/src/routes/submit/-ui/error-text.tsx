import { translatePlural } from '../../../i18n/translate.ts';
import { useTranslate } from '../../../i18n/use-translate.ts';
import { errorMessageKey, type ComposerError } from '../-types.ts';

/**
 * The message for a composer error code (the media refusals have theirs in the media catalogue). A post limit
 * refusal says in how many minutes the next post can be made, when the server said so.
 */
export function ErrorText({ code, minutes }: { code: ComposerError; minutes?: number | undefined }) {
  const { t, locale } = useTranslate();
  if ((code === 'post.too_soon' || code === 'post.hourly_limit') && minutes !== undefined && minutes > 0)
    return translatePlural(locale, 'composer', `error.${code}`, minutes);
  const message = errorMessageKey(code);
  return message.area === 'media' ? t('media', message.key) : t('composer', message.key);
}
