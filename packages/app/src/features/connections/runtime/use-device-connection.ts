import { useEffect } from 'react';
import { Platform } from 'react-native';

export function useDeviceConnection(account: string | null) {
  useEffect(() => {
    if (!account || (Platform.OS !== 'ios' && Platform.OS !== 'android')) return;
    let mounted = true;
    let close: (() => void) | undefined;
    void import('./device-connection').then(({ serveDevice }) => {
      if (mounted) close = serveDevice(account);
    });
    return () => {
      mounted = false;
      close?.();
    };
  }, [account]);
}
