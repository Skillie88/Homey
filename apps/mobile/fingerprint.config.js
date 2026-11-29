/**
 * What the runtime version (the fingerprint of the native code, see app.config.ts) is made of.
 * The default ("balanced") already leaves out the app version and versionCode. `extra` goes too:
 * only JavaScript reads it, and it holds the versionCode, so without this every release would get
 * a new runtime version and no phone would ever receive an update over the air.
 * A JavaScript-only release keeps the runtime version; CI checks that the APK carries the same one.
 * @type {import('expo/fingerprint').Config}
 */
const { SourceSkips } = require('expo/fingerprint');

module.exports = {
  sourceSkips:
    SourceSkips.PackageJsonAndroidAndIosScriptsIfNotContainRun |
    SourceSkips.ExpoConfigVersions |
    SourceSkips.ExpoConfigRuntimeVersionIfString |
    SourceSkips.EasJson |
    SourceSkips.Easignore |
    SourceSkips.AutolinkingConfigPaths |
    SourceSkips.ExpoConfigExtraSection,
};
