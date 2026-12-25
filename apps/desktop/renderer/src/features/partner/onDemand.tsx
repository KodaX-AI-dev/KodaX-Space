// A part of the window that is brought in the first time it is shown, so that nobody waits at the
// start for an editor or for templates they are not using. From then on it is there at once.

import { createElement, useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { translateMessage } from '../../i18n/I18nProvider.js';

export type OnDemand<Props> = ((props: Props) => ReactNode) & {
  /** Has it brought in ahead of time, when it is clear that it will be shown next. */
  readonly bring: () => Promise<void>;
};

export function onDemand<Props extends object>(
  load: () => Promise<ComponentType<Props>>,
  /** Keeps its place for the moment it takes. */
  meanwhile: ReactNode = null,
): OnDemand<Props> {
  let found: ComponentType<Props> | 'failed' | null = null;
  let coming: Promise<void> | null = null;
  const bring = (): Promise<void> =>
    (coming ??= load().then(
      (part) => {
        found = part;
      },
      (error: unknown) => {
        // A file of the app is gone or damaged. The window does not ask for it a second time.
        console.error('[partner] a part of the window could not be loaded', error);
        found = 'failed';
      },
    ));

  function Part(props: Props): ReactNode {
    const [isHere, setHere] = useState(found !== null);
    useEffect(() => {
      if (isHere) return;
      let isShown = true;
      void bring().then(() => {
        if (isShown) setHere(true);
      });
      return () => {
        isShown = false;
      };
    }, [isHere]);
    if (!isHere || found === null) return meanwhile;
    if (found !== 'failed') return createElement(found, props);
    return (
      <div
        className="flex flex-1 items-center justify-center p-6 text-center text-sm text-fg-secondary"
        role="alert"
      >
        {translateMessage('partner.partFailed')}
      </div>
    );
  }
  return Object.assign(Part, { bring });
}
