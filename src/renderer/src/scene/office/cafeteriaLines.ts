// Cafeteria small-talk for the officers.
//
// An agent on a break gets a one-liner above its head. Two kinds:
//   • solo  - one quip shown above a single agent at a break spot
//   • pair  - a short exchange between two agents at the same table
//
// ─── Why this file was rewritten ────────────────────────────────────────────
//
// The previous version was sitcom banter: verbatim catchphrases and multi-beat
// bits lifted from the show the original cast came from. Two problems, either
// one sufficient. It is someone else's copyrighted dialogue in a product we
// ship, and it puts another company's characters in front of our users. Every
// line below is original and written for these eight officers.
//
// Lines are kept short so they fit the ThoughtBubble (about MAX_WIDTH).
// Character keys match OfficeCharacterName; an officer without bespoke lines
// falls back to the shared pool, so the floor never feels empty.
//
// House style: flat, dry, and about the work. These are colleagues on a coffee
// break, not a comedy act. No em dashes.

import type { OfficeCharacterName } from './cast';

/** Where an agent is lingering - picks a contextual line pool. */
export type BreakSpot = 'coffee' | 'vending' | 'snack' | 'table';

const pick = <T,>(arr: readonly T[], seed: number): T =>
  arr[((seed % arr.length) + arr.length) % arr.length];

// ─── solo lines, by spot ─────────────────────────────────────────────────────

const COFFEE: readonly string[] = [
  'waiting on the kettle, not on you',
  'this is the good stuff',
  'third cup. still counting.',
  'someone left the pot empty again',
  'letting a build finish without watching it',
  'the machine and I have an understanding',
];

const VENDING: readonly string[] = [
  'it took the coin and thought about it',
  'row B has never once worked',
  'negotiating with a spring',
  'shaking it. politely.',
  'one snack, purely structural',
  'this is a load-bearing biscuit',
];

const SNACK: readonly string[] = [
  'who finished the good ones',
  'a small and reasonable treat',
  'these were communal, allegedly',
  'second breakfast, no notes',
  'eating instead of refreshing the logs',
];

const TABLE: readonly string[] = [
  'five minutes away from the terminal',
  'letting the tests run without me',
  'reading the standup notes properly',
  'thinking about it, which counts as work',
  'I needed this, honestly',
  'not looking at the board. not once.',
];

const SPOT_POOL: Record<BreakSpot, readonly string[]> = {
  coffee: COFFEE, vending: VENDING, snack: SNACK, table: TABLE,
};

// ─── officer flavour - overrides the generic pool when present ───────────────

const BY_CHARACTER: Partial<Record<OfficeCharacterName, readonly string[]>> = {
  aijames:  ['who owns this one?', 'decide now, refine later', 'I read the whole thread so you do not have to', 'good. what is next.'],
  rishi:    ['it is not tested, so it is not shipped', 'that is three files, let us scope it', 'show me the command output', 'fewer moving parts, please'],
  samantha: ['would anyone actually use this?', 'what job is this doing for them?', 'that is a feature looking for a problem', 'ship the small one first'],
  moira:    ['the spacing is off by two', 'contrast fails on that one', 'it works, but it does not feel right', 'someone has to care about the empty state'],
  karen:    ['where is that token stored?', 'rotate it, then tell me', 'deny by default, always', 'that log line has a name in it'],
  luis:     ['upstream already solved this', 'we can import the idea, not the code', 'who else is running it?', 'the docs are the product'],
  zara:     ['what is the one sentence?', 'nobody reads the second paragraph', 'that is a feature, not a story', 'say it plainer'],
  solomon:  ['was that decision written down?', 'the record or it did not happen', 'who approved it, and when', 'I am checking the trail'],
};

/** A one-line quip for an agent idling at a break spot. */
export function pickSoloLine(character: OfficeCharacterName, spot: BreakSpot, seed: number): string {
  const bespoke = BY_CHARACTER[character];
  // Mostly contextual to the spot, occasionally in character.
  if (bespoke && seed % 3 === 0) return pick(bespoke, seed);
  return pick(SPOT_POOL[spot], seed);
}

// ─── pair exchanges ──────────────────────────────────────────────────────────

type Exchange = readonly string[];

/** Generic back-and-forth any two table-mates can draw from. */
const EXCHANGES: readonly Exchange[] = [
  ['did it pass?', 'it passed locally.', 'so, no.'],
  ['how long is the build?', 'nine minutes.', 'so we are here for nine minutes.'],
  ['I rewrote it.', 'smaller?', 'half the size.', 'good.'],
  ['who reviewed this?', 'nobody yet.', 'then it is not done.'],
  ['it works on main.', 'it works on YOUR main.'],
  ['I have a question.', 'is it about scope?', 'it is always about scope.'],
  ['can we ship Friday?', 'we can ship Monday.', 'fine.'],
  ['the logs say it is fine.', 'the users say it is not.', 'the users win.'],
  ['I added a flag for it.', 'default off?', 'default off.', 'then I have no notes.'],
  ['that is a lot of new code.', 'it deletes more than it adds.', 'carry on.'],
  ['do we need this now?', 'no.', 'then it goes on the list.'],
  ['it is one line.', 'it is never one line.'],
  ['I could not reproduce it.', 'I could. every time.', 'send me the steps.'],
  ['is anyone on call tonight?', 'the tests are.', 'that is not an answer.'],
  ['I want to refactor the whole thing.', 'fix the bug first.', 'fine.'],
  ['the demo went well.', 'the demo always goes well.'],
  ['what happens if it fails?', 'nothing, quietly.', 'that is the problem.'],
  ['I read the spec.', 'and?', 'we are building something else.'],
];

// Everything any table-mate pair can draw from.
const PAIR_POOL: readonly Exchange[] = EXCHANGES;

// Keyed off the SPEAKER so, when a particular officer sits down first, they get
// to open with the thing they always say.
const KEYED_EXCHANGES: Partial<Record<OfficeCharacterName, Exchange>> = {
  aijames:  ['so who owns it?', 'I do, apparently.', 'good, that was the meeting.'],
  rishi:    ['how many files does it touch?', 'seven.', 'then we are scoping it again.'],
  samantha: ['who asked for this?', 'nobody, yet.', 'that is my point.'],
  moira:    ['the empty state is broken.', 'nobody will see it.', 'everybody sees it first.'],
  karen:    ['where does that key live?', 'in the env file.', 'in WHICH env file.'],
  luis:     ['somebody has already built this.', 'so we copy it?', 'so we learn from it.'],
  zara:     ['what is the headline?', 'it is a bit long.', 'then it is not the headline.'],
  solomon:  ['is that written down anywhere?', 'it was in the chat.', 'that is a no.'],
};

/** A multi-beat exchange for two agents sharing a table. Beats alternate:
 *  index 0 = `speaker`, 1 = the table-mate, 2 = speaker, … */
export function pickExchange(speaker: OfficeCharacterName, seed: number): Exchange {
  const keyed = KEYED_EXCHANGES[speaker];
  if (keyed && seed % 4 === 0) return keyed;
  return pick(PAIR_POOL, seed);
}
