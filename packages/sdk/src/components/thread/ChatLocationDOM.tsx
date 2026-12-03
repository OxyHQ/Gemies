import { $react, m$onLongPress } from '@oxy.so/bloom-language/dom';
import { resolveMessageMediaPaint, useMessageMediaHold } from '@oxy.so/bloom/message-media';
import { useTheme } from '@oxy.so/bloom/theme';
import { useCallback } from 'react';
import { ChatLocation as BloomLocation } from './ChatLocationDOM.generated';
import { ChatLocationFallback, type ChatLocationCardProps } from './ChatLocationFallback';

function MapGrid({ wash, border }: { wash: string; border: string }) {
  return (
    <div
      aria-hidden
      style={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        backgroundColor: wash,
        backgroundImage: `linear-gradient(to left, ${border} 1px, transparent 1px), linear-gradient(to top, ${border} 1px, transparent 1px)`,
        backgroundSize: '28px 28px',
      }}
    />
  );
}

export function ChatLocation(props: ChatLocationCardProps) {
  if (typeof useMessageMediaHold !== 'function' || typeof m$onLongPress !== 'function') {
    return <ChatLocationFallback {...props} />;
  }
  return <CompiledPlace {...props} />;
}

function CompiledPlace({ tone, onColor, onPress, ...place }: ChatLocationCardProps) {
  const onHold = useMessageMediaHold();
  const paint = resolveMessageMediaPaint(useTheme(), tone, onColor);
  const map = useCallback(
    () => $react(MapGrid, () => ({ wash: paint.wash, border: paint.border })),
    [paint.wash, paint.border],
  );
  return (
    <div style={{ width: 260, maxWidth: '100%' }} data-testid="gemie-location">
      <BloomLocation
        {...place}
        titleColor={paint.text}
        addressColor={paint.textMuted}
        markerColor={paint.accent}
        mapHeight={100}
        map={map}
        onOpen={onPress}
        onHold={onHold}
      />
    </div>
  );
}
