/*
 * Daily diet plan.
 *
 * Claude writes one plan per calendar day (in your time zone) from your diet
 * profile. Normally a nightly schedule writes tomorrow's plan at about 9:45 PM;
 * if it hasn't run, the plan is written the first time you ask. The plan is
 * saved in a DynamoDB table, so every question that day gets the same plan.
 *
 * Your diet profile, time zone and meal names are in config.js.
 * The DynamoDB table name defaults to VoiceDietPlans (partition key: planDate, String).
 *
 * If the table is missing or Lambda has no permission for it, the skill still
 * works, but a plan is only remembered while the same Lambda instance stays warm.
 */
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, GetCommand, PutCommand, BatchGetCommand } = require('@aws-sdk/lib-dynamodb');
const config = require('./config');

const TABLE = config.DIET_TABLE;
const TIMEZONE = config.TIMEZONE;
const PLAN_MODEL = process.env.DIET_MODEL || process.env.CLAUDE_MODEL || 'claude-haiku-5-5';
const SETTINGS_KEY = 'settings#reminder';

const MEALS = ['morningSnack', 'breakfast', 'lunch', 'eveningSnack', 'dinner'];
const MEAL_NAMES = config.MEAL_NAMES;

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});
const memoryCache = new Map(); // planDate -> plan, survives while the Lambda instance is warm

function profile() {
  return config.DIET_PROFILE;
}

/** YYYY-MM-DD for "now + offsetDays" in the configured time zone. */
function localDate(offsetDays = 0, now = new Date()) {
  const shifted = new Date(now.getTime() + offsetDays * 86400000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(shifted);
}

function localHour(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIMEZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const h = Number(parts.find((p) => p.type === 'hour').value);
  const m = Number(parts.find((p) => p.type === 'minute').value);
  return h + m / 60;
}

function weekday(date) {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
}

/** Which meal "now" means, for questions like "what should I eat now". */
function mealForNow(now = new Date()) {
  const h = localHour(now);
  for (const meal of ['morningSnack', 'breakfast', 'lunch', 'eveningSnack']) {
    if (h < config.MEAL_UNTIL_HOUR[meal]) return meal;
  }
  return 'dinner';
}

/** Map what the person said ("snacks", "supper", "nashta") to a plan key, or null.
 *  To add words in your own language, add them here and in interaction-model/diet-intents.json (MEAL_TYPE). */
function mealFromWords(words) {
  const w = String(words || '').toLowerCase();
  if (/morning snack|post ?-?gym|after (the )?gym|after workout|post ?-?workout|mid ?-?morning/.test(w)) return 'morningSnack';
  if (/evening snack|evening|tea ?time|after ?noon snack|snack/.test(w)) return 'eveningSnack';
  if (/breakfast|nashta|nasta|morning/.test(w)) return 'breakfast';
  if (/lunch/.test(w)) return 'lunch';
  if (/dinner|supper|night/.test(w)) return 'dinner';
  return null;
}

const mealSchema = {
  type: 'object',
  properties: {
    dish: { type: 'string', description: 'What to eat, with rough portions, as one short spoken sentence.' },
    why: { type: 'string', description: 'One short spoken sentence on why it fits the goal, or a prep tip.' },
    proteinGrams: { type: 'integer', description: 'Rough protein in this meal, in grams.' },
  },
  required: ['dish', 'why', 'proteinGrams'],
  additionalProperties: false,
};

const PLAN_FORMAT = {
  type: 'json_schema',
  schema: {
    type: 'object',
    properties: {
      morningSnack: mealSchema,
      breakfast: mealSchema,
      lunch: mealSchema,
      eveningSnack: mealSchema,
      dinner: mealSchema,
      prepTonight: {
        type: 'string',
        description: 'Spoken reminder of what to do the night before this day, such as soaking beans, chickpeas or lentils, setting yoghurt, or thawing something, with amounts. Empty string if nothing is needed.',
      },
      dailyTip: { type: 'string', description: 'One short spoken tip for the day, such as water or a walk.' },
      approxCalories: { type: 'integer', description: 'Rough total calories for the day, shakes included.' },
      approxProteinGrams: { type: 'integer', description: 'Rough total protein in grams, shakes included.' },
    },
    required: ['morningSnack', 'breakfast', 'lunch', 'eveningSnack', 'dinner', 'prepTonight', 'dailyTip', 'approxCalories', 'approxProteinGrams'],
    additionalProperties: false,
  },
};

function planSummaryLine(date, plan) {
  return `${date}: breakfast ${plan.breakfast.dish}; lunch ${plan.lunch.dish}; dinner ${plan.dinner.dish}`;
}

/**
 * Ask Claude for one day's plan. Inside an Alexa request it must be quick;
 * the nightly job passes { nightly: true } to give it more room.
 */
async function generatePlan(client, date, recentPlans, { nightly = false } = {}) {
  const recent = recentPlans.length
    ? `Recent days, so avoid repeating these main dishes:\n${recentPlans.map((p) => planSummaryLine(p.planDate, p.plan)).join('\n')}`
    : 'No earlier plans yet.';

  const response = await client.messages.create({
    model: PLAN_MODEL,
    max_tokens: nightly ? 4000 : 1500,
    ...(nightly ? {} : { thinking: { type: 'disabled' } }),
    output_config: { effort: nightly ? 'medium' : 'low', format: PLAN_FORMAT },
    system: `You are a practical nutrition coach planning one day of meals for one person.
Follow their profile exactly, especially diet type, protein and calorie targets, and foods to avoid. Check that the meals add up to the targets.
Use simple, real dishes they can cook at home or easily buy, in the cuisine their profile asks for, with rough portions in everyday units like cup, bowl, slice, piece, scoop or grams.
If a dish needs soaking, sprouting, setting yoghurt or other prep the night before, put it in prepTonight with amounts.
Every text field is read aloud by a smart speaker: plain sentences only, no lists, symbols, abbreviations or emojis, and keep each one short.
You are not a doctor; keep advice general and safe.`,
    messages: [{
      role: 'user',
      content: `Diet profile:\n${profile()}\n\nPlan for ${weekday(date)}, ${date}.\n${recent}`,
    }],
  });

  if (response.stop_reason !== 'end_turn') {
    throw new Error(`Plan generation stopped early: ${response.stop_reason}`);
  }
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const plan = JSON.parse(text);
  for (const meal of MEALS) {
    if (!plan[meal] || !plan[meal].dish) throw new Error(`Plan is missing ${meal}`);
  }
  return plan;
}

async function readPlans(dates) {
  const out = [];
  try {
    const res = await db.send(new BatchGetCommand({
      RequestItems: { [TABLE]: { Keys: dates.map((d) => ({ planDate: d })) } },
    }));
    out.push(...((res.Responses && res.Responses[TABLE]) || []));
  } catch (err) {
    console.warn('DynamoDB read failed, using memory only:', err && err.name, err && err.message);
    for (const d of dates) if (memoryCache.has(d)) out.push({ planDate: d, plan: memoryCache.get(d) });
  }
  return out.sort((a, b) => a.planDate.localeCompare(b.planDate));
}

async function savePlan(date, plan, { overwrite = false } = {}) {
  memoryCache.set(date, plan);
  try {
    await db.send(new PutCommand({
      TableName: TABLE,
      Item: { planDate: date, plan, createdAt: new Date().toISOString(),
        // Old plans delete themselves after 30 days if TTL is turned on for "expiresAt".
        expiresAt: Math.floor(Date.now() / 1000) + 30 * 86400 },
      ...(overwrite ? {} : { ConditionExpression: 'attribute_not_exists(planDate)' }),
    }));
    return plan;
  } catch (err) {
    if (err && err.name === 'ConditionalCheckFailedException') {
      // Another request saved a plan for this day a moment ago. Use that one so the day stays consistent.
      const res = await db.send(new GetCommand({ TableName: TABLE, Key: { planDate: date } }));
      if (res.Item) {
        memoryCache.set(date, res.Item.plan);
        return res.Item.plan;
      }
    } else {
      console.warn('DynamoDB write failed, plan kept in memory only:', err && err.name, err && err.message);
    }
    return plan;
  }
}

/**
 * The plan for today (dayOffset 0) or tomorrow (dayOffset 1): from memory, then
 * DynamoDB, else a new one from Claude. fresh replaces it with a new plan.
 * With generate false, returns null instead of making one.
 */
async function getPlan(client, { dayOffset = 0, fresh = false, generate = true, nightly = false, now = new Date() } = {}) {
  const date = localDate(dayOffset, now);
  if (!fresh && memoryCache.has(date)) return { date, plan: memoryCache.get(date) };

  const earlier = [1, 2, 3].map((n) => localDate(dayOffset - n, now));
  const found = await readPlans(fresh ? earlier : [date, ...earlier]);
  const existing = found.find((p) => p.planDate === date);
  if (existing && !fresh) {
    memoryCache.set(date, existing.plan);
    return { date, plan: existing.plan };
  }

  if (!generate) return null;
  const recent = found.filter((p) => p.planDate !== date);
  if (fresh && memoryCache.has(date)) recent.push({ planDate: date, plan: memoryCache.get(date) });
  const plan = await generatePlan(client, date, recent, { nightly });
  return { date, plan: await savePlan(date, plan, { overwrite: fresh }) };
}

const getTodaysPlan = (client, opts = {}) => getPlan(client, { ...opts, dayOffset: 0 });

/* ---------- Reminder settings (who to remind, and which Alexa reminder to update) ---------- */

async function getReminderSettings() {
  try {
    const res = await db.send(new GetCommand({ TableName: TABLE, Key: { planDate: SETTINGS_KEY } }));
    return res.Item || null;
  } catch (err) {
    console.warn('Could not read reminder settings:', err && err.name, err && err.message);
    return null;
  }
}

async function saveReminderSettings(settings) {
  await db.send(new PutCommand({
    TableName: TABLE,
    Item: { ...settings, planDate: SETTINGS_KEY, updatedAt: new Date().toISOString() },
  }));
}

/* ---------- Speech ---------- */

function mealSpeech(plan, meal, { withWhy = true, when = 'today' } = {}) {
  const m = plan[meal];
  const lead = when === 'tomorrow' ? `Tomorrow for ${MEAL_NAMES[meal]}` : `For ${MEAL_NAMES[meal]}`;
  return withWhy ? `${lead}, ${m.dish} ${m.why}` : `${lead}, ${m.dish}`;
}

function daySpeech(plan, { when = 'today' } = {}) {
  const meals = MEALS.map((meal) => mealSpeech(plan, meal, { withWhy: false })).join(' ');
  return `Here's ${when === 'tomorrow' ? "tomorrow's" : "today's"} plan. ${meals} That's about ${plan.approxCalories} calories and ${plan.approxProteinGrams} grams of protein. ${plan.dailyTip}`;
}

function prepSpeech(plan) {
  const prep = (plan.prepTonight || '').trim();
  return prep
    ? `For tomorrow's meals, tonight: ${prep}`
    : "Nothing to soak or prepare tonight for tomorrow's meals.";
}

/** Plain-text plan for Claude's system prompt, so follow-up chat questions stay consistent with it. */
function planForPrompt(date, plan) {
  const lines = MEALS.map((meal) => `${MEAL_NAMES[meal]}: ${plan[meal].dish} (about ${plan[meal].proteinGrams} grams protein)`);
  return `Today is ${weekday(localDate(0))}, ${localDate(0)}. The person's diet profile:\n${profile()}\n\nTheir diet plan for ${weekday(date)}, ${date}, which you made earlier:\n${lines.join('\n')}\nRoughly ${plan.approxCalories} calories and ${plan.approxProteinGrams} grams of protein.\nIf they ask about food or meals, answer from this plan. If they want to swap a meal, suggest a swap that fits the profile and keeps the protein up.`;
}

module.exports = {
  getPlan, getTodaysPlan, getReminderSettings, saveReminderSettings,
  mealForNow, mealFromWords, mealSpeech, daySpeech, prepSpeech, planForPrompt,
  localDate, localHour, TIMEZONE,
  _internals: { weekday, MEALS, PLAN_FORMAT },
};
