export type ProjectionStatus = 'waiting' | 'active' | 'resolved';
export type ProjectionConnection = 'connected' | 'reconnecting' | 'offline';
export type ProjectionDirection = 'clockwise' | 'counterclockwise';
export type ProjectionCardColor = 'lime' | 'orange' | 'cyan' | 'purple' | null;

export interface GameViewCard {
  readonly instanceId: string;
  readonly family: string;
  readonly label: string;
  readonly copy: number;
  readonly color?: Exclude<ProjectionCardColor, null>;
  readonly value?: number;
}

export interface GameViewPlayer {
  readonly playerId: string;
  readonly displayName: string;
  readonly avatarLabel: string;
  readonly cardCount: number;
  readonly seat: number;
  readonly isCurrentTurn: boolean;
  readonly isCurrentPlayer: boolean;
  readonly isHost: boolean;
  readonly connection: ProjectionConnection;
}

export interface GameViewProjection {
  readonly source: 'fixture-preview' | 'server';
  readonly sessionId: string;
  readonly roomName: string;
  readonly modeLabel: string;
  readonly round: number;
  readonly revision: number;
  readonly status: ProjectionStatus;
  readonly connection: ProjectionConnection;
  readonly players: readonly GameViewPlayer[];
  readonly currentPlayer: {
    readonly playerId: string;
    readonly hand: readonly GameViewCard[];
  };
  readonly drawPileCount: number;
  readonly discardCard: GameViewCard | null;
  readonly discardPileCount: number;
  readonly resolvedDiscard: readonly GameViewCard[];
  readonly activeColor: ProjectionCardColor;
  readonly direction: ProjectionDirection;
  readonly currentTurnPlayerId: string | null;
  readonly activeEffect: string | null;
  readonly turnLabel: string;
  readonly winner: { readonly playerId: string; readonly displayName: string } | null;
  readonly canStartGame: boolean;
  readonly availableActions: {
    readonly canDraw: boolean;
    readonly playableCardIds: readonly string[];
    readonly canSelectWildColor: boolean;
    readonly wildColors: readonly Exclude<ProjectionCardColor, null>[];
    readonly canSelectTarget: boolean;
    readonly eligibleTargetIds: readonly string[];
    readonly canSelectPromptSource: boolean;
    readonly canSubmitManualPrompt: boolean;
    readonly canCommitPrompt: boolean;
    readonly canAnswer: boolean;
    readonly canPass: boolean;
    readonly canNope: boolean;
    readonly nopeCardIds: readonly string[];
    readonly canRewind: boolean;
    readonly canFlag: boolean;
    readonly canSelectEffectTarget: boolean;
    readonly canSubmitEffectPrompt: boolean;
    readonly canSelectEffectChoice: boolean;
    readonly effectChoices: readonly string[];
    readonly canAnswerEffect: boolean;
    readonly canRefuseEffect: boolean;
    readonly canVote: boolean;
    readonly voteCandidates: readonly string[];
    readonly canNameAnswerPlayer: boolean;
    readonly eligibleAnswerPlayerIds: readonly string[];
    readonly canDecideReveal: boolean;
    readonly canActivateGhost?: boolean;
    readonly canEndGhostTurn?: boolean;
  };
  readonly effect: {
    readonly family: string;
    readonly stage: string;
    readonly actorPlayerId: string;
    readonly targetPlayerId: string | null;
    readonly secondaryPlayerId: string | null;
    readonly publicPrompt: string | null;
    readonly privatePrompt: string | null;
    readonly publicResult: string | null;
    readonly blockedReason: string | null;
    readonly duelWinnerPlayerId: string | null;
  } | null;
  readonly social: {
    readonly family: 'truth' | 'dare';
    readonly actorPlayerId: string;
    readonly targetPlayerId: string | null;
    readonly stage: string;
    readonly publicPrompt: string | null;
    readonly privatePrompt: string | null;
    readonly publicResult: string | null;
  } | null;
  readonly dueAtEpochMs: number | null;
  readonly duelRecapWins?: Readonly<Record<string, number>>;
}
