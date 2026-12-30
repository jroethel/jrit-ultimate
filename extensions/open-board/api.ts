/** Open: a read-only board of everything open, grouped by who it waits on. */
export const requires = ['inbox']

/**
 * The Goals group lists every conversation's goals through goal's document; without it the group is left out. Done's
 * landings tell which concluded branches landed; without them only the worktree index does.
 */
export const wants = ['goal', 'done']
