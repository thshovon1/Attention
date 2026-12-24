// Small sums that pages and workers share. ui.js needs a page, this doesn't.
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
