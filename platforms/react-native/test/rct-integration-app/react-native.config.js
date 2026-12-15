const path = require('path');

const reactNativeRoot = path.resolve(__dirname, '../..');

module.exports = {
  project: {
    ios: {sourceDir: '.'},
  },
  dependencies: {
    '@shopify/checkout-kit-react-native': {
      root: reactNativeRoot,
    },
  },
};
