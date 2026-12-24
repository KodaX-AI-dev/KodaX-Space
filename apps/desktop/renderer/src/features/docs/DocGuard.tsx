// When the text editor fails, only the document is taken out of the window, and it can be opened
// again: what was written is kept outside of the editor.

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { translateMessage } from '../../i18n/I18nProvider.js';

export class DocGuard extends Component<
  { readonly children: ReactNode },
  { readonly failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError(): { readonly failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('[docs] the editor failed', { error, componentStack: info.componentStack });
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div
        className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-fg-secondary"
        role="alert"
      >
        {translateMessage('docs.failed')}
        <button
          type="button"
          onClick={() => this.setState({ failed: false })}
          className="btn-accent h-8 rounded-md px-3 text-xs"
        >
          {translateMessage('docs.reopen')}
        </button>
      </div>
    );
  }
}
