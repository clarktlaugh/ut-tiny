/** Shared by the layout and art tour modules (P99). */
/** The red failure text every hub demo shows when it cannot start. */
export function showStartError(err: unknown): void {
  console.error(err);
  const pre = document.createElement('pre');
  pre.style.cssText =
    'position:fixed;inset:16px;color:#f88;font:14px monospace;white-space:pre-wrap';
  pre.textContent = `Failed to start: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`;
  document.body.append(pre);
}
