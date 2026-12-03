const { withAppBuildGradle } = require('expo/config-plugins');

const applyInputs = "apply from: rootProject.file('../scripts/native-build/bundle-inputs.gradle')";

module.exports = (config) =>
  withAppBuildGradle(config, (config) => {
    if (!config.modResults.contents.includes(applyInputs)) {
      config.modResults.contents += '\n' + applyInputs + '\n';
    }
    return config;
  });
