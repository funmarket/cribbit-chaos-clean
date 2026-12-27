import { CribbitApiError, createCribbitApiClient } from '@cribbit/api-client';
import type { GameViewProjection, PlayerSessionIdentity } from '@cribbit/contracts';
import type { PlatformAdapter } from '@cribbit/platform/types';
import { createTelegramPresentationDraft, ensureCribbitStyles, mountGameTable, mountTelegramPresentationController, mountTelegramTopMenuController, mountWebPresentationController, mountWebShell, updateWebPresentation, renderCribbitHome, renderCribbitLobby, type MountedGameTable, type WebProductView } from '@cribbit/ui';

const mounted = new WeakSet<HTMLElement>();

interface AppState {
  readonly player: PlayerSessionIdentity | null;
  readonly projection: GameViewProjection | null;
  readonly busy: boolean;
  readonly error: string | null;
}

export interface BootstrapOptions {
  readonly apiBaseUrl?: string | undefined;
}

function normalizeApiBaseUrl(apiBaseUrl: string | undefined): string | undefined {
  const trimmedApiBaseUrl = apiBaseUrl?.trim();
  if (!trimmedApiBaseUrl) return undefined;

  const normalizedApiBaseUrl = trimmedApiBaseUrl.replace(/\/+$/, '');
  if (normalizedApiBaseUrl.endsWith('/api')) return normalizedApiBaseUrl;

  return `${normalizedApiBaseUrl}/api`;
}

function activeSocial(projection: GameViewProjection | null | undefined): GameViewProjection['social'] {
  return projection?.social && projection.social.stage !== 'resolved' ? projection.social : null;
}

function roomFromLocation(): string | null {
  const match = window.location.hash.match(/(?:^|[&#])room=([A-Za-z0-9_-]+)/);
  return match?.[1] ?? null;
}

function rememberRoom(sessionId: string): void {
  const next = `#room=${encodeURIComponent(sessionId)}`;
  if (window.location.hash !== next) window.location.hash = next;
}

function errorText(error: unknown): string {
  if (error instanceof CribbitApiError) {
    if (error.code === 'SESSION_NOT_FOUND') return 'Room not found. Check the room code and try again.';
    if (error.code === 'SESSION_ALREADY_STARTED') return 'That room has already started and cannot accept new players.';
    if (error.code === 'PLAYER_ALREADY_JOINED') return 'This player is already in the room.';
    if (error.code) return `The server rejected this action: ${error.code.replaceAll('_', ' ').toLowerCase()}.`;
    return 'The Cribbit server could not complete that request. Please try again.';
  }
  if (error instanceof Error) return error.message;
  return 'Unexpected Cribbit error';
}

/** Shared application composition. Clients render server projections only. */
export function bootstrap(root: HTMLElement, platform: PlatformAdapter, options: BootstrapOptions = {}): () => void {
  if (mounted.has(root)) throw new Error('Application already mounted');
  mounted.add(root);
  root.dataset.accessSurface = platform.kind;

  const api = createCribbitApiClient({ baseUrl: normalizeApiBaseUrl(options.apiBaseUrl), getAuthHeaders: platform.getAuthHeaders });
  let state: AppState = { player: null, projection: null, busy: false, error: null };
  let table: MountedGameTable | null = null;
  let unmountWebShell: (() => void) | null = null;
  let unbindWebCommands: (() => void) | null = null;
  let unmountWebPresentation: (() => void) | null = null;
  let unmountTelegramPresentation: (() => void) | null = null;
  let webView: WebProductView = 'lobby';
  const telegramDraft = createTelegramPresentationDraft();
  let pollHandle: number | null = null;

  const stopPolling = (): void => {
    if (pollHandle !== null) window.clearInterval(pollHandle);
    pollHandle = null;
  };

  const setState = (next: Partial<AppState>): void => {
    state = { ...state, ...next };
    updatePresentation();
  };

  const refreshProjection = async (): Promise<void> => {
    if (!state.player) return;
    try {
      const projection = await api.getProjection(state.player.sessionId);
      if (state.projection?.revision === projection.revision && state.error === null) return;
      setState({ projection, error: null });
      if (projection.status === 'active' || projection.status === 'resolved') openWebGameView();
    } catch (error) {
      setState({ error: errorText(error) });
    }
  };

  const ensurePolling = (): void => {
    if (pollHandle !== null || !state.player) return;
    pollHandle = window.setInterval(() => { void refreshProjection(); }, 1500);
  };
  const openWebGameView = (): void => {
    if (platform.kind !== 'web') return;
    root.querySelector<HTMLElement>('[data-nav="game"]')?.click();
  };

  const withBusy = async (operation: () => Promise<void>): Promise<void> => {
    setState({ busy: true, error: null });
    try { await operation(); }
    catch (error) { setState({ error: errorText(error) }); }
    finally { setState({ busy: false }); }
  };

  const createSession = (displayName: string): void => {
    void withBusy(async () => {
      if (platform.kind === 'telegram') await api.ensureTelegramAccount();
      else await api.ensureWebGuest({ displayName });
      const result = await api.createSession({ displayName });
      state = { player: result.player, projection: result.projection, busy: false, error: null };
      rememberRoom(result.player.sessionId);
      ensurePolling();
      updatePresentation();
    });
  };

  const joinSession = (sessionId: string, displayName: string): void => {
    void withBusy(async () => {
      if (platform.kind === 'telegram') await api.ensureTelegramAccount();
      else await api.ensureWebGuest({ displayName });
      const result = await api.joinSession({ sessionId, displayName });
      state = { player: result.player, projection: result.projection, busy: false, error: null };
      rememberRoom(result.player.sessionId);
      ensurePolling();
      updatePresentation();
      if (result.projection.status === 'active' || result.projection.status === 'resolved') openWebGameView();
    });
  };

  const startSimulation = (): void => {
    void withBusy(async () => {
      if (platform.kind === 'telegram') {
        await api.ensureTelegramAccount();
      } else {
        const displayName =
          root.querySelector<HTMLInputElement>('[name="createName"], #profileName, [data-profile-input]')?.value.trim() ||
          'QA Player';
        await api.ensureWebGuest({ displayName });
      }
      const result = await api.createSimulation();
      webView = 'game';
      state = {
        player: result.player,
        projection: result.projection,
        busy: false,
        error: null
      };
      ensurePolling();
      updatePresentation();
      openWebGameView();
    });
  };

  const returnToTelegramRoomSetup = (): void => {
    stopPolling();
    state = { player: null, projection: null, busy: false, error: null };
    updatePresentation();
  };

  const startGame = (): void => {
    const player = state.player;
    if (!player) return;
    void withBusy(async () => {
      const projection = await api.startGame(player.sessionId);
      setState({ projection });
      openWebGameView();
    });
  };

  const drawCard = (): void => {
    const player = state.player;
    const projection = state.projection;
    if (!player || !projection) return;
    void withBusy(async () => {
      const result = await api.drawCard(player.sessionId, projection.revision);
      if (!result.ok) throw new Error(result.reason ?? result.code);
      setState({ projection: result.projection });
    });
  };

  const playCard = (cardInstanceId: string): void => {
    const player = state.player;
    const projection = state.projection;
    if (!player || !projection) return;
    void withBusy(async () => {
      const result = await api.playCard(player.sessionId, projection.revision, cardInstanceId);
      if (!result.ok) throw new Error(result.reason ?? result.code);
      setState({ projection: result.projection });
    });
  };

  const submitProjectedText = (text: string): void => {
    const projection = state.projection;
    if (!projection || !text) return;
    if (projection.availableActions.canSubmitManualPrompt && activeSocial(projection)?.family) {
      executeProjectedCommand({ kind: activeSocial(projection)?.family === 'dare' ? 'SUBMIT_DARE_MANUAL_PROMPT' : 'SUBMIT_TRUTH_MANUAL_PROMPT', text });
      return;
    }
    if (projection.effect?.family === 'paranoia' && projection.availableActions.canSubmitManualPrompt) {
      executeProjectedCommand({ kind: 'SELECT_PARANOIA_PROMPT_SOURCE', source: 'manual', text });
      return;
    }
    if (projection.effect?.family === 'duel' && projection.availableActions.canSubmitManualPrompt) {
      executeProjectedCommand({ kind: 'SELECT_DUEL_PROMPT_SOURCE', text });
      return;
    }
    if (projection.effect?.family === 'truth_or_chaos' && projection.availableActions.canSubmitManualPrompt) {
      executeProjectedCommand({ kind: 'SELECT_TRUTH_OR_CHAOS_QUESTION', text });
      return;
    }
    if (projection.effect?.family === 'truth_or_chaos' && projection.effect.stage === 'group-dare-prompt' && projection.availableActions.canSubmitEffectPrompt) {
      executeProjectedCommand({ kind: 'SUBMIT_TRUTH_OR_CHAOS_GROUP_DARE', text });
      return;
    }
    if (projection.availableActions.canSubmitEffectPrompt) {
      executeProjectedCommand({ kind: 'SUBMIT_EFFECT_PROMPT', text });
      return;
    }
    if (projection.effect?.family === 'truth_or_chaos' && projection.effect.stage === 'group-dare-respond' && projection.availableActions.canAnswerEffect) {
      executeProjectedCommand({ kind: 'SUBMIT_TRUTH_OR_CHAOS_GROUP_DARE_RESPONSE', mode: 'type', text });
      return;
    }
    if (projection.effect?.family === 'taboo' && projection.availableActions.canAnswerEffect) {
      executeProjectedCommand({ kind: text.trim().toUpperCase() === 'YES' ? 'ANSWER_TABOO_YES' : 'REFUSE_TABOO' });
      return;
    }
    if (projection.effect?.family === 'dig_me') executeProjectedCommand({ kind: 'SUBMIT_DIG_ME_ANSWER', text });
    else if (projection.effect?.family === 'reverse_confession') executeProjectedCommand({ kind: 'SUBMIT_REVERSE_CONFESSION', text });
    else if (projection.effect?.family === 'duel') executeProjectedCommand({ kind: 'SUBMIT_DUEL_RESPONSE', text });
    else if (projection.effect?.family === 'paranoia') executeProjectedCommand({ kind: 'SUBMIT_PARANOIA_RESPONSE', text });
    else     if (activeSocial(projection)?.family === 'truth') executeProjectedCommand({ kind: 'SUBMIT_TRUTH_ANSWER', mode: 'type', text });
    else if (activeSocial(projection)?.family === 'dare') executeProjectedCommand({ kind: 'SUBMIT_DARE_RESPONSE', mode: 'type', text });
  };

  const executeProjectedCommand = (command: { readonly kind: string; readonly [key: string]: unknown }): void => {
    const player = state.player;
    const projection = state.projection;
    if (!player || !projection) return;
    void withBusy(async () => {
      const result = await api.executeCommand(player.sessionId, projection.revision, command);
      if (!result.ok) throw new Error(result.reason ?? result.code);
      setState({ projection: result.projection });
    });
  };

  const selectWildColor = (color: 'lime' | 'orange' | 'cyan' | 'purple'): void => {
    const player = state.player;
    const projection = state.projection;
    if (!player || !projection || !projection.availableActions.canSelectWildColor) return;
    void withBusy(async () => {
      const result = await api.selectWildColor(player.sessionId, projection.revision, color);
      if (!result.ok) throw new Error(result.reason ?? result.code);
      setState({ projection: result.projection });
    });
  };

  const bindSimulationControls = (): void => {
    root.querySelectorAll<HTMLButtonElement>('[data-action="demo-game"]').forEach(button => {
      button.addEventListener('click', (event) => {
        event.preventDefault();
        startSimulation();
      });
    });
  };

  function bindWebCommands(): () => void {
    const readCreateName = (): string =>
      root.querySelector<HTMLInputElement>('[name="createName"], #profileName, [data-profile-input]')?.value.trim() || 'Player 1';
    const readJoinSession = (): string | undefined =>
      root.querySelector<HTMLInputElement>('[name="sessionId"], #joinCode, [data-join-code]')?.value.trim() || undefined;
    const readJoinName = (): string =>
      root.querySelector<HTMLInputElement>('[name="joinName"], #profileName, [data-profile-input]')?.value.trim() || 'Player 2';

    const onClick = (event: Event): void => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;

      const createAnchor = target.closest<HTMLAnchorElement>('a.cc-web-create[href="#roomCreation"]');
      if (createAnchor) {
        event.preventDefault();
        root.querySelector<HTMLElement>('#roomCreation')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
        return;
      }

      const action = target.closest<HTMLElement>('[data-action]')?.dataset.action;
      if (action === 'create-game') {
        event.preventDefault();
        createSession(readCreateName());
        return;
      }
      if (action === 'join-room') {
        event.preventDefault();
        const session = readJoinSession();
        if (session) joinSession(session, readJoinName());
        return;
      }
      if (action === 'demo-game') {
        event.preventDefault();
        startSimulation();
        return;
      }
      if (action === 'start-game') {
        event.preventDefault();
        startGame();
        return;
      }
      if (action === 'draw-card') {
        event.preventDefault();
        drawCard();
        return;
      }
      if (action === 'play-card') {
        const card = target.closest<HTMLElement>('[data-card-id]');
        if (card?.dataset.cardId) {
          event.preventDefault();
          playCard(card.dataset.cardId);
        }
      }
      if (action === 'select-wild-color') {
        const color = target.closest<HTMLElement>('[data-wild-color]')?.dataset.wildColor;
        if (color === 'lime' || color === 'orange' || color === 'cyan' || color === 'purple') {
          event.preventDefault();
          selectWildColor(color);
        }
      }
      if (action === 'select-social-target') {
        const targetPlayerId = target.closest<HTMLElement>('[data-target-player-id]')?.dataset.targetPlayerId;
        const family = activeSocial(state.projection)?.family;
        if (targetPlayerId && family) {
          event.preventDefault();
          executeProjectedCommand({ kind: family === 'dare' ? 'SELECT_DARE_TARGET' : 'SELECT_TRUTH_TARGET', targetPlayerId });
        } else if (targetPlayerId && state.projection?.availableActions.canSelectEffectTarget) {
          event.preventDefault();
          executeProjectedCommand({ kind: 'SELECT_EFFECT_TARGET', targetPlayerId });
        }
      }
      if (action === 'select-prompt-source') {
        const source = target.closest<HTMLElement>('[data-prompt-source]')?.dataset.promptSource;
        const family = activeSocial(state.projection)?.family;
        if ((source === 'manual' || source === 'roulette') && family) {
          event.preventDefault();
          executeProjectedCommand({ kind: family === 'dare' ? 'SELECT_DARE_PROMPT_SOURCE' : 'SELECT_TRUTH_PROMPT_SOURCE', source });
        } else if (source === 'manual' && state.projection?.effect?.family === 'paranoia') {
          event.preventDefault();
          executeProjectedCommand({ kind: 'SELECT_PARANOIA_PROMPT_SOURCE', source: 'manual', text: 'What personal question should this table face?' });
        } else if (source === 'manual' && state.projection?.effect?.family === 'duel') {
          event.preventDefault();
          executeProjectedCommand({ kind: 'SELECT_DUEL_PROMPT_SOURCE', text: 'Which answer fits this shared Duel question?' });
        }
      }
      if (action === 'select-effect-choice') {
        const choice = target.closest<HTMLElement>('[data-effect-choice]')?.dataset.effectChoice;
        const family = state.projection?.effect?.family;
        if (choice && family === 'paranoia') {
          event.preventDefault();
          executeProjectedCommand({ kind: 'SELECT_PARANOIA_MODE', mode: choice === 'stranger' ? 'stranger' : 'classic' });
        } else if (choice && family === 'machiavelli') {
          event.preventDefault();
          executeProjectedCommand({ kind: 'SELECT_MACHIAVELLI_EFFECT', choice });
        } else if (choice && family === 'duel') {
          event.preventDefault();
          executeProjectedCommand({ kind: 'SELECT_DUEL_TIMER', timerChoice: choice });
        } else if (choice && family === 'truth_or_chaos') {
          event.preventDefault();
          executeProjectedCommand({ kind: 'SUBMIT_TRUTH_OR_CHAOS_CHOICE', choice: choice === 'no' ? 'no' : 'yes' });
        }
      }
      if (action === 'name-answer-player') {
        const namedPlayerId = target.closest<HTMLElement>('[data-player-id]')?.dataset.playerId;
        if (namedPlayerId) {
          event.preventDefault();
          executeProjectedCommand({ kind: 'NAME_PARANOIA_ANSWER_PLAYER', playerId: namedPlayerId });
        }
      }
      if (action === 'decide-reveal') {
        event.preventDefault();
        executeProjectedCommand({ kind: 'DECIDE_PARANOIA_REVEAL', reveal: target.closest<HTMLElement>('[data-reveal]')?.dataset.reveal === 'true' });
      }
      if (action === 'answer-taboo-yes') {
        event.preventDefault();
        executeProjectedCommand({ kind: 'ANSWER_TABOO_YES' });
      }
      if (action === 'refuse-taboo') {
        event.preventDefault();
        executeProjectedCommand({ kind: 'REFUSE_TABOO' });
      }
      if (action === 'refuse-group-dare') {
        event.preventDefault();
        executeProjectedCommand({ kind: 'REFUSE_TRUTH_OR_CHAOS_GROUP_DARE' });
      }
      if (action === 'activate-ghost') {
        event.preventDefault();
        executeProjectedCommand({ kind: 'ACTIVATE_GHOST' });
      }
      if (action === 'pass-ghost-turn') {
        event.preventDefault();
        executeProjectedCommand({ kind: 'PASS_GHOST_TURN' });
      }
      if (action === 'cast-vote') {
        const candidate = target.closest<HTMLElement>('[data-vote-candidate]')?.dataset.voteCandidate;
        if (candidate && state.projection?.effect?.family === 'duel') {
          event.preventDefault();
          executeProjectedCommand({ kind: 'DUEL_VOTE', candidatePlayerId: candidate });
        } else if (candidate === 'believe' || candidate === 'lying') {
          event.preventDefault();
          executeProjectedCommand({ kind: 'PARANOIA_VOTE', vote: candidate });
        }
      }
      if (action === 'commit-social-prompt') {
        event.preventDefault();
        executeProjectedCommand({ kind: 'COMMIT_SOCIAL_PROMPT' });
      }
      if (action === 'safety-pass' && state.projection?.availableActions.canPass) {
        event.preventDefault();
        executeProjectedCommand({ kind: activeSocial(state.projection)?.family === 'dare' ? 'PASS_DARE' : 'PASS_TRUTH' });
      }
      if (action === 'safety-rewind' && state.projection?.availableActions.canRewind) {
        event.preventDefault();
        executeProjectedCommand({ kind: 'REWIND_PROMPT' });
      }
      if (action === 'use-nope' && state.projection?.availableActions.canNope) {
        const cardInstanceId = state.projection.availableActions.nopeCardIds[0];
        if (cardInstanceId) {
          event.preventDefault();
          executeProjectedCommand({ kind: 'PLAY_NOPE', cardInstanceId });
        }
      }
      if (action === 'safety-flag' && state.projection?.availableActions.canFlag) {
        event.preventDefault();
        executeProjectedCommand({ kind: 'FLAG_PROMPT' });
      }
      if (action === 'answer-live' && state.projection?.availableActions.canAnswer) {
        event.preventDefault();
        if (state.projection.effect?.family === 'duel') executeProjectedCommand({ kind: 'MARK_DUEL_ANSWERED_LIVE' });
        else if (state.projection.effect?.family === 'truth_or_chaos') executeProjectedCommand({ kind: 'MARK_TRUTH_OR_CHAOS_GROUP_DARE_LIVE' });
        else executeProjectedCommand({ kind: activeSocial(state.projection)?.family === 'dare' ? 'MARK_DARE_COMPLETED_LIVE' : 'MARK_TRUTH_ANSWERED_LIVE' });
      }
    };

    const onSubmit = (event: SubmitEvent): void => {
      const form = event.target instanceof HTMLFormElement ? event.target : null;
      if (!form) return;

      if (form.matches('[data-create-session]')) {
        event.preventDefault();
        createSession(readCreateName());
        return;
      }

      if (form.matches('[data-join-session]')) {
        event.preventDefault();
        const session = readJoinSession();
        if (session) joinSession(session, readJoinName());
        return;
      }
      if (form.matches('[data-effect-form]')) {
        event.preventDefault();
        const text = form.querySelector<HTMLInputElement>('[name="text"]')?.value.trim() ?? '';
        submitProjectedText(text);
      }
    };

    root.addEventListener('click', onClick);
    root.addEventListener('submit', onSubmit);

    return () => {
      root.removeEventListener('click', onClick);
      root.removeEventListener('submit', onSubmit);
    };
  }

  function bindHome(): void {
    const readCreateName = (): string =>
      root.querySelector<HTMLInputElement>('[name="createName"], #profileName, [data-profile-input]')?.value.trim() || 'Player 1';
    const readJoinSession = (): string | undefined =>
      root.querySelector<HTMLInputElement>('[name="sessionId"], #joinCode, [data-join-code]')?.value.trim() || undefined;
    const readJoinName = (): string =>
      root.querySelector<HTMLInputElement>('[name="joinName"], #profileName, [data-profile-input]')?.value.trim() || 'Player 2';

    root.querySelector<HTMLFormElement>('[data-create-session]')?.addEventListener('submit', (event) => {
      event.preventDefault();
      createSession(readCreateName());
    });
    root.querySelector<HTMLAnchorElement>('a.cc-web-create[href="#roomCreation"]')?.addEventListener('click', (event) => {
      event.preventDefault();
      root.querySelector<HTMLElement>('#roomCreation')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    });
    root.querySelector<HTMLButtonElement>('[data-action="create-game"]')?.addEventListener('click', (event) => {
      event.preventDefault();
      createSession(readCreateName());
    });
    root.querySelector<HTMLFormElement>('[data-join-session]')?.addEventListener('submit', (event) => {
      event.preventDefault();
      const session = readJoinSession();
      if (session) joinSession(session, readJoinName());
    });
    root.querySelector<HTMLButtonElement>('[data-action="join-room"]')?.addEventListener('click', (event) => {
      event.preventDefault();
      const session = readJoinSession();
      if (session) joinSession(session, readJoinName());
    });
    bindSimulationControls();
  }

  function updatePresentation(): void {
    if (platform.kind === 'web') {
      updateWebPresentation(root, {
        projection: state.projection,
        busy: state.busy,
        error: state.error,
      });
      return;
    }

    renderTelegram();
  }

  function renderTelegram(): void {
    ensureCribbitStyles('telegram');
    unmountTelegramPresentation?.();
    unmountTelegramPresentation = null;
    table?.();
    table = null;

    if (!state.projection || !state.player) {
      root.innerHTML = renderCribbitHome({ busy: state.busy, error: state.error, surface: 'telegram' });
      bindHome();
      unmountTelegramPresentation = mountTelegramPresentationController(root, telegramDraft, {
        connected: false,
        onSimulation: startSimulation,
      });
      return;
    }

    if (state.projection.status === 'waiting') {
      root.innerHTML = renderCribbitLobby(state.projection, { busy: state.busy, error: state.error, surface: 'telegram' });
      root.querySelector<HTMLButtonElement>('[data-action="start-game"]')?.addEventListener('click', startGame);
      bindSimulationControls();
      unmountTelegramPresentation = mountTelegramPresentationController(root, telegramDraft, {
        connected: false,
        onSimulation: startSimulation,
      });
      return;
    }

    root.innerHTML = '<div data-game-table-root></div>';
    const target = root.querySelector<HTMLElement>('[data-game-table-root]');
    if (!target) throw new Error('Game table mount missing');
    table = mountGameTable(target, state.projection, {
      onDraw: drawCard,
      onPlay: playCard,
      onSelectWildColor: selectWildColor,
      onProjectedAction: (action, dataset) => {
        const family = activeSocial(state.projection)?.family;
        if (action === 'select-social-target' && dataset.targetPlayerId && family) {
          executeProjectedCommand({ kind: family === 'dare' ? 'SELECT_DARE_TARGET' : 'SELECT_TRUTH_TARGET', targetPlayerId: dataset.targetPlayerId });
        } else if (action === 'select-social-target' && dataset.targetPlayerId) {
          executeProjectedCommand({ kind: 'SELECT_EFFECT_TARGET', targetPlayerId: dataset.targetPlayerId });
        }
        if (action === 'select-prompt-source' && (dataset.promptSource === 'manual' || dataset.promptSource === 'roulette') && family) {
          executeProjectedCommand({ kind: family === 'dare' ? 'SELECT_DARE_PROMPT_SOURCE' : 'SELECT_TRUTH_PROMPT_SOURCE', source: dataset.promptSource });
        } else if (action === 'select-prompt-source' && dataset.promptSource === 'manual' && state.projection?.effect?.family === 'paranoia') {
          executeProjectedCommand({ kind: 'SELECT_PARANOIA_PROMPT_SOURCE', source: 'manual', text: 'What personal question should this table face?' });
        } else if (action === 'select-prompt-source' && dataset.promptSource === 'manual' && state.projection?.effect?.family === 'duel') {
          executeProjectedCommand({ kind: 'SELECT_DUEL_PROMPT_SOURCE', text: 'Which answer fits this shared Duel question?' });
        }
        if (action === 'commit-social-prompt') executeProjectedCommand({ kind: 'COMMIT_SOCIAL_PROMPT' });
        if (action === 'answer-live' && family) executeProjectedCommand({ kind: family === 'dare' ? 'MARK_DARE_COMPLETED_LIVE' : 'MARK_TRUTH_ANSWERED_LIVE' });
        if (action === 'answer-live' && state.projection?.effect?.family === 'duel') executeProjectedCommand({ kind: 'MARK_DUEL_ANSWERED_LIVE' });
        if (action === 'answer-live' && state.projection?.effect?.family === 'truth_or_chaos') executeProjectedCommand({ kind: 'MARK_TRUTH_OR_CHAOS_GROUP_DARE_LIVE' });
        if (action === 'select-effect-choice' && dataset.effectChoice && state.projection?.effect?.family === 'paranoia') {
          executeProjectedCommand({ kind: 'SELECT_PARANOIA_MODE', mode: dataset.effectChoice === 'stranger' ? 'stranger' : 'classic' });
        }
        if (action === 'select-effect-choice' && dataset.effectChoice && state.projection?.effect?.family === 'machiavelli') {
          executeProjectedCommand({ kind: 'SELECT_MACHIAVELLI_EFFECT', choice: dataset.effectChoice });
        }
        if (action === 'select-effect-choice' && dataset.effectChoice && state.projection?.effect?.family === 'duel') {
          executeProjectedCommand({ kind: 'SELECT_DUEL_TIMER', timerChoice: dataset.effectChoice });
        }
        if (action === 'select-effect-choice' && dataset.effectChoice && state.projection?.effect?.family === 'truth_or_chaos') {
          executeProjectedCommand({ kind: 'SUBMIT_TRUTH_OR_CHAOS_CHOICE', choice: dataset.effectChoice === 'no' ? 'no' : 'yes' });
        }
        if (action === 'name-answer-player' && dataset.playerId) executeProjectedCommand({ kind: 'NAME_PARANOIA_ANSWER_PLAYER', playerId: dataset.playerId });
        if (action === 'decide-reveal') executeProjectedCommand({ kind: 'DECIDE_PARANOIA_REVEAL', reveal: dataset.reveal === 'true' });
        if (action === 'answer-taboo-yes') executeProjectedCommand({ kind: 'ANSWER_TABOO_YES' });
        if (action === 'refuse-taboo') executeProjectedCommand({ kind: 'REFUSE_TABOO' });
        if (action === 'refuse-group-dare') executeProjectedCommand({ kind: 'REFUSE_TRUTH_OR_CHAOS_GROUP_DARE' });
        if (action === 'activate-ghost') executeProjectedCommand({ kind: 'ACTIVATE_GHOST' });
        if (action === 'pass-ghost-turn') executeProjectedCommand({ kind: 'PASS_GHOST_TURN' });
        if (action === 'cast-vote' && dataset.voteCandidate && state.projection?.effect?.family === 'duel') {
          executeProjectedCommand({ kind: 'DUEL_VOTE', candidatePlayerId: dataset.voteCandidate });
        }
        if (action === 'cast-vote' && (dataset.voteCandidate === 'believe' || dataset.voteCandidate === 'lying')) {
          executeProjectedCommand({ kind: 'PARANOIA_VOTE', vote: dataset.voteCandidate });
        }
      },
      onProjectedSubmit: (text) => submitProjectedText(text)
    }, 'telegram');
    unmountTelegramPresentation = mountTelegramTopMenuController(target, {
      inGame: true,
      connected: false,
      onRoomSetup: returnToTelegramRoomSetup,
    });
  }

  if (platform.kind === 'web') {
    ensureCribbitStyles('web');
    unmountWebShell = mountWebShell(root);
    unbindWebCommands = bindWebCommands();
    unmountWebPresentation = mountWebPresentationController(root, {
      canOpenGame: () => Boolean(state.projection && state.projection.status !== 'waiting'),
      canOpenRecap: () => Boolean(state.projection?.winner),
      initialView: webView,
      onViewChange: (nextView) => {
        webView = nextView;
        updatePresentation();
      },
    });
    updatePresentation();
  } else {
    renderTelegram();
  }
  const restoredRoom = roomFromLocation();
  if (restoredRoom) joinSession(restoredRoom, platform.kind === 'telegram' ? 'Telegram Player' : 'Player');
  ensurePolling();

  return () => {
    stopPolling();
    unmountWebPresentation?.();
    unbindWebCommands?.();
    unmountWebShell?.();
    unmountTelegramPresentation?.();
    table?.();
    mounted.delete(root);
    delete root.dataset.accessSurface;
    root.replaceChildren();
  };
}
export { createFixturePreview } from './fixture-preview.ts';
