/**
 * 用户在 renderer 端发出的 prompt 记录。
 * Main 端不会把用户 prompt 通过 push channel 回放——它是 invoke 的入参，单向。
 * Renderer 自己保留一份，与 Runtime live projection 共同构成完整对话。
 */
export type UserImageAttachment =
  | {
      readonly id: string;
      readonly kind: 'image';
      readonly mediaType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
      readonly label?: string;
      readonly bytes?: number;
      readonly status: 'available';
      /**
       * History uses short-lived app:// capabilities; the optimistic live row uses the
       * already-normalized data URL until session.send replaces it with the capability.
       */
      readonly thumbnailUrl: string;
      readonly previewUrl: string;
    }
  | {
      readonly id: string;
      readonly kind: 'image';
      readonly mediaType?: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
      readonly label?: string;
      readonly bytes?: number;
      readonly status: 'missing' | 'unsupported';
    };

export interface UserMessage {
  /** 唯一 id：sessionId + 单调 counter 拼接，保 React key 稳定。*/
  readonly id: string;
  readonly content: string;
  readonly sentAt: number;
  readonly attachments?: readonly UserImageAttachment[];
  /** Stable canonical boundary identity supplied by KodaX Runtime/history. */
  readonly turnId?: string;
  readonly turnUserOrdinal?: number;
  /** Renderer-only admission identity captured from run.started before turnId exists. */
  readonly runtimeRunId?: string;
  /** Composer send-operation identity; deterministically claims this optimistic message
   *  when a live run projection arrives with the same originOperationId (lost-ACK recovery). */
  readonly operationId?: string;
  readonly operationReservation?: SendOperationReservation;
  readonly sendAdmissionSettled?: true;
  /** session.send failed without saying whether the Runtime took it, and the draft went back to
   *  the composer. Hidden until an exact retry or a Runtime projection claims it. */
  readonly sendFailedAmbiguously?: true;
  /** The SDK product view has carried this operation's input, so the view owns its display. */
  readonly productInputObserved?: true;
  readonly canonicalIndex?: number;
  /** Absolute visible turn index before bounded history-window truncation. */
  readonly historyTurnIndex?: number;
  /** Exact persisted turn-end boundary used instead of a page-local turn index. */
  readonly historyBoundary?: {
    readonly boundaryId: string;
    readonly sourceRevision: string;
  };
  /** Canonical persisted transcript provenance (history-only, never used as a React key). */
  readonly entryId?: string;
  readonly parentId?: string | null;
  readonly logicalId?: string;
  readonly sourceEntryId?: string;
  readonly authoritativeEntryId?: string;
  /** Internal idempotency identity for a Runtime-delivered queued prompt. */
  readonly deliveryQueueId?: string;
  readonly deliveryQueueMode?: QueuedUserMessage['queueMode'];
  /** Stable renderer-local identity retained when a queued bubble is promoted before its ACK. */
  readonly sourceQueuedLocalId?: string;
  /** Internal provenance used only to reconcile the session.history/live-stream boundary. */
  readonly restoredFromHistory?: true;
}

export interface QueuedUserMessage {
  readonly recovery?: import('@kodax-space/space-ipc-schema').SpaceSessionLiveProjectionT['queuedInputs'][number]['recovery'];
  readonly admissionError?: SpaceQueueAdmissionError;
  readonly id: string;
  readonly queueId?: string;
  /** Exact session.send operation identity, available before the queue ACK returns. */
  readonly operationId?: string;
  readonly operationReservation?: SendOperationReservation;
  readonly sendAdmissionSettled?: true;
  /** Same as UserMessage.sendFailedAmbiguously. */
  readonly sendFailedAmbiguously?: true;
  readonly content: string;
  readonly matchContent: string;
  readonly attachments?: readonly UserImageAttachment[];
  readonly queueMode: 'interrupt' | 'after-turn';
  readonly status: 'pending-ack' | 'queued' | 'failed';
  readonly withdrawn?: true;
  readonly sentAt: number;
}

export interface SendOperationReservation {
  readonly requestGeneration: number;
}

export type SpaceQueueAdmissionError =
  import('@kodax-space/space-ipc-schema').SpaceSessionLiveProjectionT['queuedInputs'][number]['admissionError'];
