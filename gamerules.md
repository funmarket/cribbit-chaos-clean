# Cribbit CHAOS canonical rule registry — P1 rebaseline

This file is a **rule authority registry**, not gameplay implementation. It replaces the unrecoverable P1 publication artifact without inventing lost clause wording. P1 implements no game rules. Future gameplay work must cite the applicable permanent rule-family ID here and then the exact approved clause/source available at that phase.

## Source discipline

- Clean-rebuild authority: this repository's `docs/rule-index.md`, `docs/decisions.md`, `docs/command-domains.md`, `requirements.md`, `structure.md` and `docs/testing.md`.
- Legacy evidence is read-only and pinned to `funmarket/cribbit-chaos@77c455901516205633eb15e96f51a84206eb8174`.
- Legacy runtime behavior is never authoritative merely because it exists in code.
- The old implementation is evidence only; no legacy runtime, reducer, session orchestration, API state authority or persistence logic may be imported into the clean rebuild.
- Any rule marked unresolved remains unresolved. No architecture or implementation phase may silently choose a default.
- The unrecoverable pre-rebaseline gamerules blob is not recreated by guessing. This registry supersedes that publication checkpoint.

## Permanent rule-family index

| Permanent ID | Topic | Authority status |
|---|---|---|
| `RULE-OBJECTIVE` | Game Objective | LOCKED |
| `RULE-DECK` | Canonical Physical Deck — CHAOS-133-V1 | LOCKED |
| `RULE-OPENING` | Starting Hand | LOCKED |
| `RULE-PULSE` | CHAOS Pulse — Internal Draw/Deal System | LOCKED ARCHITECTURE |
| `RULE-ACQUISITION` | Opening Deal vs Post-Start Draws | LOCKED |
| `RULE-TURN` | Normal Turn Structure | LOCKED |
| `RULE-NUMBER` | Number | LOCKED |
| `RULE-SKIP` | Skip | LOCKED |
| `RULE-REVERSE` | Reverse | LOCKED |
| `RULE-DRAW` | Draw | PARTLY LOCKED |
| `RULE-WILD` | Wild | LOCKED |
| `RULE-PROMPTS` | Prompt Architecture | LOCKED |
| `RULE-PREGAME` | Pre-Game Player Content | LOCKED |
| `RULE-TRUTH` | Truth | LOCKED |
| `RULE-DARE` | Dare | LOCKED TARGET-FIRST RULE |
| `RULE-PARANOIA-ENTRY` | Paranoia | LOCKED CORE IDENTITY |
| `RULE-PARANOIA-CLASSIC` | Paranoia Classic | LOCKED |
| `RULE-PARANOIA-STRANGER` | Paranoia Stranger / Online | LOCKED |
| `RULE-DUEL` | Duel | LOCKED |
| `RULE-TABOO` | Taboo | LOCKED |
| `RULE-HIJACK` | Hijack | LOCKED |
| `RULE-TAG` | TAG / TAG ALONG | LOCKED CORE |
| `RULE-TRUTH-OR-CHAOS` | Truth or Chaos | LOCKED (OWNER SUPERSEDED 2026-12-27; NOPE ELIGIBILITY UNRESOLVED) |
| `RULE-CHAOS` | Chaos | LOCKED (OWNER SUPERSEDED 2026-12-27; EXTRA CATALOGUE UNRESOLVED) |
| `RULE-BLIND-SWAP` | Chaos Effect: Blind Swap | LOCKED (OWNER SUPERSEDED 2026-12-27) |
| `RULE-CHAOS-REVERSE` | Chaos Effect: Reverse Order | LOCKED |
| `RULE-MACHIAVELLI` | Machiavelli | LOCKED SIX-CHOICE MODEL |
| `RULE-MACHIAVELLI-CONVERT` | Machiavelli: Convert the Weak | LOCKED |
| `RULE-MACHIAVELLI-TABOO` | Machiavelli: Taboo for All | LOCKED |
| `RULE-MACHIAVELLI-NO-MERCY` | Machiavelli: No Mercy | LOCKED |
| `RULE-MACHIAVELLI-PARANOIA` | Machiavelli: Paranoia Spreads | LOCKED |
| `RULE-MACHIAVELLI-PRESSURE` | Machiavelli: Double the Pressure | LOCKED |
| `RULE-MACHIAVELLI-CONFESSION` | Machiavelli: Reverse Confession | LOCKED |
| `RULE-GHOST` | Ghost | NEW LOCKED CORE / SOME DETAILS UNRESOLVED |
| `RULE-DIG-ME` | DIG ME | LOCKED CORE |
| `RULE-REVERSE-CONFESSION` | Reverse Confession | LOCKED (OWNER SUPERSEDED 2026-12-27) |
| `RULE-NOPE` | Nope | NEW NARROW ROLE |
| `RULE-PASS` | Pass / Not for Me | LOCKED WHERE SPECIFIED |
| `RULE-REWIND` | Rewind | LOCKED |
| `RULE-FLAG` | Flag | LOCKED |
| `RULE-ANSWER-PRIVACY` | Answer Modes and Privacy | LOCKED |
| `RULE-BOTS` | Bots | LOCKED |
| `RULE-PUBLIC-SOCIAL` | Public Social Visibility | LOCKED |
| `RULE-TIMEOUT` | Timeouts | LOCKED ARCHITECTURE |
| `RULE-MODAL` | Active Modal Close Rule | LOCKED |
| `RULE-DISCARD` | Resolved Discard vs Active Effect | LOCKED |
| `RULE-CONTINUATION` | Continue / Win Boundary | LOCKED |
| `RULE-UNRESOLVED` | Current Explicitly Unresolved Rules | UNRESOLVED REGISTRY |
| `RULE-PROVENANCE` | Rule Preservation Protocol | LOCKED PROCESS |
| `RULE-RULE-CHANGES` | Local Snapshot Warning | LOCKED PROCESS |

## Owner-approved normal-turn corrections — 2026-09-21

These clauses are **LOCKED owner corrections**. They supersede any older donor/runtime behavior that conflicts with them and belong to the existing `RULE-OPENING`, `RULE-ACQUISITION`, `RULE-TURN`, `RULE-NUMBER`, and `RULE-DRAW` authority.

### Special cards played from hand

1. On a player's own normal turn, when the current top card on the **Play pile** is **not** a Special card, that player may play a Special card from their hand **regardless of the color or number** of the card that was played before them.
2. For this rule, **Special card** means any canonical non-`number` card family. **Regular card** means a canonical `number` card.
3. A player may **not** play a Special card from their hand immediately on top of a Special card that was played by the immediately preceding player.
4. When the Play pile top is such a preceding-player Special card, the current player must either:
   - play a Regular/`number` card that is otherwise legal under the ordinary Number/turn rules; or
   - draw a card.
5. This correction governs normal hand-play eligibility. It does not change the separate forced-on-draw rules for cards that auto-play when drawn, and it does not replace any family-specific Special-card resolution after a Special card is legally played.

### Voluntary draw even when a legal play exists

1. A player is **not forced to play a card from their hand merely because they have a legal match**.
2. On their normal turn, the player may choose to **skip playing from hand and draw a card instead**, even when one or more legal hand plays exist.
3. The presence of a legal playable card must therefore never disable the normal Draw choice by itself.
4. A voluntary normal draw **automatically ends that player's ordinary turn**. A normally drawn card is added to the player's hand and cannot be voluntarily played during that same turn.
5. If the voluntarily drawn card is subject to a separate forced-on-draw rule, its mandatory forced resolution still occurs immediately. After that forced resolution/continuation completes, turn progression follows the forced card's explicit rule; absent such an explicit exception, the drawing player's turn ends.
6. This resolves only the voluntary normal-draw continuation. It does **not** silently resolve any separate turn-loss detail belonging to the special `DRAW` card family.

### Opening deal is not a forced draw

1. The initial **7-card opening deal** is game setup, not a post-start draw action.
2. A player may receive Special cards in their initial 7-card hand.
3. Any Special card received during the opening deal **stays in that player's hand**. It does **not** auto-trigger, auto-play, reveal, or begin its Special-card effect merely because it was dealt.
4. Forced-on-draw behavior begins only for qualifying cards acquired **after the game has started** through an actual draw, penalty draw, or other post-start acquisition that the applicable rule classifies as forced-on-draw.
5. A Special card that entered the hand during the opening deal may later be played from hand according to the normal hand-play eligibility rules, including the rule that a Special card from hand cannot be stacked directly on a Special card played by the immediately preceding player.

## Owner-approved rule decisions — 2026-12-27

These clauses are **LOCKED owner decisions** explicitly approved by Bashir on December 27, 2026. They supersede the corresponding previously unresolved clauses while preserving their original permanent rule IDs.

### Chaos — `RULE-CHAOS-005` / `RULE-BLIND-SWAP-006` / `RULE-BLIND-SWAP-007`

1. (`RULE-CHAOS-005`) The server selects between **Blind Swap** and **Reverse Order** with equal probability (50% each).
2. (`RULE-BLIND-SWAP-007`) Blind Swap routes every player's outgoing transfer to their **physical seat-left**, independent of current turn direction.
3. (`RULE-BLIND-SWAP-006`) Every player transfers three randomly selected cards, or all cards they hold if they hold fewer than three.
4. All transfers commit simultaneously. Transferred cards do not auto-trigger, and no mid-transfer winner is declared. The existing Chaos Reverse Order persistence and clearing lifecycle is preserved.

### Truth or Chaos — `RULE-TRUTH-OR-CHAOS-015` / `RULE-TRUTH-OR-CHAOS-016`

1. (`RULE-TRUTH-OR-CHAOS-016`) The instigator asks the question; all other eligible players answer privately and independently.
2. Unanimous comparable answers succeed with no punishment. Disagreement triggers one collective group Dare.
3. (`RULE-TRUTH-OR-CHAOS-015`) Each participant may refuse the group Dare individually, with exactly **Draw 2** as their penalty. Every required response and any resulting forced draw must resolve before continuation. No collective penalty applies for another player's refusal.

### Reverse Confession — `RULE-REVERSE-CONFESSION-004`

1. (`RULE-REVERSE-CONFESSION-004`) The selected target confesses about themselves, real or invented.
2. The target never reveals which. Submission completes the effect through the canonical continuation.
3. There is no truth/lie vote, invented penalty, or additional group phase.

### Duel — `RULE-DUEL-003` / `RULE-TIMEOUT`

1. (`RULE-DUEL-003`) The challenger chooses **15**, **30**, or **60** seconds per answer.
2. (`RULE-TIMEOUT`) The server owns deadlines. Each duelist gets the selected duration for their answer.
3. If an answer times out, the Duel resolves without a Duel winner, without a fabricated answer, and without any additional penalty.
4. Locked group-vote rules (including ties and two-player Duels) are preserved. Duel recap scoring remains separate from actual game victory.

## Explicit unresolved registry

The following remain unresolved and **must not receive implementation defaults** during P1 or by convenience in later phases: special Draw-card-family turn-loss detail; Taboo timeout; Hijack final-card boundary; TAG nesting; Paranoia Spreads probabilities; Ghost penalty and old attack details; DIG ME refusal; Nope eligibility for Truth or Chaos; extra Chaos catalogue; Pulse tuning; Truth/Dare response timeout consequence; and any other clause explicitly identified as unresolved in the clean authority documents.

## P1 architecture invariants relevant to future rules

1. There is one authoritative gameplay engine. Clients submit commands and render authorized projections; they never own canonical game state transitions.
2. The future server validates identity, authorization and revision, invokes the engine, persists the result, commits it and only then publishes authorized state/events.
3. No local fallback runtime, compatibility game path, second reducer or frontend deck/prompt authority is permitted.
4. Command families remain separated by domain. Do not create a monolithic reducer, script, service or catch-all feature module.
5. Domain rules, application wiring/orchestration, presentation features and database/persistence adapters remain cleanly separated.
6. A legacy behavior can inform a proposal but cannot silently override the clean authority set.
7. P1 does not authorize gameplay implementation, API gameplay mutations, database behavior, board/card migration, Roulette UI extraction or final Telegram integration.

## Rebaseline note

The prior P1 frozen artifact bytes were lost through a corrupt transfer. Their historical hashes remain evidence of that lost publication, not a requirement to fabricate matching bytes. This file is the new explicit baseline and records only what the accessible authority set supports.
