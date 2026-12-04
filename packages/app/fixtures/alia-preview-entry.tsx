// Used only by the sibling Alia APK. Explicit links still enter through the app's router.
import { renderRootComponent } from 'expo-router/build/renderRootComponent';
import { useEffect, useState } from 'react';
import { Linking } from 'react-native';
import { FixtureApp } from './entry';

function AliaPreviewApp() {
  const [launch, setLaunch] = useState<'pending' | 'link' | 'icon'>('pending');
  useEffect(() => {
    let mounted = true;
    Linking.getInitialURL().then(
      (url) => {
        if (mounted) setLaunch(url ? 'link' : 'icon');
      },
      () => {
        if (mounted) setLaunch('icon');
      },
    );
    return () => {
      mounted = false;
    };
  }, []);

  if (launch === 'pending') return null;
  return <FixtureApp location={launch === 'icon' ? '/__fixtures/alia' : undefined} />;
}

renderRootComponent(AliaPreviewApp);
