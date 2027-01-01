/** A permission prompt can remain unanswered forever. Release the editor on
 * cancellation and still close any stream the browser grants afterwards. */
export async function acquireMicrophone(getUserMedia, signal) {
  if (signal.aborted) return null;
  let cancel;
  const cancelled = new Promise(resolve => { cancel = () => resolve(null); });
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const requested = getUserMedia({ audio: true }).then(stream => {
      if (signal.aborted) { stopMicrophone(stream); return null; }
      return stream;
    });
    const stream = await Promise.race([requested, cancelled]);
    if (signal.aborted && stream) { stopMicrophone(stream); return null; }
    return stream;
  } finally { signal.removeEventListener('abort', cancel); }
}

export function stopMicrophone(stream) {
  stream?.getTracks().forEach(track => track.stop());
}
