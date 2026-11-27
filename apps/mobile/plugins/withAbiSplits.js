const { withAppBuildGradle } = require('expo/config-plugins');

/**
 * One APK per CPU type instead of one fat APK: each download stays small (target < 30 MB) and
 * cheap phones only fetch the code they can run. Universal APK is off on purpose.
 */
module.exports = function withAbiSplits(config, { abis = ['arm64-v8a', 'armeabi-v7a'] } = {}) {
  return withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== 'groovy') throw new Error('withAbiSplits expects a Groovy app/build.gradle');
    if (!cfg.modResults.contents.includes('// @homey abi-splits')) {
      const block = [
        '    // @homey abi-splits',
        '    splits {',
        '        abi {',
        '            enable true',
        '            reset()',
        `            include ${abis.map((a) => `"${a}"`).join(', ')}`,
        '            universalApk false',
        '        }',
        '    }',
      ].join('\n');
      cfg.modResults.contents = cfg.modResults.contents.replace(/^android\s*\{/m, (m) => `${m}\n${block}`);
    }
    return cfg;
  });
};
