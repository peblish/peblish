import { Skeleton } from '@muxui/react';
import { Button } from './button.tsx';
import { Text } from './text.tsx';

// A hover card while its summary loads, or when it has nothing to show (both small, so a page carries them
// before any card has opened). While loading: Mux UI's Skeleton shapes in the card's own places (the
// picture with the actions across from it, the name and handle, three lines of text, three facts, and
// for a community the bar of Join along its foot), so the summary replaces it without a jump. Not Skeleton.Root, whose sweep is an endless animation: the
// shapes are still, and `label` is the one thing announced, as a status.

/** One line of text in the card's places, as tall as the role it stands for. */
function Line({ variant, size, width }: { variant: 'label' | 'body'; size: 'md' | 'sm' | 'xs'; width: string }) {
  return (
    <Text variant={variant} size={size} className="pb-name-card__sk-line">
      <Skeleton.Line width={width} />
    </Text>
  );
}

export function NameCardSkeleton({
  label,
  actions = true,
  kind = 'person',
}: {
  label: string;
  /** Signed in: the "…" across from the picture. */
  actions?: boolean;
  /** A community's card ends in Join, or Sign in to join, at its width. */
  kind?: 'community' | 'person';
}) {
  return (
    <div className="pb-name-card__body pb-name-card__skeleton">
      <Text role="status" className="pb-sr">
        {label}
      </Text>
      <div aria-hidden="true" className="pb-name-card__body">
        <div className="pb-name-card__top">
          <Skeleton.Circle size="lg" />
          {actions && <Skeleton.Block className="pb-name-card__sk-more" />}
        </div>
        <div className="pb-name-card__id">
          <Line variant="label" size="md" width="55%" />
          <Line variant="body" size="sm" width="75%" />
        </div>
        <div className="pb-name-card__sk-lines">
          <Line variant="body" size="sm" width="100%" />
          <Line variant="body" size="sm" width="100%" />
          <Line variant="body" size="sm" width="70%" />
        </div>
        <div className="pb-name-card__sk-facts">
          {[0, 1, 2].map((fact) => (
            <span key={fact} className="pb-name-card__sk-fact">
              <Line variant="label" size="xs" width="3.5em" />
              <Line variant="body" size="xs" width="2.5em" />
            </span>
          ))}
        </div>
        {kind === 'community' && <Skeleton.Block className="pb-name-card__sk-foot" />}
      </div>
    </div>
  );
}

/** A card with nothing to show ("Not available"), or one whose summary or code failed to load, with a way to ask again. */
export function NameCardMessage({ text, retry }: { text: string; retry?: { label: string; onRetry: () => void } | undefined }) {
  return (
    <div className="pb-name-card__body pb-name-card__message">
      <Text as="p" size="sm" color="muted" role={retry ? 'alert' : 'status'} className="pb-name-card__message-text">
        {text}
      </Text>
      {retry && (
        <Button variant="neutral" size="sm" onActivate={retry.onRetry}>
          {retry.label}
        </Button>
      )}
    </div>
  );
}
