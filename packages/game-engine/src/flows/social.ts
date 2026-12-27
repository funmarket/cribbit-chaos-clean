import {
  establishManualPrompt,
  validateManualPrompt,
  type EstablishedPrompt
} from '@cribbit/prompts/server';
import { acquirePhysicalDraws, cardFamily } from '../acquisition.ts';
import { settleContinuation } from '../continuation.ts';
import type {
  CanonicalGameState,
  CardInstanceId,
  PlayerId
} from '../state.ts';

export type SocialFamily = 'truth' | 'dare';
export type SocialStage = 'select-target' | 'select-source' | 'manual-prompt' | 'prompt-preview' | 'respond';

export interface CanonicalSocialFlow {
  readonly family: SocialFamily;
  readonly actorPlayerId: PlayerId;
  readonly targetPlayerId: PlayerId | null;
  readonly cardInstanceId: CardInstanceId;
  readonly entry: 'play' | 'forced-draw';
  readonly stage: SocialStage;
  readonly prompt: EstablishedPrompt | null;
  readonly promptPublic: boolean;
  readonly publicResult: 'answered' | 'completed' | 'passed' | 'noped' | null;
}

export interface SocialAuthoritativeInputs {
  readonly actorPlayerId: PlayerId;
  readonly roulettePrompt?: EstablishedPrompt | null;
  readonly entropy?: number;
  readonly nowEpochMs?: number;
}

function otherPlayers(state: CanonicalGameState, actorPlayerId: PlayerId): readonly PlayerId[] {
  return state.players.map((player) => player.playerId).filter((playerId) => playerId !== actorPlayerId);
}

function holdSocialCard(state: CanonicalGameState, actorPlayerId: PlayerId, cardInstanceId: CardInstanceId, entry: 'play' | 'forced-draw'): CanonicalGameState {
  if (entry === 'forced-draw') return state;
  return {
    ...state,
    zones: {
      ...state.zones,
      hands: {
        ...state.zones.hands,
        [actorPlayerId]: (state.zones.hands[actorPlayerId] ?? []).filter((cardId) => cardId !== cardInstanceId)
      },
      pendingForced: [...(state.zones.pendingForced ?? []), cardInstanceId]
    },
    forcedQueue: [
      ...(state.forcedQueue ?? []),
      { cardInstanceId, playerId: actorPlayerId, acquisition: 'voluntary-draw' }
    ]
  };
}

export function beginSocialFlow(input: {
  readonly state: CanonicalGameState;
  readonly family: SocialFamily;
  readonly actorPlayerId: PlayerId;
  readonly cardInstanceId: CardInstanceId;
  readonly entry: 'play' | 'forced-draw';
}): CanonicalGameState {
  const held = holdSocialCard(input.state, input.actorPlayerId, input.cardInstanceId, input.entry);
  return {
    ...held,
    pendingSocial: {
      family: input.family,
      actorPlayerId: input.actorPlayerId,
      targetPlayerId: null,
      cardInstanceId: input.cardInstanceId,
      entry: input.entry,
      stage: 'select-target',
      prompt: null,
      promptPublic: false,
      publicResult: null
    },
    rootFlow: {
      rootFlowId: `${input.family}:${input.cardInstanceId}`,
      stage: {
        stageId: `${input.family}-target:${input.cardInstanceId}`,
        eligibleParticipantIds: [input.actorPlayerId],
        acceptedSubmissions: [],
        pendingParticipantIds: [input.actorPlayerId],
        deadlineId: null,
        completionPolicyRef: input.family === 'truth' ? 'RULE-TRUTH-TARGET-005' : 'RULE-DARE-004'
      },
      continuationIds: []
    },
    winnerBoundary: { status: 'blocked', blockerRefs: ['RULE-CONTINUATION-004'] }
  };
}

export function startNextForcedSocial(state: CanonicalGameState): CanonicalGameState {
  const head = state.forcedQueue?.[0];
  if (!head || state.pendingSocial) return state;
  const familyName = cardFamily(head.cardInstanceId);
  const family = familyName === 'truth' || familyName === 'dare' ? familyName : null;
  if (family === null) return state;
  return beginSocialFlow({
    state,
    family,
    actorPlayerId: head.playerId,
    cardInstanceId: head.cardInstanceId,
    entry: 'forced-draw'
  });
}

function requireSocial(state: CanonicalGameState, family: SocialFamily, stage: SocialStage, actorPlayerId: PlayerId): CanonicalSocialFlow | { readonly reason: string } {
  const flow = state.pendingSocial;
  if (!flow || flow.family !== family) return { reason: 'SOCIAL_FLOW_NOT_ACTIVE' };
  if (flow.stage !== stage) return { reason: 'SOCIAL_STAGE_MISMATCH' };
  if (flow.actorPlayerId !== actorPlayerId && stage !== 'respond') return { reason: 'NOT_SOCIAL_ACTOR' };
  return flow;
}

export function selectSocialTarget(state: CanonicalGameState, family: SocialFamily, actorPlayerId: PlayerId, targetPlayerId: PlayerId): { status: 'accepted'; state: CanonicalGameState } | { status: 'rejected'; reason: string } {
  const flow = requireSocial(state, family, 'select-target', actorPlayerId);
  if ('reason' in flow) return { status: 'rejected', reason: flow.reason };
  if (targetPlayerId === actorPlayerId) return { status: 'rejected', reason: 'SELF_TARGET_FORBIDDEN' };
  if (!otherPlayers(state, actorPlayerId).includes(targetPlayerId)) return { status: 'rejected', reason: 'UNKNOWN_TARGET' };
  return {
    status: 'accepted',
    state: {
      ...state,
      pendingSocial: { ...flow, targetPlayerId, stage: 'select-source' },
      rootFlow: state.rootFlow ? {
        ...state.rootFlow,
        stage: {
          ...state.rootFlow.stage,
          stageId: `${family}-source:${flow.cardInstanceId}`,
          completionPolicyRef: 'RULE-PROMPTS-002'
        }
      } : state.rootFlow
    }
  };
}

export function selectSocialSource(
  state: CanonicalGameState,
  family: SocialFamily,
  actorPlayerId: PlayerId,
  source: 'manual' | 'roulette',
  roulettePrompt: EstablishedPrompt | null | undefined
): { status: 'accepted'; state: CanonicalGameState } | { status: 'rejected'; reason: string } {
  const flow = requireSocial(state, family, 'select-source', actorPlayerId);
  if ('reason' in flow) return { status: 'rejected', reason: flow.reason };
  if (source === 'manual') {
    return {
      status: 'accepted',
      state: {
        ...state,
        pendingSocial: { ...flow, stage: 'manual-prompt' }
      }
    };
  }
  if (!roulettePrompt || roulettePrompt.family !== family) return { status: 'rejected', reason: 'ROULETTE_PROMPT_UNAVAILABLE' };
  return {
    status: 'accepted',
    state: {
      ...state,
      pendingSocial: { ...flow, stage: 'prompt-preview', prompt: roulettePrompt, promptPublic: false }
    }
  };
}

export function submitManualSocialPrompt(
  state: CanonicalGameState,
  family: SocialFamily,
  actorPlayerId: PlayerId,
  text: unknown
): { status: 'accepted'; state: CanonicalGameState } | { status: 'rejected'; reason: string } {
  const flow = requireSocial(state, family, 'manual-prompt', actorPlayerId);
  if ('reason' in flow) return { status: 'rejected', reason: flow.reason };
  const validated = validateManualPrompt(text);
  if (validated.status === 'rejected') return validated;
  const prompt = establishManualPrompt({ family, text: validated.text, authorPlayerId: actorPlayerId });
  return openResponseStage(state, { ...flow, prompt, promptPublic: true, stage: 'respond' });
}

export function commitSocialPrompt(state: CanonicalGameState, actorPlayerId: PlayerId): { status: 'accepted'; state: CanonicalGameState } | { status: 'rejected'; reason: string } {
  const flow = state.pendingSocial;
  if (!flow || flow.stage !== 'prompt-preview') return { status: 'rejected', reason: 'PROMPT_PREVIEW_NOT_ACTIVE' };
  if (flow.actorPlayerId !== actorPlayerId) return { status: 'rejected', reason: 'NOT_SOCIAL_ACTOR' };
  if (!flow.prompt) return { status: 'rejected', reason: 'PROMPT_NOT_ESTABLISHED' };
  return openResponseStage(state, { ...flow, promptPublic: true, stage: 'respond' });
}

function openResponseStage(state: CanonicalGameState, flow: CanonicalSocialFlow): { status: 'accepted'; state: CanonicalGameState } {
  const targetPlayerId = flow.targetPlayerId;
  if (!targetPlayerId) return { status: 'accepted', state };
  return {
    status: 'accepted',
    state: {
      ...state,
      pendingSocial: flow,
      rootFlow: state.rootFlow ? {
        ...state.rootFlow,
        stage: {
          ...state.rootFlow.stage,
          stageId: `${flow.family}-respond:${flow.cardInstanceId}`,
          eligibleParticipantIds: [targetPlayerId],
          pendingParticipantIds: [targetPlayerId],
          completionPolicyRef: flow.family === 'truth' ? 'RULE-TRUTH-TARGET-005' : 'RULE-DARE-004'
        }
      } : state.rootFlow
    }
  };
}

export function rewindSocialPrompt(
  state: CanonicalGameState,
  actorPlayerId: PlayerId,
  roulettePrompt: EstablishedPrompt | null | undefined
): { status: 'accepted'; state: CanonicalGameState } | { status: 'rejected'; reason: string } {
  const flow = state.pendingSocial;
  if (!flow || flow.stage !== 'prompt-preview' || flow.prompt?.source !== 'roulette') {
    return { status: 'rejected', reason: 'REWIND_NOT_ELIGIBLE' };
  }
  if (flow.actorPlayerId !== actorPlayerId) return { status: 'rejected', reason: 'NOT_SOCIAL_ACTOR' };
  if ((state.rewindUsedPlayerIds ?? []).includes(actorPlayerId)) return { status: 'rejected', reason: 'REWIND_ALREADY_USED' };
  if (!roulettePrompt || roulettePrompt.family !== flow.family) return { status: 'rejected', reason: 'ROULETTE_PROMPT_UNAVAILABLE' };
  return {
    status: 'accepted',
    state: {
      ...state,
      rewindUsedPlayerIds: [...(state.rewindUsedPlayerIds ?? []), actorPlayerId],
      pendingSocial: { ...flow, prompt: roulettePrompt, promptPublic: false }
    }
  };
}

function resolveSocialCard(state: CanonicalGameState, flow: CanonicalSocialFlow): CanonicalGameState {
  const pendingForced = (state.zones.pendingForced ?? []).filter((cardId) => cardId !== flow.cardInstanceId);
  const forcedQueue = (state.forcedQueue ?? []).filter((item) => item.cardInstanceId !== flow.cardInstanceId);
  return {
    ...state,
    zones: {
      ...state.zones,
      pendingForced,
      discardPile: [...state.zones.discardPile, flow.cardInstanceId]
    },
    forcedQueue,
    pendingSocial: null,
    rootFlow: null,
    continuations: [],
    winnerBoundary: { status: 'ready' }
  };
}

function finishSocial(state: CanonicalGameState, flow: CanonicalSocialFlow, publicResult: CanonicalSocialFlow['publicResult']): CanonicalGameState {
  const resolved = resolveSocialCard({
    ...state,
    lastSocialResult: {
      family: flow.family,
      actorPlayerId: flow.actorPlayerId,
      targetPlayerId: flow.targetPlayerId,
      publicResult
    }
  }, flow);
  const next = resolved;
  if (next.pendingSocial || (next.forcedQueue?.length ?? 0) > 0) {
    return { ...next, winnerBoundary: { status: 'blocked', blockerRefs: ['RULE-CONTINUATION-004'] } };
  }
  const actorHandEmpty = (next.zones.hands[flow.actorPlayerId] ?? []).length === 0;
  return settleContinuation({
    state: next,
    actorPlayerId: flow.actorPlayerId,
    advanceTurn: !actorHandEmpty,
    checkAllPlayers: true
  });
}

export function completeSocialResponse(
  state: CanonicalGameState,
  family: SocialFamily,
  actorPlayerId: PlayerId,
  mode: 'type' | 'answered-live' | 'speak',
  text?: unknown
): { status: 'accepted'; state: CanonicalGameState } | { status: 'rejected'; reason: string } {
  const flow = state.pendingSocial;
  if (!flow || flow.family !== family || flow.stage !== 'respond') return { status: 'rejected', reason: 'SOCIAL_RESPONSE_NOT_OPEN' };
  if (flow.targetPlayerId !== actorPlayerId) return { status: 'rejected', reason: 'NOT_SOCIAL_TARGET' };
  if (mode === 'type') {
    if (typeof text !== 'string' || text.trim().length === 0) return { status: 'rejected', reason: 'ANSWER_TEXT_REQUIRED' };
  }
  const sealed = {
    ...state,
    sealedAnswers: [
      ...(state.sealedAnswers ?? []),
      {
        family,
        playerId: actorPlayerId,
        mode,
        text: mode === 'type' && typeof text === 'string' ? text.trim() : null
      }
    ]
  };
  return { status: 'accepted', state: finishSocial(sealed, flow, family === 'dare' ? 'completed' : 'answered') };
}

export function passSocialChallenge(
  state: CanonicalGameState,
  family: SocialFamily,
  actorPlayerId: PlayerId
): { status: 'accepted'; state: CanonicalGameState } | { status: 'rejected'; reason: string } {
  const flow = state.pendingSocial;
  if (!flow || flow.family !== family || flow.stage !== 'respond') return { status: 'rejected', reason: 'SOCIAL_RESPONSE_NOT_OPEN' };
  if (flow.targetPlayerId !== actorPlayerId) return { status: 'rejected', reason: 'NOT_SOCIAL_TARGET' };
  const acquired = acquirePhysicalDraws({
    state,
    playerId: actorPlayerId,
    count: 2,
    acquisition: 'penalty-draw'
  });
  if (acquired.status === 'rejected') return acquired;
  return { status: 'accepted', state: finishSocial(acquired.result.state, flow, 'passed') };
}

export function playNopeOnSocial(
  state: CanonicalGameState,
  actorPlayerId: PlayerId,
  cardInstanceId: CardInstanceId
): { status: 'accepted'; state: CanonicalGameState } | { status: 'rejected'; reason: string } {
  const flow = state.pendingSocial;
  if (!flow || flow.stage !== 'respond') return { status: 'rejected', reason: 'NOPE_NOT_ELIGIBLE' };
  if (flow.targetPlayerId !== actorPlayerId) return { status: 'rejected', reason: 'NOT_SOCIAL_TARGET' };
  if (!(state.zones.hands[actorPlayerId] ?? []).includes(cardInstanceId) || !cardInstanceId.startsWith('nope_')) {
    return { status: 'rejected', reason: 'NOPE_CARD_REQUIRED' };
  }
  const consumed: CanonicalGameState = {
    ...state,
    zones: {
      ...state.zones,
      hands: {
        ...state.zones.hands,
        [actorPlayerId]: (state.zones.hands[actorPlayerId] ?? []).filter((cardId) => cardId !== cardInstanceId)
      },
      discardPile: [...state.zones.discardPile, cardInstanceId]
    }
  };
  return { status: 'accepted', state: finishSocial(consumed, flow, 'noped') };
}

export function flagSocialPrompt(
  state: CanonicalGameState,
  actorPlayerId: PlayerId
): { status: 'accepted'; state: CanonicalGameState } | { status: 'rejected'; reason: string } {
  const flow = state.pendingSocial;
  if (!flow?.prompt) return { status: 'rejected', reason: 'NO_ACTIVE_PROMPT' };
  return {
    status: 'accepted',
    state: {
      ...state,
      moderationFlags: [
        ...(state.moderationFlags ?? []),
        { promptId: flow.prompt.promptId, reporterPlayerId: actorPlayerId }
      ]
    }
  };
}
