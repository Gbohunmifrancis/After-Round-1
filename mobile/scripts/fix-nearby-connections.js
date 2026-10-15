// expo-nearby-connections 1.1.1 is published without android/fix-prefab.gradle, which its build.gradle applies, so the Android
// build fails ("Could not read script .../fix-prefab.gradle"). The file is Nitro's standard one (react-native-nitro-modules ships
// it): copy it in after install. Does nothing once the library includes it again.
const fs = require("fs");
const path = require("path");

const target = path.join(__dirname, "..", "node_modules", "expo-nearby-connections", "android", "fix-prefab.gradle");
const source = path.join(__dirname, "..", "node_modules", "react-native-nitro-modules", "android", "fix-prefab.gradle");

if (fs.existsSync(path.dirname(target)) && !fs.existsSync(target) && fs.existsSync(source)) {
  fs.copyFileSync(source, target);
  console.log("fix-nearby-connections: added android/fix-prefab.gradle");
}
