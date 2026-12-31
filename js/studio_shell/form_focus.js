/* A feature form that opens is ready to be typed in: its main size is selected.
   Without this the digits went to the view shortcuts and the model turned. */

/* The first size a person would type: the first number that is shown and in use. */
export function mainField(host) {
  return [...host.querySelectorAll('input[data-parameter-type="number"]')]
    .find(input => !input.disabled && !input.closest(".parameter-hidden, .parameter-inactive, [hidden]") && input.offsetWidth > 0) || null;
}

/* opened(): however the form was started (search, a key, the assistant), what lies over it steps aside. */
export function watchFeatureForms(host, on, opened) {
  let form = null;
  new MutationObserver(() => {
    const title = host.querySelector(".md-feature-form-title");
    if (title === form) return; // the same form redrawing its fields
    form = title;
    if (!title || !on()) return;
    opened?.();
    requestAnimationFrame(() => {
      if (host.contains(document.activeElement) || document.activeElement?.closest("dialog[open], .md-dim-editor")) return;
      const field = mainField(host);
      field?.focus({ preventScroll: true });
      field?.select?.();
    });
  }).observe(host, { childList: true, subtree: true });
}
