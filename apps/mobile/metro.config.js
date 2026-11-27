const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
// sql.js (web preview only) ships its engine as a .wasm asset.
config.resolver.assetExts.push('wasm');
module.exports = config;
