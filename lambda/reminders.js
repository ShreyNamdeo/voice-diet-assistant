/*
 * Nightly diet plan and prep reminder.
 *
 * 1. Once, you say "Alexa, ask my AI to set up my diet reminder". The
 *    skill asks for permission and creates a daily Alexa reminder at
 *    REMINDER_TIME (default 22:00). Alexa only lets a skill create reminders
 *    while you are talking to it, so this step can't be automatic.
 * 2. Every night a schedule (EventBridge Scheduler) runs this Lambda with
 *    {"source": "voice-diet.nightly"} a little before REMINDER_TIME. It writes
 *    tomorrow's plan, then sends a skill message to update tonight's reminder
 *    text with what to soak or prepare.
 *
 * Lambda environment variables:
 *   SKILL_CLIENT_ID, SKILL_CLIENT_SECRET  Alexa Skill Messaging credentials, from the
 *                                         Alexa developer console, Permissions page
 *   REMINDER_TIME                         optional, see config.js
 */
const Alexa = require('ask-sdk-core');
const { services } = require('ask-sdk-model');
const diet = require('./dietPlan');
const config = require('./config');

const REMINDER_SCOPE = 'alexa::alerts:reminders:skill:readwrite';
const REMINDER_TIME = config.REMINDER_TIME;
const NIGHTLY_SOURCE = config.NIGHTLY_SOURCE;
const DEFAULT_TEXT = `Time to get tomorrow's meals ready. Ask ${config.INVOCATION_SPOKEN} what to soak tonight.`;

function reminderHourMinute() {
  const [h, m] = REMINDER_TIME.split(':').map(Number);
  return { h, m };
}

/** The daily recurring trigger, starting at the next REMINDER_TIME. */
function nightlyTrigger(now = new Date()) {
  const { h, m } = reminderHourMinute();
  const startDate = diet.localHour(now) < h + m / 60 ? diet.localDate(0, now) : diet.localDate(1, now);
  const hh = String(h).padStart(2, '0');
  const mm = String(m).padStart(2, '0');
  return {
    type: 'SCHEDULED_ABSOLUTE',
    timeZoneId: diet.TIMEZONE,
    recurrence: {
      startDateTime: `${startDate}T${hh}:${mm}:00.000`,
      recurrenceRules: [`FREQ=DAILY;BYHOUR=${h};BYMINUTE=${m};BYSECOND=0;INTERVAL=1;`],
    },
  };
}

function reminderRequest(text, locale) {
  return {
    requestTime: new Date().toISOString().replace('Z', ''),
    trigger: nightlyTrigger(),
    alertInfo: { spokenInfo: { content: [{ locale: locale || config.DEFAULT_LOCALE, text: text.slice(0, 250) }] } },
    pushNotification: { status: 'ENABLED' },
  };
}

function hasReminderPermission(handlerInput) {
  const perms = handlerInput.requestEnvelope.context.System.user.permissions;
  const scope = perms && perms.scopes && perms.scopes[REMINDER_SCOPE];
  return Boolean(scope && scope.status === 'GRANTED');
}

/** Voice permission prompt (Alexa asks "Do you want to allow <skill name> to set reminders?"). */
function askForPermission(handlerInput) {
  return handlerInput.responseBuilder
    .addDirective({
      type: 'Connections.SendRequest',
      name: 'AskFor',
      payload: {
        '@type': 'AskForPermissionsConsentRequest',
        '@version': '2',
        permissionScopes: [{ permissionScope: REMINDER_SCOPE, consentLevel: 'ACCOUNT' }],
      },
      token: 'diet-reminder',
    })
    .getResponse();
}

/** Create (or replace) the daily reminder while the person is talking to the skill. */
async function createNightlyReminder(handlerInput) {
  const env = handlerInput.requestEnvelope;
  const locale = env.request.locale || config.DEFAULT_LOCALE;
  const rc = handlerInput.serviceClientFactory.getReminderManagementServiceClient();
  const old = await diet.getReminderSettings();
  if (old && old.alertToken) {
    await rc.deleteReminder(old.alertToken).catch(() => {}); // it may already be gone
  }
  const created = await rc.createReminder(reminderRequest(DEFAULT_TEXT, locale));
  await diet.saveReminderSettings({
    userId: env.context.System.user.userId,
    apiEndpoint: env.context.System.apiEndpoint,
    alertToken: created.alertToken,
    locale,
  });
  const { h, m } = reminderHourMinute();
  const spokenTime = `${h > 12 ? h - 12 : h}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h >= 12 ? 'PM' : 'AM'}`;
  return `Done. Every night at ${spokenTime} I'll remind you what to soak or prepare for the next day's meals.`;
}

/** Runs from the nightly schedule: make tomorrow's plan, then update tonight's reminder. */
async function runNightly(client) {
  const { date, plan } = await diet.getPlan(client, { dayOffset: 1, nightly: true });
  const text = diet.prepSpeech(plan);
  console.log(`Nightly plan ready for ${date}. Prep: ${plan.prepTonight || 'none'}`);

  const settings = await diet.getReminderSettings();
  if (!settings || !settings.alertToken) {
    console.log(`No reminder set up yet. Say "ask ${config.INVOCATION_SPOKEN} to set up my diet reminder" once.`);
    return { date, reminder: 'not set up' };
  }
  if (!process.env.SKILL_CLIENT_ID || !process.env.SKILL_CLIENT_SECRET) {
    console.warn('SKILL_CLIENT_ID and SKILL_CLIENT_SECRET are not set, so the reminder text was not updated.');
    return { date, reminder: 'no messaging credentials' };
  }
  const messaging = new services.skillMessaging.SkillMessagingServiceClient(
    { apiClient: new Alexa.DefaultApiClient(), apiEndpoint: settings.apiEndpoint, authorizationValue: '' },
    { clientId: process.env.SKILL_CLIENT_ID, clientSecret: process.env.SKILL_CLIENT_SECRET },
  );
  // Alexa answers by sending this Lambda a Messaging.MessageReceived request, handled below.
  await messaging.sendSkillMessage(settings.userId, {
    data: { type: 'dietPrepReminder', text, date },
    expiresAfterSeconds: 3600,
  });
  return { date, reminder: 'update sent' };
}

/** Alexa delivers the nightly skill message here; update the reminder text. */
const MessageReceivedHandler = {
  canHandle(handlerInput) {
    return Alexa.getRequestType(handlerInput.requestEnvelope) === 'Messaging.MessageReceived';
  },
  async handle(handlerInput) {
    const message = handlerInput.requestEnvelope.request.message || {};
    if (message.type !== 'dietPrepReminder') return handlerInput.responseBuilder.getResponse();
    const settings = await diet.getReminderSettings();
    if (!settings || !settings.alertToken) return handlerInput.responseBuilder.getResponse();
    const rc = handlerInput.serviceClientFactory.getReminderManagementServiceClient();
    try {
      await rc.updateReminder(settings.alertToken, reminderRequest(message.text, settings.locale));
      console.log('Reminder updated for', message.date);
    } catch (err) {
      console.error('Reminder update failed:', err && err.statusCode, err && err.message,
        `If you deleted the reminder in the Alexa app, say "ask ${config.INVOCATION_SPOKEN} to set up my diet reminder" again.`);
    }
    return handlerInput.responseBuilder.getResponse();
  },
};

/** "Set up my diet reminder": ask for permission if needed, then create the reminder. */
const SetupReminderHandler = {
  canHandle(handlerInput) {
    return Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
      && Alexa.getIntentName(handlerInput.requestEnvelope) === 'SetupReminderIntent';
  },
  async handle(handlerInput) {
    if (!hasReminderPermission(handlerInput)) return askForPermission(handlerInput);
    return speakReminderResult(handlerInput);
  },
};

/** The answer to the voice permission prompt. */
const PermissionResponseHandler = {
  canHandle(handlerInput) {
    const req = handlerInput.requestEnvelope.request;
    return req.type === 'Connections.Response' && req.name === 'AskFor';
  },
  async handle(handlerInput) {
    const status = handlerInput.requestEnvelope.request.payload
      && handlerInput.requestEnvelope.request.payload.status;
    if (status !== 'ACCEPTED') {
      return handlerInput.responseBuilder
        .speak(`Okay, no reminder. You can turn it on later in the Alexa app under ${config.SKILL_NAME} skill permissions, then ask me again.`)
        .getResponse();
    }
    return speakReminderResult(handlerInput);
  },
};

async function speakReminderResult(handlerInput) {
  let speech;
  try {
    speech = await createNightlyReminder(handlerInput);
  } catch (err) {
    console.error('Reminder setup failed:', err && err.statusCode, err && err.message);
    speech = err && err.statusCode === 401
      ? `I need permission to set reminders. Please allow it for ${config.SKILL_NAME} in the Alexa app, then ask me again.`
      : "Sorry, I couldn't set the reminder. Please try again.";
  }
  return handlerInput.responseBuilder
    .speak(`${speech} <break time="400ms"/> Anything else you want to ask?`)
    .reprompt('Anything else you want to ask?')
    .getResponse();
}

module.exports = {
  NIGHTLY_SOURCE, runNightly, MessageReceivedHandler, SetupReminderHandler, PermissionResponseHandler,
  _internals: { nightlyTrigger, reminderRequest },
};
