/**
 * Which workspace does a repository belong to.
 *
 * Two consumers, one rule set, deliberately:
 *   - the Table bridge (src/main/tableBridge.ts) picks the channel to post into
 *   - the Office view (src/renderer/src/scene/office/) puts one room per
 *     workspace, so a glance answers "which business has agents blocked"
 *
 * If these two ever disagree, the record and the picture of the record disagree,
 * which is worse than either being wrong on its own. So it is computed once,
 * here, from a pure function over a repo path and its git remote.
 *
 * ─── This table is deployment configuration ─────────────────────────────────
 *
 * The rules below describe one operator's businesses, not a universal truth.
 * They live in source because there is exactly one deployment today and a
 * config field nobody edits is speculative weight. This is the single place to
 * change when that stops being true; nothing else reads the names.
 *
 * Matching is deliberately conservative. A repo that matches nothing lands in
 * `personal` rather than being guessed into a client's room, because a task
 * shown under the wrong business is worse than one shown under none.
 */

export type WorkspaceId =
  | '8gi'
  | 'ndi'
  | 'foodstack'
  | 'easyrfp'
  | 'scf'
  | 'brotherhood'
  | 'personal';

export interface WorkspaceMeta {
  id: WorkspaceId;
  /** Room label in the Office view. Plain business name, no product jargon. */
  label: string;
  /**
   * Substrings matched case-insensitively against the repo path AND its git
   * remote URL. Keep them specific enough not to collide: `scf` alone would
   * match any path containing those three letters, so the rules use the fuller
   * forms that actually appear in a remote.
   */
  match: readonly string[];
}

/**
 * Order matters: the FIRST workspace with a matching token wins, so the more
 * specific names are listed before the more general ones. `personal` carries no
 * tokens; it is the fallback, never a match.
 */
export const WORKSPACES: readonly WorkspaceMeta[] = [
  { id: 'ndi', label: 'Neurodiversity Ireland', match: ['neurodiversityireland', 'ndi-', '/ndi', 'adhdiversity'] },
  { id: 'foodstack', label: 'FoodstackOS', match: ['foodstack'] },
  { id: 'easyrfp', label: 'EasyRFP', match: ['easyrfp', 'easy-rfp'] },
  { id: 'scf', label: 'SCF Design Lab', match: ['scf-design', 'scfdesign', 'scf-lab'] },
  { id: 'brotherhood', label: 'Brotherhood Tattoo', match: ['brotherhood'] },
  { id: '8gi', label: '8GI', match: ['8gi', '8gent', 'munder-difflin'] },
  { id: 'personal', label: 'Personal', match: [] }
];

const FALLBACK: WorkspaceMeta = WORKSPACES[WORKSPACES.length - 1];

/**
 * Resolve a repo to its workspace.
 *
 * @param repoPath  absolute path to the working tree (may be empty)
 * @param remoteUrl origin URL when known; a path alone is often ambiguous
 *                  (`~/work/app`) where the remote is not.
 */
export function workspaceForRepo(repoPath: string, remoteUrl?: string): WorkspaceMeta {
  const hay = `${repoPath ?? ''}\n${remoteUrl ?? ''}`.toLowerCase();
  if (!hay.trim()) return FALLBACK;
  for (const ws of WORKSPACES) {
    for (const token of ws.match) {
      if (hay.includes(token)) return ws;
    }
  }
  return FALLBACK;
}

/** Look a workspace up by id, falling back rather than throwing. */
export function workspaceById(id: string | undefined): WorkspaceMeta {
  return WORKSPACES.find((w) => w.id === id) ?? FALLBACK;
}

/**
 * Table's channel convention is `ws-<workspace>--<team>`; `agent-channel` builds
 * that name itself and only wants the two halves. The team half is the repo's
 * own directory name so two projects in one business stay separately readable,
 * while `agent-channel list <workspace>` still shows the whole business.
 */
export function teamSlugForRepo(repoPath: string): string {
  const base = (repoPath ?? '').replace(/[/\\]+$/, '').split(/[/\\]/).pop() ?? '';
  const slug = base.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return slug || 'hive';
}
