// app.json is the config; this only adds Firebase (push notifications) when google-services.json is present, so a build without it
// still works (local reminders only).
const fs = require("fs");
const path = require("path");

module.exports = ({ config }) => {
  const firebase = path.join(__dirname, "google-services.json");
  return fs.existsSync(firebase) ? { ...config, android: { ...config.android, googleServicesFile: "./google-services.json" } } : config;
};
