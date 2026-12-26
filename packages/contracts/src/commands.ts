export interface DrawCardCommandPayload {
  readonly kind: 'DRAW_CARD';
}

export interface PlayCardCommandPayload {
  readonly kind: 'PLAY_CARD';
  readonly cardInstanceId: string;
}

export interface SelectWildColorCommandPayload {
  readonly kind: 'SELECT_WILD_COLOR';
  readonly color: 'lime' | 'orange' | 'cyan' | 'purple';
}

export interface SelectSocialTargetCommandPayload {
  readonly kind: 'SELECT_TRUTH_TARGET' | 'SELECT_DARE_TARGET';
  readonly targetPlayerId: string;
}

export interface SelectSocialPromptSourceCommandPayload {
  readonly kind: 'SELECT_TRUTH_PROMPT_SOURCE' | 'SELECT_DARE_PROMPT_SOURCE';
  readonly source: 'manual' | 'roulette';
}

export interface SubmitSocialManualPromptCommandPayload {
  readonly kind: 'SUBMIT_TRUTH_MANUAL_PROMPT' | 'SUBMIT_DARE_MANUAL_PROMPT';
  readonly text: string;
}

export interface CommitSocialPromptCommandPayload {
  readonly kind: 'COMMIT_SOCIAL_PROMPT';
}

export interface SubmitTruthAnswerCommandPayload {
  readonly kind: 'SUBMIT_TRUTH_ANSWER';
  readonly mode: 'type' | 'speak';
  readonly text: string;
}

export interface MarkTruthAnsweredLiveCommandPayload {
  readonly kind: 'MARK_TRUTH_ANSWERED_LIVE';
}

export interface PassTruthCommandPayload {
  readonly kind: 'PASS_TRUTH';
}

export interface SubmitDareResponseCommandPayload {
  readonly kind: 'SUBMIT_DARE_RESPONSE';
  readonly mode: 'type' | 'speak';
  readonly text: string;
}

export interface MarkDareCompletedLiveCommandPayload {
  readonly kind: 'MARK_DARE_COMPLETED_LIVE';
}

export interface PassDareCommandPayload {
  readonly kind: 'PASS_DARE';
}

export interface PlayNopeCommandPayload {
  readonly kind: 'PLAY_NOPE';
  readonly cardInstanceId: string;
}

export interface RewindPromptCommandPayload {
  readonly kind: 'REWIND_PROMPT';
}

export interface FlagPromptCommandPayload {
  readonly kind: 'FLAG_PROMPT';
}

export interface ApplyDeadlineTimeoutCommandPayload {
  readonly kind: 'APPLY_DEADLINE_TIMEOUT';
  readonly deadlineId: string;
}

export type KnownGameCommandPayload =
  | DrawCardCommandPayload
  | PlayCardCommandPayload
  | SelectWildColorCommandPayload
  | SelectSocialTargetCommandPayload
  | SelectSocialPromptSourceCommandPayload
  | SubmitSocialManualPromptCommandPayload
  | CommitSocialPromptCommandPayload
  | SubmitTruthAnswerCommandPayload
  | MarkTruthAnsweredLiveCommandPayload
  | PassTruthCommandPayload
  | SubmitDareResponseCommandPayload
  | MarkDareCompletedLiveCommandPayload
  | PassDareCommandPayload
  | PlayNopeCommandPayload
  | RewindPromptCommandPayload
  | FlagPromptCommandPayload
  | ApplyDeadlineTimeoutCommandPayload;

export interface UnknownGameCommandPayload {
  readonly kind: string;
  readonly [key: string]: unknown;
}

export type GameCommandPayload = KnownGameCommandPayload | UnknownGameCommandPayload;

export interface GameCommandEnvelope<
  Command extends GameCommandPayload = GameCommandPayload
> {
  readonly commandId: string;
  readonly commandFingerprint: string;
  readonly sessionId: string;
  readonly expectedRevision: number;
  readonly command: Command;
}

export interface AcceptedCommandReceipt {
  readonly commandId: string;
  readonly commandFingerprint: string;
  readonly sessionId: string;
  readonly actorPlayerId: string;
  readonly acceptedRevision: number;
}

export type CommandRejectionCode =
  | 'UNAUTHENTICATED'
  | 'SESSION_NOT_FOUND'
  | 'NOT_SESSION_MEMBER'
  | 'COMMAND_ID_CONFLICT'
  | 'STALE_REVISION'
  | 'ENGINE_REJECTED';

export type CommandServiceResult<Projection> =
  | {
      readonly status: 'accepted';
      readonly receipt: AcceptedCommandReceipt;
      readonly projection: Projection;
    }
  | {
      readonly status: 'rejected';
      readonly code: CommandRejectionCode;
      readonly reason?: string;
      readonly currentRevision?: number;
    };
