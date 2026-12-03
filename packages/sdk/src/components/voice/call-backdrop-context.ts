import { createContext, type ReactNode } from 'react';

/** A minimised call lends its live background to the conversation panel hosting it. */
export const CallBackdropContext = createContext<((backdrop: ReactNode) => void) | null>(null);
