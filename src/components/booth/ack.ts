/**
 * Fire-and-forget device readiness confirmation.
 *
 * Each device calls this once it has received and rendered the finished
 * strip. The server starts the 15-minute expiry countdown only after BOTH
 * devices confirmed; repeats are idempotent and never reset the timer.
 */
export function confirmSessionReady(code: string, side: 'a' | 'b'): void {
  void fetch(`/api/sessions/${code}/ack`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ side }),
    keepalive: true,
  }).catch(() => {
    /* the hard lifetime is the fallback if this never lands */
  })
}
