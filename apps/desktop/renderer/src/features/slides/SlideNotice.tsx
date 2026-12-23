import { LoaderCircle } from 'lucide-react';

/** One line over the desk: what the agent is doing, or what is waiting for it. */
export function SlideNotice({
  text,
  act,
  run,
  drop,
  busy,
}: {
  readonly text: string;
  readonly act?: string;
  readonly run?: () => void;
  readonly drop?: { readonly label: string; readonly run: () => void };
  readonly busy: boolean;
}): JSX.Element {
  return (
    <div
      className="slides-bar slides-quick max-w-[calc(100%-24px)] gap-2.5 !pl-3 text-xs text-fg-secondary"
      role="status"
      data-testid="slide-notice"
    >
      {busy && <LoaderCircle className="h-3.5 w-3.5 shrink-0 animate-spin text-[#2f6fd6]" />}
      <span className="min-w-0 truncate pr-1.5">{text}</span>
      {drop && (
        <button type="button" onClick={drop.run} className="slide-tool">
          {drop.label}
        </button>
      )}
      {act && (
        <button type="button" onClick={run} className="btn-accent h-7 shrink-0 rounded-md px-2.5">
          {act}
        </button>
      )}
    </div>
  );
}
