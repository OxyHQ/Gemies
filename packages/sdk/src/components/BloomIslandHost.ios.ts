import type GeneratedBloomIsland from './native-specs/BloomIslandViewNativeComponent';

export function getBloomIslandHost(): typeof GeneratedBloomIsland {
  // Register the static Fabric config only when this binary advertises the Gemies island.
  return require('./native-specs/BloomIslandViewNativeComponent').default;
}
