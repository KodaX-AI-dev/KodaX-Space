import presentation from '../../../../../../extensions/partner-library/expert-presentation.json';

interface ExpertName {
  readonly extensionId: string;
  readonly expert: { readonly id: string; readonly name: string };
}
interface ExpertVisual {
  readonly avatar: string;
  readonly tags: readonly string[];
  readonly method: string;
}
const VISUALS: Readonly<Record<string, ExpertVisual>> = presentation.experts;

/** The picture and the short words of an expert that comes with Space; others have none. */
export const expertVisual = ({ extensionId, expert }: ExpertName): ExpertVisual | undefined =>
  extensionId === 'kodax.partner-library' && Object.hasOwn(VISUALS, expert.id)
    ? VISUALS[expert.id]
    : undefined;

/** Its picture, or else the first letter of its name. The size comes from the class. */
export function PartnerExpertAvatar({
  className,
  ...who
}: ExpertName & { readonly className: string }): JSX.Element {
  const visual = expertVisual(who);
  return visual ? (
    <img
      src={`./expert-avatars/${visual.avatar}.jpg`}
      alt=""
      className={`shrink-0 rounded-full object-cover ${className}`}
    />
  ) : (
    <span
      aria-hidden
      className={`inline-flex shrink-0 items-center justify-center rounded-full bg-accent-soft font-medium text-accent-ink ${className}`}
    >
      {Array.from(who.expert.name)[0]}
    </span>
  );
}
