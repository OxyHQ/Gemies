const path = require('node:path');

module.exports = {
  dependencies: {
    'gemies-bloom-ios': {
      root: path.join(__dirname, 'modules', 'gemies-bloom-ios'),
      platforms: { android: null },
    },
    'gemies-bloom': {
      root: path.join(__dirname, 'modules', 'gemies-bloom'),
      platforms: { ios: null },
    },
  },
};
