/** Missing or wrong fields on a form: scroll to the first one and focus it. The red marks themselves come from Field and FieldError. */
export type FieldErrors = Record<string, string>;

export function scrollToFirstError(root: HTMLElement | null) {
  // wait for the red marks to be drawn, then find the first one
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const el = root?.querySelector<HTMLElement>('[data-invalid="true"]');
    if (!el) return;
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'center' });
    window.setTimeout(() => el.querySelector<HTMLElement>('input, select, textarea, button')?.focus({ preventScroll: true }), calm ? 0 : 350);
  }));
}

/** Drop the error of one field once it has been fixed (the message fades out). */
export const without = (errs: FieldErrors, key: string): FieldErrors => {
  if (!(key in errs)) return errs;
  const { [key]: _gone, ...rest } = errs;
  return rest;
};
