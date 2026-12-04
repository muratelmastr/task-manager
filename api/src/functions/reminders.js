'use strict';

const { app } = require('@azure/functions');
const { fromEnv } = require('../lib/context');
const { mailSettings } = require('../lib/mail');
const { runDueReminders } = require('../lib/reminders');

// Every minute: mails the task reminders whose time has come (reads only reminders.json when none is due).
app.timer('taskReminders', {
  schedule: '0 * * * * *',
  handler: async (timer, context) => {
    const log = { warn: (...a) => context.warn(...a), error: (...a) => context.error(...a) };
    const api = fromEnv(process.env, log);
    const report = await runDueReminders({
      doc: api.doc,
      remindersDoc: api.remindersDoc,
      mail: mailSettings(process.env),
      appUrl: process.env.APP_URL || '',
      log,
    });
    if (report.sent.length || report.failed.length || report.dropped.length) context.log('reminders', JSON.stringify(report));
  },
});
