module.exports = {
  dependency: {
    platforms: {
      android: {
        packageImportPath: 'import ai.gemies.bloom.GemiesBloomPackage;',
        packageInstance: 'new GemiesBloomPackage()',
      },
      ios: null,
    },
  },
};
