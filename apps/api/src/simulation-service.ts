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

function botCommand(state: CanonicalGameState, actorPlayerId: string): GameCommandPayload {
  if (state.pendingWild?.actorPlayerId === actorPlayerId) {
    return { kind: 'SELECT_WILD_COLOR', color: 'lime' };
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
      return social.family === 'truth' ? { kind: 'MARK_TRUTH_ANSWERED_LIVE' } : { kind: 'MARK_DARE_COMPLETED_LIVE' };
    }
  }
  const hand = state.zones.hands[actorPlayerId] ?? [];
  const playable = hand.find((cardInstanceId) =>
    isExecutableCardPlay(state, actorPlayerId, cardInstanceId)
  );
  return playable
    ? { kind: 'PLAY_CARD', cardInstanceId: playable }
    : { kind: 'DRAW_CARD' };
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
        (state.turn?.currentPlayerId && state.turn.currentPlayerId !== input.humanPlayerId && state.rootFlow === null)
      )
    ) {
      if (actionCount >= 32) throw new Error('SIMULATION_BOT_ADVANCE_LIMIT');
      const actorPlayerId = state.pendingSocial
        ? (state.pendingSocial.stage === 'respond' ? state.pendingSocial.targetPlayerId : state.pendingSocial.actorPlayerId)
        : (state.pendingWild?.actorPlayerId ?? state.turn?.currentPlayerId);
      if (!actorPlayerId || actorPlayerId === input.humanPlayerId) break;
      const command = botCommand(state, actorPlayerId);
      const family = state.pendingSocial?.family ?? null;
      const roulettePrompt = family && (command.kind === 'SELECT_TRUTH_PROMPT_SOURCE' || command.kind === 'SELECT_DARE_PROMPT_SOURCE' || command.kind === 'REWIND_PROMPT')
        ? selectRoulettePrompt({ family, playerCount: state.players.length, entropy: state.revision + 1 })
        : null;
      const resolved = resolvePlayableEngineCommand({ actorPlayerId, command, roulettePrompt });
      const transition = runEngineTransition({
        state,
        command,
        authoritativeInputs: resolved.authoritativeInputs,
        definition: resolved.definition
      });
      if (transition.status === 'rejected') {
        // DRAW_PILE_EMPTY is fail-closed while recycle/terminal policy is unresolved.
        // Do not abort the simulation loop or invent a recycle.
        if (transition.reason === 'DRAW_PILE_EMPTY' || transition.reason === 'FORCED_FAMILY_RESOLUTION_UNAVAILABLE') {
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
