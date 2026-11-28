const { withAppBuildGradle } = require('expo/config-plugins');

/**
 * One APK per CPU type, so that an update inside the app stays small: the app knows its own phone
 * and fetches only the code it can run. Next to those, one APK that holds both: a browser cannot
 * tell which kind of phone it is on (Chrome on Android does not say), and the 32-bit file does
 * not install on phones that are 64-bit only. The first download is therefore the file that
 * installs everywhere. It must stay under 30 MB like the others.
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
        '            universalApk true',
        '        }',
        '    }',
      ].join('\n');
      cfg.modResults.contents = cfg.modResults.contents.replace(/^android\s*\{/m, (m) => `${m}\n${block}`);
    }
    return cfg;
  });
};
