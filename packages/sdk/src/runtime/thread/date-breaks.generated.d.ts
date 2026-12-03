export declare function visitDateBreaks(
  messages: readonly { readonly id: string; readonly createdAt?: string }[],
  showTime: boolean,
  previousDate: Date | undefined,
  visit: (messageId: string, date: Date) => void,
): Date | undefined;
