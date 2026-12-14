import { useSyncExternalStore, type ComponentType, type ReactNode } from 'react';
import { CheckIcon, ChevronDown, type IconProps } from './icons.tsx';
import { Menu } from './menu.tsx';
import { Text } from './text.tsx';

/** One choice in a feed menu: its id, its name and, for the trigger and the list, its glyph. */
export interface MenuChoice<Id extends string> {
  id: Id;
  label: string;
  icon?: ComponentType<IconProps>;
}

export interface FeedMenuLabels {
  /** The list's name: "Sort", "View". */
  group: string;
  /** Read after the current choice, since Mux's Menu has no checked items yet: "current". */
  current: string;
  /** The trigger's name, with what is chosen: "Sort: Top, Week", "View: Classic". */
  trigger: string;
}

/**
 * A choice in the list: its glyph, its name and, when it is the one in force, a tick and "current"
 * as the item's description (hidden). The description's element is always there: React Aria looks
 * for it only when the item mounts. Mux gap: Menu has no checked or radio items yet (m-collections).
 */
function Choice({ choice, current, labels }: { choice: MenuChoice<string>; current: boolean; labels: FeedMenuLabels }) {
  const Icon = choice.icon;
  return (
    <span className="pb-feed-menu__choice">
      {Icon && <Icon className="pb-feed-menu__choice-icon" />}
      <Text className="pb-feed-menu__choice-label">{choice.label}</Text>
      <Text slot="description" className="pb-sr">
        {current ? labels.current : ''}
      </Text>
      {current && <CheckIcon className="pb-feed-menu__check" />}
    </span>
  );
}

/** The frame's phone width (shell.css), where the header gives way to the phone's bars. */
const phone = '(max-width: 859.98px)';
const watchPhone = (change: () => void) => {
  const query = matchMedia(phone);
  query.addEventListener('change', change);
  return () => query.removeEventListener('change', change);
};

/** Whether the window is phone width; false on the server, which cannot know. */
function usePhone() {
  return useSyncExternalStore(
    watchPhone,
    () => matchMedia(phone).matches,
    () => false,
  );
}

/**
 * The trigger, a ghost Mux trigger: the glyph of the choice in force, its name and a chevron, squared to the
 * glyph alone on a phone (the name kept as its label); or with `iconOnly` the glyph alone at every width. The
 * server draws Mux's `narrow` form, which squares itself on a viewport 30rem wide or narrower, so a small
 * phone's first paint is square too; once hydrated, the frame's 860px width picks `square`. Disabled until
 * the page has hydrated: Mux's menus need scripts.
 */
function Trigger({
  icon: Icon,
  labels,
  disabled,
  iconOnly,
  children,
}: {
  icon?: ComponentType<IconProps> | undefined;
  labels: FeedMenuLabels;
  disabled?: boolean | undefined;
  iconOnly?: boolean | undefined;
  children?: ReactNode;
}) {
  const compact = usePhone();
  const glyph = Icon ? <Icon /> : <ChevronDown />;
  if (iconOnly) {
    return (
      <Menu.Trigger iconOnly aria-label={labels.trigger} disabled={disabled}>
        {glyph}
      </Menu.Trigger>
    );
  }
  return (
    <Menu.Trigger
      variant="ghost"
      iconOnly={compact ? 'square' : 'narrow'}
      icon={glyph}
      trailingIcon={<ChevronDown />}
      aria-label={labels.trigger}
      disabled={disabled}
    >
      {children}
    </Menu.Trigger>
  );
}

/** The view's choices, as a section of the sort menu where the bar has no room for a View menu of its own. */
export interface ViewSection<View extends string> {
  title: string;
  views: readonly MenuChoice<View>[];
  view: View;
  onChange: (view: View) => void;
}

export interface SortMenuProps<Sort extends string, Period extends string, View extends string = string> {
  sorts: readonly MenuChoice<Sort>[];
  sort: Sort;
  /** The sort that takes a period (Top): its item opens the periods as a submenu. */
  periodSort: Sort;
  periods: readonly MenuChoice<Period>[];
  period: Period;
  labels: FeedMenuLabels & { periodGroup: string };
  /** A new sort, or the period sort with a period. */
  onChange: (sort: Sort, period?: Period) => void;
  disabled?: boolean;
  /** The view's choices after the sorts, in a section of their own. */
  viewSection?: ViewSection<View>;
  /** The trigger is the sort's glyph alone at every width; otherwise it names the sort, glyph alone on a phone. */
  iconOnly?: boolean;
  className?: string;
}

/**
 * A feed's sort (Commons' header menu): Hot, New, Old, and Top with its periods in a submenu. The
 * trigger names the sort in force and, for Top, its period ("Top Week").
 */
export function SortMenu<Sort extends string, Period extends string, View extends string = string>({
  sorts,
  sort,
  periodSort,
  periods,
  period,
  labels,
  onChange,
  disabled,
  viewSection,
  iconOnly,
  className,
}: SortMenuProps<Sort, Period, View>) {
  const current = sorts.find((choice) => choice.id === sort);
  const currentPeriod = periods.find((choice) => choice.id === period);
  return (
    <Menu.Root className={className}>
      <Trigger icon={current?.icon} labels={labels} disabled={disabled} iconOnly={iconOnly}>
        {current?.label}
        {sort === periodSort && currentPeriod && ` ${currentPeriod.label}`}
      </Trigger>
      <Menu.Popup placement="bottom-end">
        <Menu.List aria-label={labels.group}>
          {sorts.map((choice) =>
            choice.id === periodSort ? (
              <Menu.Submenu key={choice.id}>
                <Menu.Item id={choice.id} textValue={choice.label}>
                  <Choice choice={choice} current={choice.id === sort} labels={labels} />
                </Menu.Item>
                <Menu.Popup>
                  <Menu.List aria-label={labels.periodGroup}>
                    {periods.map((option) => (
                      <Menu.Item
                        key={option.id}
                        id={`${choice.id}-${option.id}`}
                        textValue={option.label}
                        onAction={() => onChange(choice.id, option.id)}
                      >
                        <Choice choice={option} current={sort === periodSort && option.id === period} labels={labels} />
                      </Menu.Item>
                    ))}
                  </Menu.List>
                </Menu.Popup>
              </Menu.Submenu>
            ) : (
              <Menu.Item key={choice.id} id={choice.id} textValue={choice.label} onAction={() => onChange(choice.id)}>
                <Choice choice={choice} current={choice.id === sort} labels={labels} />
              </Menu.Item>
            ),
          )}
          {viewSection && (
            <>
              <Menu.Separator />
              <Menu.Section title={viewSection.title}>
                {viewSection.views.map((choice) => (
                  <Menu.Item
                    key={choice.id}
                    id={`view-${choice.id}`}
                    textValue={choice.label}
                    onAction={() => viewSection.onChange(choice.id)}
                  >
                    <Choice choice={choice} current={choice.id === viewSection.view} labels={labels} />
                  </Menu.Item>
                ))}
              </Menu.Section>
            </>
          )}
        </Menu.List>
      </Menu.Popup>
    </Menu.Root>
  );
}

export interface ViewMenuProps<View extends string> {
  views: readonly MenuChoice<View>[];
  view: View;
  labels: FeedMenuLabels;
  onChange: (view: View) => void;
  disabled?: boolean;
  className?: string;
}

/** A feed's view (Card, Classic, Compact) as Commons' header menu: the trigger is the view's glyph alone. */
export function ViewMenu<View extends string>({ views, view, labels, onChange, disabled, className }: ViewMenuProps<View>) {
  const current = views.find((choice) => choice.id === view);
  return (
    <Menu.Root className={className}>
      <Trigger icon={current?.icon} labels={labels} disabled={disabled} iconOnly />
      <Menu.Popup placement="bottom-end">
        <Menu.List aria-label={labels.group}>
          {views.map((choice) => (
            <Menu.Item key={choice.id} id={choice.id} textValue={choice.label} onAction={() => onChange(choice.id)}>
              <Choice choice={choice} current={choice.id === view} labels={labels} />
            </Menu.Item>
          ))}
        </Menu.List>
      </Menu.Popup>
    </Menu.Root>
  );
}
