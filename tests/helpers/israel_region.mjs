/* The app picks its first units from the computer's time zone (js/unit_settings.js). Tests written in
   centimetres state their region here, so they pass on a computer set to any country. */
process.env.TZ = "Asia/Jerusalem";
