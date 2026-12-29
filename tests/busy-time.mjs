/** Milliseconds of work a call takes on the processor. A clock on the wall also counts what other programs do meanwhile. */
export function busyTime(call) {
  const before = process.cpuUsage(); call();
  const { user, system } = process.cpuUsage(before);
  return (user + system) / 1000;
}
