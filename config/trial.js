// Length of the free trial granted to new accounts, in days.
//
// Every trial end date and first-charge schedule is derived from this value,
// so the trial length and the day the card is charged can never drift apart.
// Trials that already started keep the end date and charge they were created
// with; this only affects trials started after the change.
const TRIAL_DAYS = 7;

module.exports = { TRIAL_DAYS };
