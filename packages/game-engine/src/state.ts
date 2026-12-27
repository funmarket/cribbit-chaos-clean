export type GameId = string;
export type PlayerId = string;
export type CardInstanceId = string;
export type RootFlowId = string;
export type StageId = string;
export type ContinuationId = string;
export type EffectId = string;
export type DeadlineId = string;
export type SubmissionId = string;

export type CanonicalGamePhase = 'waiting' | 'active' | 'resolved';
export type CanonicalDirection = 'clockwise' | 'counterclockwise';
export type CanonicalCardColor = 'lime' | 'orange' | 'cyan' | 'purple' | null;

export interface CanonicalPlayerState {
  readonly playerId: PlayerId;
  readonly seat: number;
  readonly displayName?: string;
}

export interface CanonicalTurnState {
  readonly currentPlayerId: PlayerId;
  readonly direction: CanonicalDirection;
  readonly activeColor: CanonicalCardColor;
  readonly round: number;
}

export interface CanonicalGameLifecycle {
  readonly phase: CanonicalGamePhase;
  readonly hostPlayerId: PlayerId | null;
}

export interface CanonicalZones {
  readonly drawPile: readonly CardInstanceId[];
  readonly discardPile: readonly CardInstanceId[];
  readonly hands: Readonly<Record<PlayerId, readonly CardInstanceId[]>>;
  /** Cards drawn into the forced-on-draw FIFO and not yet resolved. */
  readonly pendingForced?: readonly CardInstanceId[];
}

export type ForcedAcquisitionKind = 'voluntary-draw' | 'penalty-draw';

export interface CanonicalForcedQueueItem {
  readonly cardInstanceId: CardInstanceId;
  readonly playerId: PlayerId;
  readonly acquisition: ForcedAcquisitionKind;
}

export interface CanonicalSealedSubmission {
  readonly submissionId: SubmissionId;
  readonly participantId: PlayerId;
  readonly payload: unknown;
}

export interface CanonicalParticipantStage {
  readonly stageId: StageId;
  readonly eligibleParticipantIds: readonly PlayerId[];
  readonly acceptedSubmissions: readonly CanonicalSealedSubmission[];
  readonly pendingParticipantIds: readonly PlayerId[];
  readonly deadlineId: DeadlineId | null;
  readonly completionPolicyRef: string;
}

export interface CanonicalRootFlow {
  readonly rootFlowId: RootFlowId;
  readonly stage: CanonicalParticipantStage;
  readonly continuationIds: readonly ContinuationId[];
}

export interface CanonicalContinuation {
  readonly continuationId: ContinuationId;
  readonly rootFlowId: RootFlowId;
  readonly suspendedStageId: StageId;
  readonly resumeStageId: StageId;
}

export type RecipientScope =
  | { readonly kind: 'public' }
  | { readonly kind: 'players'; readonly playerIds: readonly PlayerId[] };

export interface CanonicalPersistentEffect {
  readonly effectId: EffectId;
  readonly effectKind: string;
  readonly sourceCardInstanceId: CardInstanceId | null;
  readonly subjectPlayerIds: readonly PlayerId[];
  readonly deadlineId: DeadlineId | null;
  readonly audience: RecipientScope;
}

export interface CanonicalDeadline {
  readonly deadlineId: DeadlineId;
  readonly dueAtEpochMs: number;
  readonly owner:
    | { readonly kind: 'root-flow'; readonly refId: RootFlowId }
    | { readonly kind: 'stage'; readonly refId: StageId }
    | { readonly kind: 'persistent-effect'; readonly refId: EffectId };
  readonly audience: RecipientScope;
}

export type WinnerBoundaryState =
  | { readonly status: 'blocked'; readonly blockerRefs: readonly string[] }
  | { readonly status: 'ready' }
  | { readonly status: 'declared'; readonly winnerPlayerId: PlayerId };

export interface CanonicalGameState {
  readonly gameId: GameId;
  readonly revision: number;
  readonly players: readonly CanonicalPlayerState[];
  readonly zones: CanonicalZones;
  readonly rootFlow: CanonicalRootFlow | null;
  readonly continuations: readonly CanonicalContinuation[];
  readonly persistentEffects: readonly CanonicalPersistentEffect[];
  readonly deadlines: readonly CanonicalDeadline[];
  readonly winnerBoundary: WinnerBoundaryState;
  readonly lifecycle?: CanonicalGameLifecycle;
  readonly turn?: CanonicalTurnState | null;
  readonly forcedQueue?: readonly CanonicalForcedQueueItem[];
  readonly pendingWild?: { readonly actorPlayerId: PlayerId; readonly cardInstanceId: CardInstanceId } | null;
  readonly pendingSocial?: {
    readonly family: 'truth' | 'dare';
    readonly actorPlayerId: PlayerId;
    readonly targetPlayerId: PlayerId | null;
    readonly cardInstanceId: CardInstanceId;
    readonly entry: 'play' | 'forced-draw';
    readonly stage: 'select-target' | 'select-source' | 'manual-prompt' | 'prompt-preview' | 'respond';
    readonly prompt: {
      readonly promptId: string;
      readonly family: 'truth' | 'dare';
      readonly text: string;
      readonly source: 'original' | 'manual' | 'roulette';
      readonly authorPlayerId: string | null;
    } | null;
    readonly promptPublic: boolean;
    readonly publicResult: 'answered' | 'completed' | 'passed' | 'noped' | null;
  } | null;
  readonly rewindUsedPlayerIds?: readonly PlayerId[];
  readonly sealedAnswers?: readonly {
    readonly family: 'truth' | 'dare' | 'truth_or_chaos' | 'reverse_confession';
    readonly playerId: PlayerId;
    readonly mode: 'type' | 'answered-live' | 'speak';
    readonly text: string | null;
  }[];
  readonly moderationFlags?: readonly {
    readonly promptId: string;
    readonly reporterPlayerId: PlayerId;
  }[];
  readonly lastSocialResult?: {
    readonly family: 'truth' | 'dare';
    readonly actorPlayerId: PlayerId;
    readonly targetPlayerId: PlayerId | null;
    readonly publicResult: 'answered' | 'completed' | 'passed' | 'noped' | null;
  } | null;
  readonly pendingEffect?: CanonicalPendingEffect | null;
  readonly runtimeCards?: Readonly<Record<CardInstanceId, { readonly family: string; readonly sourceCardInstanceId?: CardInstanceId }>>;
  readonly removedCardIds?: readonly CardInstanceId[];
  readonly convertedSkipToDraw?: boolean;
  readonly chaosReverseActive?: boolean;
  readonly lastChaosResult?: {
    readonly actorPlayerId: PlayerId;
    readonly chaosEffect: 'blind_swap' | 'reverse_order';
    readonly cardInstanceId: CardInstanceId;
  } | null;
  readonly lastTruthOrChaosResult?: {
    readonly actorPlayerId: PlayerId;
    readonly cardInstanceId: CardInstanceId;
    readonly outcome: 'unanimous' | 'group-dare-resolved';
  } | null;
  readonly lastReverseConfessionResult?: {
    readonly actorPlayerId: PlayerId;
    readonly targetPlayerId: PlayerId;
    readonly cardInstanceId: CardInstanceId;
    readonly publicResult: 'confessed';
  } | null;
  readonly lastDuelResult?: {
    readonly challengerPlayerId: PlayerId;
    readonly opponentPlayerId: PlayerId | null;
    readonly winnerPlayerId: PlayerId | null;
    readonly outcome: 'unique-top' | 'tie' | 'no-voters' | 'two-player' | 'timeout';
  } | null;
  readonly duelRecapWins?: Readonly<Record<PlayerId, number>>;
  readonly ghostTurnsRemaining?: Readonly<Record<PlayerId, number>>;
}

export interface CanonicalPendingEffect {
  readonly family: string;
  readonly actorPlayerId: PlayerId;
  readonly cardInstanceId: CardInstanceId;
  readonly entry: 'play' | 'forced-draw';
  readonly stage: string;
  readonly targetPlayerId: PlayerId | null;
  readonly secondaryPlayerId: PlayerId | null;
  readonly promptText: string | null;
  readonly mode: string | null;
  readonly votes: Readonly<Record<PlayerId, string>>;
  readonly answers: Readonly<Record<PlayerId, string>>;
  readonly chaosEffect: 'blind_swap' | 'reverse_order' | null;
  readonly blockedReason: string | null;
}
