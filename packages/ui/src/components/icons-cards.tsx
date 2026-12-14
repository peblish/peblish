import { Ban, Flag, ShieldBan, type LucideProps } from 'lucide-react';

// Glyphs added by the hover cards' menus (name-card-body.tsx), re-exported from icons.tsx as one group, drawn as its icons are.

type IconProps = Omit<LucideProps, 'ref'>;

export const FlagIcon = (props: IconProps) => <Flag size="1em" focusable="false" {...props} />;
export const BanIcon = (props: IconProps) => <Ban size="1em" focusable="false" {...props} />;
export const ShieldBanIcon = (props: IconProps) => <ShieldBan size="1em" focusable="false" {...props} />;
