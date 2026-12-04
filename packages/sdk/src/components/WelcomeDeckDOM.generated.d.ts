import type { ComponentType } from 'react';

export declare const WelcomeHeading: ComponentType<{
  greeting: string;
  subtitle: string;
}>;
export declare const WelcomeSummary: ComponentType<{
  title: string;
  preview: string;
  ornament: string;
}>;
export declare const WelcomeDetail: ComponentType<{
  title: string;
  bodyText: string;
  ornament: string;
  actionLabel: string;
  onSelect: () => void;
}>;
