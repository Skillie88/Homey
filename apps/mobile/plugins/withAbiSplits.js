const { withAppBuildGradle, withGradleProperties } = require('expo/config-plugins');

/**
 * One APK per CPU type, so that an update inside the app stays small: the app knows its own phone
 * and fetches only the code it can run. Next to those, one APK that holds both, made by a second
 * run of the same build with -PhomestyAllPhones: a browser cannot tell which kind of phone it is
 * on (Chrome on Android does not say), and the 32-bit file does not install on phones that are
 * 64-bit only. The first download is therefore the file that installs everywhere. It must stay
 * under 30 MB like the others.
 */
module.exports = function withAbiSplits(config, { abis = ['arm64-v8a', 'armeabi-v7a'] } = {}) {
  // Build the code for these CPU types only. Without this the file for all phones also carries
  // the code for PC processors (x86), which no phone needs and which pushes it over the size limit.
  config = withGradleProperties(config, (cfg) => {
    const value = abis.join(',');
    const existing = cfg.modResults.find((p) => p.type === 'property' && p.key === 'reactNativeArchitectures');
    if (existing) existing.value = value;
    else cfg.modResults.push({ type: 'property', key: 'reactNativeArchitectures', value });
    return cfg;
  });
  return withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== 'groovy') throw new Error('withAbiSplits expects a Groovy app/build.gradle');
    if (!cfg.modResults.contents.includes('// @homey abi-splits')) {
      const block = [
        '    // @homey abi-splits',
        '    // Normal build: one APK per phone processor type. With -PhomestyAllPhones the same project',
        '    // gives one APK that holds both, and nothing for PC processors (x86): that is the only',
        '    // filter that also drops the x86 code of the ready-made React Native libraries.',
        "    def homestyAllPhones = project.hasProperty('homestyAllPhones')",
        '    splits {',
        '        abi {',
        '            enable !homestyAllPhones',
        '            reset()',
        `            include ${abis.map((a) => `"${a}"`).join(', ')}`,
        '            universalApk false',
        '        }',
        '    }',
        '    if (homestyAllPhones) {',
        '        defaultConfig {',
        '            ndk {',
        `                abiFilters ${abis.map((a) => `"${a}"`).join(', ')}`,
        '            }',
        '        }',
        '    }',
      ].join('\n');
      cfg.modResults.contents = cfg.modResults.contents.replace(/^android\s*\{/m, (m) => `${m}\n${block}`);
    }
    return cfg;
  });
};
