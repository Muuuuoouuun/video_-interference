/** Read the URL from this child after it has bound an OS-assigned port.
 * Polling a fixed address could send test projects to an actual editor. */
export function workerUrl(child) {
  return new Promise((resolve, reject) => {
    let output = '', errors = '';
    const timer = setTimeout(() => fail(new Error('Worker readiness timed out')), 20_000);
    function cleanup() {
      clearTimeout(timer);
      child.off('exit', exit);
      child.off('error', fail);
      child.stdout.off('data', read);
      child.stderr.off('data', collect);
    }
    function fail(error) {
      cleanup();
      reject(new Error(`${error.message}\n${output}${errors}`, { cause: error }));
    }
    function exit(code) { fail(new Error(`Worker exited before listening (${code})`)); }
    function collect(chunk) { errors += chunk; }
    function read(chunk) {
      output += chunk;
      const match = /^Video Interference worker ready: (http:\/\/127\.0\.0\.1:[1-9]\d*)\r?\n/m.exec(output);
      if (match) { cleanup(); resolve(match[1]); }
    }
    if (child.exitCode !== null || child.signalCode !== null) return exit(child.exitCode);
    child.once('exit', exit);
    child.once('error', fail);
    child.stderr.on('data', collect);
    child.stdout.on('data', read);
  });
}
