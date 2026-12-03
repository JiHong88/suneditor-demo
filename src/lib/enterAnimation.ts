/**
 * CSS (tw-animate-css) entrance animations for reference pages.
 * CSS instead of framer-motion so server-rendered content animates on first paint
 * without waiting for hydration. Delay classes stagger the columns.
 */
const BASE = "animate-in fade-in animation-duration-500 fill-mode-backwards";

export const enterUp = `${BASE} slide-in-from-bottom-4`;
export const enterStart = `${BASE} slide-in-from-start-4`;
export const enterEnd = `${BASE} slide-in-from-end-4`;
