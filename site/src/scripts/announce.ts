/** One polite live region for what a control has just done. */
let live: HTMLElement | undefined;

export function announce(text: string): void {
  if (!live) {
    live = document.createElement("p");
    live.className = "sr-only";
    live.setAttribute("role", "status");
  }
  // Behind an open dialog nothing is read out.
  const host = document.querySelector("dialog[open]") ?? document.body;
  if (live.parentElement !== host) host.append(live);
  live.textContent = text;
}

const FEEDBACK_MS = 1600;

/** The button itself says what it has just done, for a moment. */
export function answer(button: HTMLElement, text: string): void {
  button.dataset.texto ??= button.textContent!;
  button.textContent = text;
  announce(text);
  setTimeout(() => (button.textContent = button.dataset.texto!), FEEDBACK_MS);
}
