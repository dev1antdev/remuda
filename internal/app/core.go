package app

// herdrUnseen is who a checkout write waits for while herdr's server still runs on the machine: its agents there are
// not the ones this remuda sees, so a write could land under their hands.
const herdrUnseen = "an agent of herdr's (its server still runs there, and this remuda does not see its agents)"
