import { settings, reportSettings } from "../src/server/config.js";
const config = settings(process.env);
reportSettings(config);
if (config.errors.length || config.mailErrors.length) process.exitCode = 1;
else
  console.log(
    "All production settings are present and passed local format checks. Provider authentication still needs verification.",
  );
