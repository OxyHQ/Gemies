import { vi } from 'vitest';

// Host modules used by the Bloom language renderer in a node-based component test.
vi.mock('react-native', async () =>
  (await import('@/shared/testing/native-module-stubs')).reactNativeModule({ OS: 'web' }),
);
vi.mock('react-native-reanimated', async () =>
  (await import('@/shared/testing/native-module-stubs')).reanimatedModule(),
);
vi.mock('react-native-svg', async () =>
  (await import('@/shared/testing/native-module-stubs')).svgModule(),
);
vi.mock('react-native-gesture-handler', async () =>
  (await import('@/shared/testing/native-module-stubs')).gestureHandlerModule(),
);
vi.mock('react-native-screens', async () =>
  (await import('@/shared/testing/native-module-stubs')).screensModule(),
);
vi.mock('react-native-safe-area-context', async () =>
  (await import('@/shared/testing/native-module-stubs')).safeAreaModule(),
);
vi.mock('expo-blur', async () =>
  (await import('@/shared/testing/native-module-stubs')).blurModule(),
);

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => {}),
    removeItem: vi.fn(async () => {}),
  },
}));
