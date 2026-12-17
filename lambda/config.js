/*
 * ============================================================================
 *  YOUR PERSONAL SETTINGS
 * ============================================================================
 * Everything that makes this skill "yours" is in this one file: your diet,
 * your time zone, your meal times and your reminder time.
 *
 * You can change the values here and rebuild the zip, OR leave this file
 * alone and set the matching Lambda environment variable instead (the
 * environment variable always wins). See .env.example for the full list.
 */
const env = process.env;

// ---------------------------------------------------------------------------
// 1. YOUR DIET PROFILE  (env: DIET_PROFILE)
// ---------------------------------------------------------------------------
// The nutrition coach plans every day from this text. Write it in plain words.
// Include: age, sex, weight and goal, activity, calorie and protein targets,
// diet type (vegetarian, vegan, eggs, meat), cuisine, allergies, foods you
// dislike, and any supplements or shakes it should count.
//
// THE TEXT BELOW IS ONLY AN EXAMPLE. Replace it with your own.
const EXAMPLE_DIET_PROFILE = `Woman, 30 years old, weighs 68 kg, wants to reach 62 kg, so the goal is steady fat loss while keeping muscle.
Works out in the morning, has a protein shake after the workout, then breakfast.
Target about 1700 calories and 100 grams of protein a day.
Protein powder gives 50 grams of protein a day in two shakes: one scoop (about 25 grams) right after the morning workout, and one scoop in the evening. Count these in the day's totals, and plan the morningSnack as the post-workout shake and the eveningSnack around the evening shake.
The remaining protein must come from breakfast, lunch and dinner.
Vegetarian, but eats eggs. No meat or fish.
Simple home-style cooking. High-protein vegetarian staples are welcome: lentils, beans, chickpeas, tofu, paneer, cottage cheese, Greek yoghurt.
No known allergies.`;

// ---------------------------------------------------------------------------
// 2. WHERE AND WHEN YOU LIVE
// ---------------------------------------------------------------------------
// Your IANA time zone, for example America/New_York, Europe/London,
// Asia/Kolkata or Australia/Sydney. Used for "today", meal times and the
// reminder.  (env: TIMEZONE)
const TIMEZONE = env.TIMEZONE || env.DIET_TIMEZONE || 'America/New_York';

// Two-letter country code, so news and web search answers lean local.  (env: SEARCH_COUNTRY)
const SEARCH_COUNTRY = env.SEARCH_COUNTRY || 'US';

// Language of the reminder text, if Alexa doesn't send one. Match your Echo's
// language, for example en-US, en-GB, en-IN or en-AU.  (env: DEFAULT_LOCALE)
const DEFAULT_LOCALE = env.DEFAULT_LOCALE || 'en-US';

// ---------------------------------------------------------------------------
// 3. NIGHTLY PREP REMINDER
// ---------------------------------------------------------------------------
// When your Echo reminds you what to soak or prepare for tomorrow, as HH:MM
// (24-hour) in TIMEZONE. The EventBridge schedule that writes tomorrow's plan
// should run about 15 minutes before this.  (env: REMINDER_TIME)
const REMINDER_TIME = /^\d{1,2}:\d{2}$/.test(env.REMINDER_TIME || '') ? env.REMINDER_TIME : '22:00';

// ---------------------------------------------------------------------------
// 4. YOUR MEALS
// ---------------------------------------------------------------------------
// How each of the five daily meals is spoken. Rename them to suit your day,
// for example morningSnack: 'mid-morning snack' if you don't go to the gym.
const MEAL_NAMES = {
  morningSnack: 'post-workout snack',
  breakfast: 'breakfast',
  lunch: 'lunch',
  eveningSnack: 'evening snack',
  dinner: 'dinner',
};

// Which meal "what should I eat now" means. Each meal lasts until the hour
// given (24-hour clock, in TIMEZONE; 15.5 means 3:30 PM). Dinner covers the rest.
const MEAL_UNTIL_HOUR = {
  morningSnack: 8,
  breakfast: 11,
  lunch: 15.5,
  eveningSnack: 19,
};

// ---------------------------------------------------------------------------
// 5. NAMES THE SKILL SAYS OUT LOUD
// ---------------------------------------------------------------------------
// The skill's display name, as you typed it in the Alexa developer console.
// Alexa uses it in the reminder permission messages.  (env: SKILL_NAME)
const SKILL_NAME = env.SKILL_NAME || 'Voice Diet Assistant';

// The invocation name, spelled for the interaction model. Acronyms need a
// period and a space after each letter ("my a. i."). It must be at least two
// words and can't contain "Alexa", "Echo", "Amazon", "skill" or "app".
// After changing it, run: node tools/gen-model.js (see the README).
const INVOCATION_NAME = 'my a. i.';

// The same invocation name the way the skill says it in hints, such as
// "Ask my AI what to soak tonight".  (env: INVOCATION_SPOKEN)
const INVOCATION_SPOKEN = env.INVOCATION_SPOKEN || 'my AI';

module.exports = {
  DIET_PROFILE: (env.DIET_PROFILE || EXAMPLE_DIET_PROFILE).trim(),
  TIMEZONE,
  SEARCH_COUNTRY,
  SEARCH_TIMEZONE: env.SEARCH_TIMEZONE || TIMEZONE,
  DEFAULT_LOCALE,
  REMINDER_TIME,
  MEAL_NAMES,
  MEAL_UNTIL_HOUR,
  SKILL_NAME,
  INVOCATION_NAME,
  INVOCATION_SPOKEN,
  // Internal names you only need to change if you rename them in AWS.
  DIET_TABLE: env.DIET_TABLE || 'VoiceDietPlans',
  NIGHTLY_SOURCE: 'voice-diet.nightly',
};
