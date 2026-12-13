/** One local clock for dispatch and capture, immune to wall-clock jumps. */
export const runnerClock = () => performance.timeOrigin + performance.now();
