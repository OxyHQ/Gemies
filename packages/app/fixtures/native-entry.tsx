// Explicit entry for a local native fixture APK. The ordinary Android/iOS entry renders App.
import { renderRootComponent } from 'expo-router/build/renderRootComponent';
import { FixtureApp } from './entry';

renderRootComponent(FixtureApp);
