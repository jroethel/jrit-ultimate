/** Artifact chat: a side chat about a published page, and the page sent to any agent. */

/** Its buttons sit on the Artifacts tab, which done renders from artifacts' pages. */
export const requires = ['artifacts', 'done']
/** Other projects come from Projects' list (without it only this project is offered); a side chat is a thread (without threads the button is hidden). */
export const wants = ['projects', 'threads']
