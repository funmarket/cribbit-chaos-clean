import type { GameViewProjection } from '../../contracts/src/view.ts';

function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;',
  })[char] ?? char);
}

function playerLabel(projection: GameViewProjection, playerId: string): string {
  return projection.players.find((player) => player.playerId === playerId)?.displayName ?? playerId;
}

export function renderEffectControls(projection: GameViewProjection, surface: 'web' | 'telegram' = 'web'): string {
  const buttonClass = surface === 'telegram' ? 'tg-button' : 'button';
  const actions = projection.availableActions;
  const prompt = projection.effect?.publicPrompt ?? projection.effect?.privatePrompt ?? projection.social?.publicPrompt ?? projection.social?.privatePrompt ?? '';
  const parts: string[] = [];
  if (projection.effect?.blockedReason) {
    parts.push(`<p data-effect-blocked="${escapeHtml(projection.effect.blockedReason)}">This effect is waiting on an unresolved owner rule: ${escapeHtml(projection.effect.blockedReason)}</p>`);
  }
  if (prompt) parts.push(`<p data-effect-prompt>${escapeHtml(prompt)}</p>`);
  if (actions.canSelectTarget) {
    parts.push(actions.eligibleTargetIds.map((playerId) =>
      `<button class="${buttonClass}" type="button" data-action="select-social-target" data-target-player-id="${escapeHtml(playerId)}">${escapeHtml(playerLabel(projection, playerId))}</button>`
    ).join(''));
  }
  if (actions.canSelectPromptSource) {
    parts.push(`<button class="${buttonClass}" type="button" data-action="select-prompt-source" data-prompt-source="roulette">Roulette</button>`);
    parts.push(`<button class="${buttonClass}" type="button" data-action="select-prompt-source" data-prompt-source="manual">Manual</button>`);
  }
  if (actions.canSubmitManualPrompt || actions.canSubmitEffectPrompt || (actions.canAnswerEffect && projection.effect?.family !== 'taboo')) {
    const formKind = actions.canSubmitManualPrompt || actions.canSubmitEffectPrompt ? 'prompt' : 'answer';
    parts.push(`<form data-effect-form="${formKind}"><input name="text" minlength="1" required /><button class="${buttonClass}" type="submit">Submit</button></form>`);
  }
  if (actions.canCommitPrompt) {
    parts.push(`<button class="${buttonClass}" type="button" data-action="commit-social-prompt">Reveal prompt</button>`);
  }
  const canAnswerLive = actions.canAnswer && (
    projection.social?.stage === 'respond'
    || projection.effect?.family === 'duel'
    || (projection.effect?.family === 'truth_or_chaos' && projection.effect.stage === 'group-dare-respond')
  );
  if (canAnswerLive) {
    parts.push(`<button class="${buttonClass}" type="button" data-action="answer-live">Answered live</button>`);
  }
  if (actions.canRefuseEffect && projection.effect?.family === 'taboo') {
    parts.push(`<button class="${buttonClass}" type="button" data-action="answer-taboo-yes">YES</button>`);
    parts.push(`<button class="${buttonClass}" type="button" data-action="refuse-taboo">Draw 2</button>`);
  }
  if (actions.canRefuseEffect && projection.effect?.family === 'truth_or_chaos') {
    parts.push(`<button class="${buttonClass}" type="button" data-action="refuse-group-dare">Refuse (Draw 2)</button>`);
  }
  if (actions.canSelectEffectChoice) {
    parts.push(actions.effectChoices.map((choice) => {
      const label = projection.effect?.family === 'duel' && projection.effect.stage === 'select-timer'
        ? `${choice}s`
        : choice;
      return `<button class="${buttonClass}" type="button" data-action="select-effect-choice" data-effect-choice="${escapeHtml(choice)}">${escapeHtml(label)}</button>`;
    }).join(''));
  }
  if (actions.canNameAnswerPlayer) {
    parts.push(actions.eligibleAnswerPlayerIds.map((playerId) =>
      `<button class="${buttonClass}" type="button" data-action="name-answer-player" data-player-id="${escapeHtml(playerId)}">${escapeHtml(playerLabel(projection, playerId))}</button>`
    ).join(''));
  }
  if (actions.canDecideReveal) {
    parts.push(`<button class="${buttonClass}" type="button" data-action="decide-reveal" data-reveal="true">Reveal</button>`);
    parts.push(`<button class="${buttonClass}" type="button" data-action="decide-reveal" data-reveal="false">Keep secret</button>`);
  }
  if (actions.canVote) {
    parts.push(actions.voteCandidates.map((candidate) =>
      `<button class="${buttonClass}" type="button" data-action="cast-vote" data-vote-candidate="${escapeHtml(candidate)}">${escapeHtml(playerLabel(projection, candidate) === candidate && (candidate === 'believe' || candidate === 'lying') ? candidate : playerLabel(projection, candidate))}</button>`
    ).join(''));
  }
  if (actions.canActivateGhost) {
    parts.push(`<button class="${buttonClass}" type="button" data-action="activate-ghost">Flip / activate Ghost</button>`);
  }
  if (actions.canEndGhostTurn) {
    parts.push(`<button class="${buttonClass}" type="button" data-action="pass-ghost-turn">End Ghost turn</button>`);
  }
  if (projection.effect?.stage === 'resolved' && projection.effect.family === 'chaos' && projection.effect.publicResult) {
    parts.push(`<p data-chaos-recap>Chaos resolved: ${projection.effect.publicResult === 'blind_swap' ? 'Blind Swap (3 cards passed left)' : 'Reverse Order'}</p>`);
  }
  if (projection.effect?.stage === 'resolved' && projection.effect.family === 'truth_or_chaos' && projection.effect.publicResult) {
    parts.push(`<p data-toc-recap>Truth or Chaos resolved: ${projection.effect.publicResult === 'unanimous' ? 'Unanimous agreement (no penalty)' : 'Group Dare completed'}</p>`);
  }
  if (projection.effect?.stage === 'resolved' && projection.effect.family === 'reverse_confession' && projection.effect.publicResult) {
    parts.push(`<p data-confession-recap>Reverse Confession resolved (authenticity undisclosed)</p>`);
  }
  if (projection.effect?.stage === 'resolved' && projection.effect.family === 'duel') {
    const recapText = projection.effect.duelWinnerPlayerId
      ? `Duel recap winner: ${escapeHtml(playerLabel(projection, projection.effect.duelWinnerPlayerId))}`
      : projection.effect.publicResult === 'timeout'
        ? 'Duel recap: timed out (no Duel winner)'
        : projection.effect.publicResult === 'tie'
          ? 'Duel recap: tie (no Duel winner)'
          : 'Duel recap: no Duel winner';
    parts.push(`<p data-duel-recap>${recapText}</p>`);
  }
  return parts.join('');
}
