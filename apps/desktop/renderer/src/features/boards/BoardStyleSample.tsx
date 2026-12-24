import { boardStyle, boardTint, type BoardStyleId } from '@kodax-space/space-ipc-schema';

/** A look in a few strokes: two notes, a shape and a line. */
export function BoardStyleSample({ id }: { readonly id: BoardStyleId }): JSX.Element {
  const style = boardStyle(id);
  const [first, second, third] = style.order.map((color) => boardTint(color, style));
  return (
    <svg
      viewBox="0 0 120 68"
      className="block w-full rounded-md border border-border-default bg-white"
      aria-hidden
    >
      <rect x={10} y={11} width={27} height={21} rx={1.5} fill={first!.note} />
      <rect x={10} y={37} width={27} height={21} rx={1.5} fill={second!.note} />
      <path d="M46 34H64" stroke={style.line} strokeWidth={1.5} />
      <path d="M60.5 30.5L64 34L60.5 37.5" stroke={style.line} strokeWidth={1.5} fill="none" />
      <rect
        x={68}
        y={13}
        width={42}
        height={16}
        rx={4}
        fill={first!.full}
        stroke={first!.line}
        strokeWidth={0.8}
      />
      <rect
        x={68}
        y={39}
        width={42}
        height={16}
        rx={4}
        fill={third!.soft}
        stroke={third!.line}
        strokeWidth={1.1}
      />
    </svg>
  );
}
