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

export interface SelectEffectTargetCommandPayload {
  readonly kind: 'SELECT_EFFECT_TARGET';
  readonly targetPlayerId: string;
}

export interface SubmitEffectPromptCommandPayload {
  readonly kind: 'SUBMIT_EFFECT_PROMPT';
  readonly text: string;
}

export interface AnswerTabooCommandPayload {
  readonly kind: 'ANSWER_TABOO_YES' | 'REFUSE_TABOO';
}

export interface SubmitDigMeAnswerCommandPayload {
  readonly kind: 'SUBMIT_DIG_ME_ANSWER';
  readonly text: string;
}

export interface SubmitReverseConfessionCommandPayload {
  readonly kind: 'SUBMIT_REVERSE_CONFESSION';
  readonly text: string;
}

export interface SelectParanoiaSourceCommandPayload {
  readonly kind: 'SELECT_PARANOIA_PROMPT_SOURCE';
  readonly source: 'manual' | 'roulette';
  readonly text?: string;
}

export interface SelectParanoiaModeCommandPayload {
  readonly kind: 'SELECT_PARANOIA_MODE';
  readonly mode: 'classic' | 'stranger';
}

export interface NameParanoiaAnswerPlayerCommandPayload {
  readonly kind: 'NAME_PARANOIA_ANSWER_PLAYER';
  readonly playerId: string;
}

export interface DecideParanoiaRevealCommandPayload {
  readonly kind: 'DECIDE_PARANOIA_REVEAL';
  readonly reveal: boolean;
}

export interface SubmitParanoiaResponseCommandPayload {
  readonly kind: 'SUBMIT_PARANOIA_RESPONSE';
  readonly text: string;
}

export interface ParanoiaVoteCommandPayload {
  readonly kind: 'PARANOIA_VOTE';
  readonly vote: 'believe' | 'lying';
}

export interface SelectDuelPromptSourceCommandPayload {
  readonly kind: 'SELECT_DUEL_PROMPT_SOURCE';
  readonly text?: string;
}

export interface SelectDuelTimerCommandPayload {
  readonly kind: 'SELECT_DUEL_TIMER';
  readonly timerChoice: string;
}

export interface SubmitDuelResponseCommandPayload {
  readonly kind: 'SUBMIT_DUEL_RESPONSE';
  readonly text: string;
}

export interface MarkDuelAnsweredLiveCommandPayload {
  readonly kind: 'MARK_DUEL_ANSWERED_LIVE';
}

export interface DuelVoteCommandPayload {
  readonly kind: 'DUEL_VOTE';
  readonly candidatePlayerId: string;
}

export interface SelectMachiavelliEffectCommandPayload {
  readonly kind: 'SELECT_MACHIAVELLI_EFFECT';
  readonly choice: string;
}

export interface SelectTruthOrChaosQuestionCommandPayload {
  readonly kind: 'SELECT_TRUTH_OR_CHAOS_QUESTION';
  readonly text: string;
}

export interface SubmitTruthOrChaosChoiceCommandPayload {
  readonly kind: 'SUBMIT_TRUTH_OR_CHAOS_CHOICE';
  readonly choice: 'yes' | 'no';
}

export interface SubmitTruthOrChaosGroupDareCommandPayload {
  readonly kind: 'SUBMIT_TRUTH_OR_CHAOS_GROUP_DARE';
  readonly text: string;
}

export interface SubmitTruthOrChaosGroupDareResponseCommandPayload {
  readonly kind: 'SUBMIT_TRUTH_OR_CHAOS_GROUP_DARE_RESPONSE';
  readonly mode: 'type' | 'speak';
  readonly text: string;
}

export interface MarkTruthOrChaosGroupDareLiveCommandPayload {
  readonly kind: 'MARK_TRUTH_OR_CHAOS_GROUP_DARE_LIVE';
}

export interface RefuseTruthOrChaosGroupDareCommandPayload {
  readonly kind: 'REFUSE_TRUTH_OR_CHAOS_GROUP_DARE';
}

export interface ActivateGhostCommandPayload {
  readonly kind: 'ACTIVATE_GHOST';
}

export interface PassGhostTurnCommandPayload {
  readonly kind: 'PASS_GHOST_TURN';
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
  | ApplyDeadlineTimeoutCommandPayload
  | SelectEffectTargetCommandPayload
  | SubmitEffectPromptCommandPayload
  | AnswerTabooCommandPayload
  | SubmitDigMeAnswerCommandPayload
  | SubmitReverseConfessionCommandPayload
  | SelectParanoiaSourceCommandPayload
  | SelectParanoiaModeCommandPayload
  | NameParanoiaAnswerPlayerCommandPayload
  | DecideParanoiaRevealCommandPayload
  | SubmitParanoiaResponseCommandPayload
  | ParanoiaVoteCommandPayload
  | SelectDuelPromptSourceCommandPayload
  | SelectDuelTimerCommandPayload
  | SubmitDuelResponseCommandPayload
  | MarkDuelAnsweredLiveCommandPayload
  | DuelVoteCommandPayload
  | SelectMachiavelliEffectCommandPayload
  | SelectTruthOrChaosQuestionCommandPayload
  | SubmitTruthOrChaosChoiceCommandPayload
  | SubmitTruthOrChaosGroupDareCommandPayload
  | SubmitTruthOrChaosGroupDareResponseCommandPayload
  | MarkTruthOrChaosGroupDareLiveCommandPayload
  | RefuseTruthOrChaosGroupDareCommandPayload
  | ActivateGhostCommandPayload
  | PassGhostTurnCommandPayload;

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
