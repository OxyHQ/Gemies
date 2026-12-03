const path = require('node:path');

module.exports = {
  dependencies: {
    'gemies-bloom': {
      root: path.join(__dirname, 'modules', 'gemies-bloom'),
      platforms: { ios: null },
    },
  },
};
