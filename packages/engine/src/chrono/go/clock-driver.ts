/**
 * Drive the clocks of time by hand or at a changing rate, for hosts and tests.
 * @module
 */
export { NewClockDriver, readClock as NewClock } from "./clock.js";
export { RateAccumulator } from "./rate.js";
