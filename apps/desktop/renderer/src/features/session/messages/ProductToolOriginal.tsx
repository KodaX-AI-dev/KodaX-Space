import { useEffect, useRef, useState } from 'react';
import type { SessionProductItem } from '@kodax-space/space-ipc-schema';
import { readProductItemText } from '../../../lib/productItemContent.js';
import { useAppStore } from '../../../store/appStore.js';
import { useI18n } from '../../../i18n/I18nProvider.js';

/** Saved results are read only through the exact Host tool item, never its path or a search hit. */
function useOriginalToolBody(item: SessionProductItem) {
  const sessionId = useAppStore((state) => state.currentSessionId);
  const [text, setText] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  useEffect(() => {
    generation.current += 1;
    setText(undefined);
    setError(undefined);
    setBusy(false);
    return () => {
      generation.current += 1;
    };
  }, [sessionId, item.id, item.tool?.outputSaved]);

  async function read(): Promise<void> {
    if (!sessionId || busy) return;
    const owner = generation.current;
    setBusy(true);
    setError(undefined);
    try {
      const body = await readOriginal(item, sessionId);
      if (generation.current === owner) setText(body);
    } catch (failure) {
      if (generation.current === owner)
        setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (generation.current === owner) setBusy(false);
    }
  }
  return { text, error, busy, read };
}

async function readOriginal(item: SessionProductItem, sessionId: string) {
  return readProductItemText(
    item,
    async (cursor) => {
      const reply = await window.kodaxSpace!.invoke('session.productItem', {
        sessionId,
        itemId: item.id,
        part: 'output',
        ...(cursor !== undefined ? { cursor } : {}),
      });
      if (!reply.ok) throw new Error(reply.error.message);
      return reply.data;
    },
    'output',
  );
}

export function ProductToolOriginal({ item }: { item: SessionProductItem }): JSX.Element {
  const { t } = useI18n();
  const { text, error, busy, read } = useOriginalToolBody(item);
  return (
    <section data-testid="tool-original">
      <button
        type="button"
        disabled={busy}
        className="text-info underline"
        onClick={() => {
          void read();
        }}
      >
        {t(busy ? 'message.originalLoading' : 'message.originalRead')}
      </button>
      {error && (
        <p role="alert" className="text-danger">
          {t('message.originalFailed')} {error}
        </p>
      )}
      {text !== undefined && (
        <pre
          className="max-h-96 overflow-auto whitespace-pre-wrap break-words mt-2"
          data-testid="tool-original-body"
        >
          {text}
        </pre>
      )}
    </section>
  );
}
