// A deck beside the conversation. In Partner the newest version can be edited in place; an older
// version, or a deck shown anywhere else, can be looked at and played.

import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { parseSlideDeck, type SlideDeck } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { useAppStore } from '../../store/appStore.js';
import { useSurfaceStore } from '../../store/surface.js';
import { openDeck, restoreDeck, useDeckDrafts } from './deckDrafts.js';
import { SlidePageView } from './SlidePageView.js';
import { SlideRail } from './SlideRail.js';
import { SlidesEditor } from './SlidesEditor.js';
import { SlidesOutline } from './SlidesOutline.js';
import { nextShown } from './slidePages.js';
import { useOpenPage } from './slideSelection.js';
import { SlideShow } from './SlideShow.js';
import { SlideStage } from './SlideStage.js';
import { SlideViewBar } from './SlideToolbar.js';

interface SlidesViewProps {
  readonly content: string;
  readonly artifactId?: string;
  readonly version?: number;
  /** False for an earlier version, which is only looked at. */
  readonly latest?: boolean;
  readonly onShowLatest?: () => void;
}

export function SlidesView(props: SlidesViewProps): JSX.Element {
  const { t } = useI18n();
  const { content, artifactId, version, latest = true, onShowLatest } = props;
  const stored = useMemo(() => parseSlideDeck(content), [content]);
  const sessionId = useAppStore((state) => state.currentSessionId);
  const inPartner = useSurfaceStore((state) => state.currentSurface === 'partner');
  const draft = useDeckDrafts((state) => (artifactId ? state.drafts[artifactId] : undefined));
  const mine = inPartner && sessionId !== null && artifactId !== undefined && version !== undefined;

  // Before it is painted, so a new version never shows the old page first.
  useLayoutEffect(() => {
    if (mine && latest) openDeck(artifactId, sessionId, version, content);
  }, [mine, latest, artifactId, sessionId, version, content]);

  if (!stored)
    return (
      <div className="flex flex-1 items-center justify-center p-4 text-center text-xs text-fg-muted">
        {t('slides.unreadable')}
      </div>
    );
  // The editor stays through every new version: what is open and how close it is must not reset.
  if (mine && latest && draft) {
    const Hand = draft.deck.planning ? SlidesOutline : SlidesEditor;
    return <Hand key={artifactId} id={artifactId} sessionId={sessionId} />;
  }
  return (
    <SlidesReader
      deck={stored}
      deckKey={artifactId ?? ''}
      notice={
        mine && !latest && draft ? (
          <div className="slides-bar absolute left-3 top-3 gap-2.5 pl-3 text-xs text-fg-secondary">
            {t('slides.edit.oldVersion')}
            <button
              type="button"
              onClick={() => {
                restoreDeck(artifactId, stored);
                onShowLatest?.();
              }}
              className="btn-accent h-7 rounded-md px-2.5"
            >
              {t('slides.edit.restore')}
            </button>
          </div>
        ) : undefined
      }
    />
  );
}

function SlidesReader({
  deck,
  deckKey,
  notice,
}: {
  readonly deck: SlideDeck;
  readonly deckKey: string;
  readonly notice?: ReactNode;
}): JSX.Element {
  const [index, open] = useOpenPage(deckKey, deck);
  const [playing, setPlaying] = useState<number | null>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  const [percent, setPercent] = useState(1);
  const root = useRef<HTMLDivElement | null>(null);
  return (
    <div ref={root} tabIndex={-1} className="slides-frame" data-testid="slides-view">
      <SlideRail deck={deck} index={index} onOpen={open} />
      <SlideStage
        zoom={zoom}
        onZoom={setZoom}
        onPercent={setPercent}
        over={
          <>
            {notice}
            <SlideViewBar
              index={index}
              count={deck.pages.length}
              percent={percent}
              fits={zoom === null}
              onGo={open}
              onPlay={(start) => setPlaying(start ? (nextShown(deck, -1, 1) ?? 0) : index)}
              onZoom={setZoom}
            />
          </>
        }
      >
        <div className="overflow-hidden rounded-[5px] shadow-[0_10px_30px_rgb(20_28_40/0.10)]">
          <SlidePageView
            page={deck.pages[index]!}
            styleId={deck.style}
            number={index + 1}
            brand={deck.brand}
          />
        </div>
      </SlideStage>
      {playing !== null && (
        <SlideShow
          deck={deck}
          from={playing}
          onClose={(at) => {
            setPlaying(null);
            open(at);
            root.current?.focus();
          }}
        />
      )}
    </div>
  );
}
