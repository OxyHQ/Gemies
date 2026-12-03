import { GemieThread, type GemieThreadProps } from './GemieThread';

/** Metro drops the native preview and its layout, Markdown and avatar work from ordinary bundles. */
export function ExchangeThread(props: GemieThreadProps) {
  if (process.env.EXPO_PUBLIC_ALIA_FIXTURES === '1' && props.readOnly) {
    const { CompiledExchangePreview } =
      require('./CompiledExchange.android') as typeof import('./CompiledExchange.android');
    return <CompiledExchangePreview {...props} />;
  }
  return <GemieThread {...props} />;
}
