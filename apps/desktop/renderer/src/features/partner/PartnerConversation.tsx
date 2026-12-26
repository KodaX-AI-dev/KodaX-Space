// PartnerConversation — Partner 三栏之中栏：对话 + 输入。
//
// 复用 Coder 的 ConversationStreamV2（transcript，surface 无关，按 currentSessionId 取数）
// 与 BottomBar（输入框，F046 已按 surface 裁剪 Coder 专属控件）。无 Partner session 时
// 显示默认或用户选用的首页布局；用户在 BottomBar 发首条消息 → ensureSession 懒建 surface=partner 会话。
//
// 严格保持单输入框不变式：BottomBar 固定位于第 2 个子槽位，切换 default / centered / compact
// 或扩展禁用回退时绝不卸载或重建 BottomBar 实例。

import { useEffect, useState } from 'react';
import { useAppStore } from '../../store/appStore.js';
import { ConversationStreamV2 } from '../../shell/ConversationStreamV2.js';
import { BottomBar } from '../../shell/BottomBar.js';
import { ExtensionHomeSections } from '../extensions/ExtensionHomeSections.js';
import {
  ExtensionHomeAfterComposer,
  ExtensionHomeBeforeComposer,
  useLiveHomeComposition,
} from '../extensions/ExtensionHomeLayout.js';
import { isNewConversationHomeState } from '../extensions/extensionHome.js';
import { PartnerWelcome, PartnerWelcomeStarters } from './PartnerWelcome.js';

export function PartnerConversation(): JSX.Element {
  const currentSessionId = useAppStore((s) => s.currentSessionId);
  const isHome = isNewConversationHomeState({
    surface: 'partner',
    currentSessionId,
  });
  const [isComposing, setIsComposing] = useState(false);
  const [showBuiltInOverride, setShowBuiltInOverride] = useState(false);
  const { composition, resetDefault } = useLiveHomeComposition('partner', isComposing);
  const isCustomHome = isHome && composition.mode !== 'default';

  useEffect(() => {
    setShowBuiltInOverride(false);
  }, [composition.activeLayout?.installationId, composition.activeLayout?.layoutId, isHome]);

  return (
    <div
      className={`flex-1 flex flex-col min-h-0 min-w-0 relative ${
        isHome
          ? composition.mode === 'compact'
            ? 'overflow-y-auto justify-start py-2'
            : 'overflow-y-auto justify-start py-4'
          : 'overflow-hidden'
      }`}
      data-testid="partner-conversation"
      data-home-mode={isHome ? composition.mode : 'session'}
    >
      {/* Slot 0: Always before composer */}
      <div className={isHome ? 'shrink-0' : 'flex flex-1 min-h-0 flex-col'}>
        {!isHome ? (
          <ConversationStreamV2 key={currentSessionId ?? 'session'} />
        ) : isCustomHome ? (
          <ExtensionHomeBeforeComposer surface="partner" composition={composition} />
        ) : (
          <PartnerWelcome />
        )}
      </div>

      {/* Slot 1: Persistent single <BottomBar /> instance (never unmounted on layout change) */}
      <div
        className={isHome ? 'mx-auto w-full max-w-[784px] shrink-0' : 'shrink-0'}
        onCompositionStartCapture={() => setIsComposing(true)}
        onCompositionEndCapture={() => setIsComposing(false)}
      >
        <BottomBar />
      </div>

      {/* Slot 2: Always after composer */}
      {isHome && (
        <div className="shrink-0">
          {isCustomHome ? (
            <ExtensionHomeAfterComposer
              surface="partner"
              composition={composition}
              builtInContent={<PartnerWelcomeStarters />}
              showBuiltInOverride={showBuiltInOverride}
              onToggleBuiltInOverride={() => setShowBuiltInOverride((prev) => !prev)}
              onResetDefault={resetDefault}
            />
          ) : (
            <>
              <ExtensionHomeSections
                surface="partner"
                sections={composition.sharedSections}
                className="mx-auto w-full max-w-[760px] shrink-0 px-4 pb-6 pt-1"
              />
              <PartnerWelcomeStarters />
            </>
          )}
        </div>
      )}
    </div>
  );
}
