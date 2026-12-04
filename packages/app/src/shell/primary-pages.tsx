import { Slot } from 'expo-router';
import type { ReactNode } from 'react';

export const PrimaryPages = Slot;

// Web renders the focused route and has no retained pager to reset after sign-in.
export function usePrimaryWelcome(_showing: boolean) {}

export function PrimaryNavigationProvider({
  children,
}: {
  children: ReactNode;
  scope: string;
  guest: boolean;
}) {
  return children;
}
