export type PromptFamily = 'truth' | 'dare';
export type PromptSource = 'original' | 'manual' | 'roulette';

export interface CanonicalPromptRecord {
  readonly promptId: string;
  readonly family: PromptFamily;
  readonly text: string;
  readonly source: 'original';
  readonly minPlayers: number;
  readonly maxPlayers: number;
}

export interface EstablishedPrompt {
  readonly promptId: string;
  readonly family: PromptFamily;
  readonly text: string;
  readonly source: PromptSource;
  readonly authorPlayerId: string | null;
}

export const MANUAL_PROMPT_MIN_LENGTH = 10;
export const MANUAL_PROMPT_MAX_LENGTH = 280;

export const CRIBBIT_ORIGINAL_PROMPTS: readonly CanonicalPromptRecord[] = Object.freeze([
  { promptId: 'original-truth-school', family: 'truth', text: 'What is the funniest thing that ever happened to you at school?', source: 'original', minPlayers: 2, maxPlayers: 10 },
  { promptId: 'original-truth-talent', family: 'truth', text: 'What harmless talent would surprise this group the most?', source: 'original', minPlayers: 2, maxPlayers: 10 },
  { promptId: 'original-truth-compete', family: 'truth', text: 'Which game do you become unexpectedly competitive about?', source: 'original', minPlayers: 2, maxPlayers: 10 },
  { promptId: 'original-dare-villain', family: 'dare', text: 'Act like a cartoon villain for 20 seconds. The group guesses the type.', source: 'original', minPlayers: 2, maxPlayers: 10 },
  { promptId: 'original-dare-movie', family: 'dare', text: 'Describe a famous movie without character names. The first correct guess ends the Dare.', source: 'original', minPlayers: 2, maxPlayers: 10 },
  { promptId: 'original-dare-accent', family: 'dare', text: 'Speak in a dramatic narrator voice until your next turn begins.', source: 'original', minPlayers: 2, maxPlayers: 10 }
]);

export function validateManualPrompt(text: unknown): { readonly status: 'accepted'; readonly text: string } | { readonly status: 'rejected'; readonly reason: string } {
  if (typeof text !== 'string') return { status: 'rejected', reason: 'MANUAL_PROMPT_REQUIRED' };
  const cleaned = text.trim();
  if (cleaned.length < MANUAL_PROMPT_MIN_LENGTH || cleaned.length > MANUAL_PROMPT_MAX_LENGTH) {
    return { status: 'rejected', reason: 'MANUAL_PROMPT_LENGTH_INVALID' };
  }
  return { status: 'accepted', text: cleaned };
}

export function eligibleOriginalPrompts(family: PromptFamily, playerCount: number): readonly CanonicalPromptRecord[] {
  return CRIBBIT_ORIGINAL_PROMPTS.filter((prompt) =>
    prompt.family === family && playerCount >= prompt.minPlayers && playerCount <= prompt.maxPlayers
  );
}

export function selectRoulettePrompt(input: {
  readonly family: PromptFamily;
  readonly playerCount: number;
  readonly entropy: number;
  readonly excludePromptId?: string | null;
}): EstablishedPrompt | null {
  const eligible = eligibleOriginalPrompts(input.family, input.playerCount)
    .filter((prompt) => prompt.promptId !== input.excludePromptId);
  if (eligible.length === 0) return null;
  const index = Math.abs(Math.trunc(input.entropy)) % eligible.length;
  const selected = eligible[index];
  return {
    promptId: selected.promptId,
    family: selected.family,
    text: selected.text,
    source: 'roulette',
    authorPlayerId: null
  };
}

export function establishManualPrompt(input: {
  readonly family: PromptFamily;
  readonly text: string;
  readonly authorPlayerId: string;
}): EstablishedPrompt {
  return {
    promptId: `manual:${input.family}:${input.authorPlayerId}`,
    family: input.family,
    text: input.text,
    source: 'manual',
    authorPlayerId: input.authorPlayerId
  };
}
