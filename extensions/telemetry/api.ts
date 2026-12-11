/** The Telemetry tab's contract: what it is built from. It has no service for other extensions. */

/** Telemetry is a tab of the System surface: without system it stays off. */
export const requires = ['system']

/** The Plans card shows the usage windows `limits` keeps; without it the card is left out. */
export const wants = ['limits']
