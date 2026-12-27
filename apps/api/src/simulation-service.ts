import type { AcceptedCommandReceipt, GameCommandPayload } from '@cribbit/contracts';
import {
  isExecutableCardPlay,
  projectGameView,
  resolvePlayableEngineCommand,
  runEngineTransition,
  type CanonicalGameState
} from '@cribbit/game-engine';
import { selectRoulettePrompt } from '@cribbit/prompts/server';

import type { CommandTransactionPort } from './ports.ts';

function fingerprint(command: GameCommandPayload): string {
  return JSON.stringify(command, Object.keys(command).sort());
}

function effectActor(state: CanonicalGameState): string | null {
  const effect = state.pendingEffect;
  if (!effect) return null;
  if (effect.family === 'hijack' && effect.stage === 'takeover') return effect.targetPlayerId;
  if (effect.stage === 'name-answer-player' || (effect.stage === 'respond' && effect.family !== 'duel')) return effect.targetPlayerId;
  if (effect.stage === 'classic-decision') return effect.secondaryPlayerId;
  if (effect.stage === 'opponent-answer') return effect.targetPlayerId;
  if (effect.stage === 'consensus' && effect.family === 'truth_or_chaos') {
    return state.players.map((player) => player.playerId).find((playerId) => playerId !== effect.actorPlayerId && !effect.answers[playerId]) ?? null;
  }
  if (effect.stage === 'group-dare-respond' && effect.family === 'truth_or_chaos') {
    return state.players.map((player) => player.playerId).find((playerId) => playerId !== effect.actorPlayerId && !effect.votes[playerId]) ?? null;
  }
  if (effect.stage === 'vote') {
    return state.players.map((player) => player.playerId).find((playerId) => !effect.votes[playerId] && playerId !== effect.targetPlayerId && (effect.family !== 'duel' || playerId !== effect.actorPlayerId)) ?? null;
  }
  return effect.actorPlayerId;
}

function botCommand(state: CanonicalGameState, actorPlayerId: string): GameCommandPayload {
  if (state.pendingWild?.actorPlayerId === actorPlayerId) {
    return { kind: 'SELECT_WILD_COLOR', color: 'lime' };
  }
  const effect = state.pendingEffect;
  if (effect) {
    const other = state.players.map((player) => player.playerId).find((playerId) => playerId !== actorPlayerId) ?? actorPlayerId;
    if (effect.family === 'hijack' && effect.stage === 'takeover') {
      const hand = state.zones.hands[actorPlayerId] ?? [];
      const playable = hand.find((cardInstanceId) => isExecutableCardPlay(state, actorPlayerId, cardInstanceId));
      return playable ? { kind: 'PLAY_CARD', cardInstanceId: playable } : { kind: 'DRAW_CARD' };
    }
    if (effect.stage === 'select-target') return { kind: 'SELECT_EFFECT_TARGET', targetPlayerId: other };
    if (effect.stage === 'prompt') return { kind: 'SUBMIT_EFFECT_PROMPT', text: 'Please answer this table prompt now.' };
    if (effect.stage === 'select-source' && effect.family === 'paranoia') return { kind: 'SELECT_PARANOIA_PROMPT_SOURCE', source: 'manual', text: 'What personal question should this table face?' };
    if (effect.stage === 'select-source' && effect.family === 'duel') return { kind: 'SELECT_DUEL_PROMPT_SOURCE', text: 'Which answer fits this shared Duel question?' };
    if (effect.stage === 'select-source' && effect.family === 'truth_or_chaos') return { kind: 'SELECT_TRUTH_OR_CHAOS_QUESTION', text: 'YES or NO: do you like this table question?' };
    if (effect.stage === 'consensus' && effect.family === 'truth_or_chaos') return { kind: 'SUBMIT_TRUTH_OR_CHAOS_CHOICE', choice: 'yes' };
    if (effect.stage === 'group-dare-prompt' && effect.family === 'truth_or_chaos') return { kind: 'SUBMIT_TRUTH_OR_CHAOS_GROUP_DARE', text: 'Everyone complete this collective table dare.' };
    if (effect.stage === 'group-dare-respond' && effect.family === 'truth_or_chaos') return { kind: 'MARK_TRUTH_OR_CHAOS_GROUP_DARE_LIVE' };
    if (effect.stage === 'select-mode') return { kind: 'SELECT_PARANOIA_MODE', mode: 'classic' };
    if (effect.stage === 'name-answer-player') return { kind: 'NAME_PARANOIA_ANSWER_PLAYER', playerId: other };
    if (effect.stage === 'classic-decision') return { kind: 'DECIDE_PARANOIA_REVEAL', reveal: true };
    if (effect.stage === 'respond' && effect.family === 'taboo') return { kind: 'ANSWER_TABOO_YES' };
    if (effect.stage === 'respond' && effect.family === 'dig_me') return { kind: 'SUBMIT_DIG_ME_ANSWER', text: 'A written table answer.' };
    if (effect.stage === 'respond' && effect.family === 'reverse_confession') return { kind: 'SUBMIT_REVERSE_CONFESSION', text: 'A confession about the chosen target.' };
    if (effect.stage === 'select-timer') return { kind: 'SELECT_DUEL_TIMER', timerChoice: '30' };
    if (effect.stage === 'challenger-answer' || effect.stage === 'opponent-answer') return { kind: 'MARK_DUEL_ANSWERED_LIVE' };
    if (effect.stage === 'vote' && effect.family === 'duel') return { kind: 'DUEL_VOTE', candidatePlayerId: effect.actorPlayerId };
    if (effect.stage === 'vote' && effect.family === 'paranoia') return { kind: 'PARANOIA_VOTE', vote: 'believe' };
    if (effect.stage === 'select-effect' && effect.family === 'machiavelli') return { kind: 'SELECT_MACHIAVELLI_EFFECT', choice: 'convert_the_weak' };
  }
  const social = state.pendingSocial;
  if (social) {
    if (social.stage === 'select-target' && social.actorPlayerId === actorPlayerId) {
      const targetPlayerId = state.players.map((player) => player.playerId).find((playerId) => playerId !== actorPlayerId);
      return { kind: social.family === 'truth' ? 'SELECT_TRUTH_TARGET' : 'SELECT_DARE_TARGET', targetPlayerId: targetPlayerId ?? actorPlayerId };
    }
    if (social.stage === 'select-source' && social.actorPlayerId === actorPlayerId) {
      return { kind: social.family === 'truth' ? 'SELECT_TRUTH_PROMPT_SOURCE' : 'SELECT_DARE_PROMPT_SOURCE', source: 'roulette' };
    }
    if (social.stage === 'manual-prompt' && social.actorPlayerId === actorPlayerId) {
      return { kind: social.family === 'truth' ? 'SUBMIT_TRUTH_MANUAL_PROMPT' : 'SUBMIT_DARE_MANUAL_PROMPT', text: 'Please answer this table prompt now.' };
    }
    if (social.stage === 'prompt-preview' && social.actorPlayerId === actorPlayerId) {
      return { kind: 'COMMIT_SOCIAL_PROMPT' };
    }
    if (social.stage === 'respond' && social.targetPlayerId === actorPlayerId) {
      const nopeCardId = (state.zones.hands[actorPlayerId] ?? []).find((cardId) => cardId.startsWith('nope_'));
      if (nopeCardId) return { kind: 'PLAY_NOPE', cardInstanceId: nopeCardId };
      return social.family === 'truth' ? { kind: 'MARK_TRUTH_ANSWERED_LIVE' } : { kind: 'MARK_DARE_COMPLETED_LIVE' };
    }
  }
  if (projectGameView(state, actorPlayerId).availableActions.canActivateGhost) return { kind: 'ACTIVATE_GHOST' };
  const hand = state.zones.hands[actorPlayerId] ?? [];
  const playable = hand.find((cardInstanceId) =>
    isExecutableCardPlay(state, actorPlayerId, cardInstanceId)
  );
  if (playable) return { kind: 'PLAY_CARD', cardInstanceId: playable };
  if ((state.ghostTurnsRemaining?.[actorPlayerId] ?? 0) > 0) return { kind: 'PASS_GHOST_TURN' };
  return { kind: 'DRAW_CARD' };
}

export async function advanceSimulationBots(input: {
  readonly transactions: CommandTransactionPort;
  readonly sessionId: string;
  readonly humanPlayerId: string;
}): Promise<ReturnType<typeof projectGameView>> {
  const projected = await input.transactions.withSession(input.sessionId, async (transaction) => {
    let state = await transaction.loadCanonicalState();
    let actionCount = 0;

    while (
      state.lifecycle?.phase === 'active' &&
      (
        (state.pendingWild && state.pendingWild.actorPlayerId !== input.humanPlayerId) ||
        (state.pendingSocial && (state.pendingSocial.stage === 'respond' ? state.pendingSocial.targetPlayerId : state.pendingSocial.actorPlayerId) !== input.humanPlayerId) ||
        (state.pendingEffect && effectActor(state) !== input.humanPlayerId) ||
        (state.turn?.currentPlayerId && state.turn.currentPlayerId !== input.humanPlayerId && state.rootFlow === null)
      )
    ) {
      if (actionCount >= 32) throw new Error('SIMULATION_BOT_ADVANCE_LIMIT');
      const actorPlayerId = state.pendingSocial
        ? (state.pendingSocial.stage === 'respond' ? state.pendingSocial.targetPlayerId : state.pendingSocial.actorPlayerId)
        : state.pendingEffect
        ? effectActor(state)
        : (state.pendingWild?.actorPlayerId ?? state.turn?.currentPlayerId);
      if (!actorPlayerId || actorPlayerId === input.humanPlayerId) break;
      const command = botCommand(state, actorPlayerId);
      const family = state.pendingSocial?.family ?? null;
      const roulettePrompt = family && (command.kind === 'SELECT_TRUTH_PROMPT_SOURCE' || command.kind === 'SELECT_DARE_PROMPT_SOURCE' || command.kind === 'REWIND_PROMPT')
        ? selectRoulettePrompt({ family, playerCount: state.players.length, entropy: state.revision + 1 })
        : null;
      const resolved = resolvePlayableEngineCommand({
        actorPlayerId,
        command,
        roulettePrompt,
        entropy: state.revision + actionCount + 1,
        nowEpochMs: Date.now()
      });
      const transition = runEngineTransition({
        state,
        command,
        authoritativeInputs: resolved.authoritativeInputs,
        definition: resolved.definition
      });
      if (transition.status === 'rejected') {
        // DRAW_PILE_EMPTY is fail-closed while recycle/terminal policy is unresolved.
        // Do not abort the simulation loop or invent a recycle.
        if (transition.reason === 'DRAW_PILE_EMPTY') {
          break;
        }
        throw new Error(`SIMULATION_BOT_REJECTED:${transition.reason}`);
      }

      const commandId = `simulation-bot:${input.sessionId}:${state.revision}:${actorPlayerId}`;
      const receipt: AcceptedCommandReceipt = {
        commandId,
        commandFingerprint: fingerprint(command),
        sessionId: input.sessionId,
        actorPlayerId,
        acceptedRevision: transition.state.revision
      };
      await transaction.commitAccepted({
        expectedRevision: state.revision,
        nextState: transition.state,
        receipt
      });
      state = transition.state;
      actionCount += 1;
    }

    return projectGameView(state, input.humanPlayerId);
  });

  if (projected === null) throw new Error('SIMULATION_SESSION_NOT_FOUND');
  return projected;
}
