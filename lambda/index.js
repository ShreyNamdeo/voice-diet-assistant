/*
 * Voice Diet Assistant: an Alexa custom skill that forwards what you say to
 * Claude (Anthropic Messages API) and speaks the answer back, and plans your
 * meals every day.
 *
 * Runs on AWS Lambda (Node.js 22.x). Settings come from Lambda environment
 * variables, so you never need to edit this file:
 *   ANTHROPIC_API_KEY  (required) your key from console.anthropic.com
 *   CLAUDE_MODEL       (optional) defaults to claude-haiku-5-5, the fastest and cheapest
 *   MAX_TOKENS         (optional) longest answer in tokens, default 300 (about 30 seconds of speech)
 *   HISTORY_TURNS      (optional) how many earlier question/answer pairs to remember, default 6
 *   WEB_SEARCH         (optional) set to "off" to stop news and current-events questions from searching the web
 *   SKILL_CLIENT_ID, SKILL_CLIENT_SECRET  nightly prep reminder, see reminders.js
 * Your personal settings (diet, time zone, country, reminder time) are in config.js.
 */
const Alexa = require('ask-sdk-core');
const Anthropic = require('@anthropic-ai/sdk');
const LEAD_WORDS = require('./leadWords');
const diet = require('./dietPlan');
const reminders = require('./reminders');
const config = require('./config');

const MODEL = process.env.CLAUDE_MODEL || 'claude-haiku-5-5';
const MAX_TOKENS = parseInt(process.env.MAX_TOKENS || '300', 10);
const HISTORY_TURNS = parseInt(process.env.HISTORY_TURNS || '6', 10);
const WEB_SEARCH_ON = (process.env.WEB_SEARCH || 'on').toLowerCase() !== 'off';
const SEARCH_COUNTRY = config.SEARCH_COUNTRY;
const SEARCH_TIMEZONE = config.SEARCH_TIMEZONE;
// How long a web search may run before we answer without it. Alexa allows 8 seconds in all.
const SEARCH_WAIT_MS = parseInt(process.env.SEARCH_WAIT_MS || '6000', 10);

// Alexa gives a skill 8 seconds to answer. Leave room for Lambda start-up and
// the trip back to Alexa, and don't retry: a retry could never finish in time.
const client = new Anthropic({ timeout: 6500, maxRetries: 0 });
// The nightly job has no Alexa time limit, so it can wait longer and retry.
const nightlyClient = new Anthropic({ timeout: 60000, maxRetries: 2 });

const SYSTEM_PROMPT = `You are Claude, talking to someone through an Amazon Alexa smart speaker.
Everything you write is read aloud by a text-to-speech voice, so:
- Answer in one to three short, natural spoken sentences unless the person asks for more detail.
- Use plain sentences only. No markdown, bullet points, numbered lists, headings, emojis, tables, URLs or code.
- Write numbers, symbols and abbreviations the way a person would say them.
- If a full answer would be long, give the key point and offer to go deeper.
- The words you receive come from speech recognition and may contain mistakes. Guess the most likely meaning; ask a short clarifying question only if you truly cannot.
- You cannot see a screen, set timers, play music or control devices. If asked, say that plain Alexa can do it after this chat ends.`;

const REPROMPT = 'Anything else you want to ask?';

// Questions that need fresh facts from the web rather than Claude's training.
const FRESH_QUESTION = /\b(latest|news|headlines?|recent(ly)?|currently|nowadays|right now|today'?s?|tonight|yesterday|this (week|month|year|morning|evening)|last (week|night|month)|so far|happening|going on|trending|new release|just (launched|announced|released)|announce[ds]?|launch(ed|es)?|score|won|wins|winner|election|weather|forecast|temperature|stock|share price|price of|prices?|exchange rate|sensex|nifty|bitcoin|crypto|who is the (current )?(ceo|president|prime minister|pm|chief minister|captain))\b|\b20(2[5-9]|3\d)\b/i;

// The basic web search tool is the faster version (no code step to filter results), which suits Alexa's time limit.
const WEB_SEARCH_TOOL = {
  type: 'web_search_20250305',
  name: 'web_search',
  max_uses: 1,
  user_location: { type: 'approximate', country: SEARCH_COUNTRY, timezone: SEARCH_TIMEZONE },
};

function searchSystemNote() {
  const today = new Date().toLocaleDateString('en-GB', {
    timeZone: SEARCH_TIMEZONE, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  });
  return `Today is ${today}. You have a web search tool. For news, recent events, prices, scores, weather or anything that may have changed since your training, search once, then answer from the results.
Speak the answer: give the two or three most important points in plain sentences, mention when things happened if it helps, and never read out URLs, website names in brackets, source lists or citation markers. Do not say that you searched. Start the answer straight away with no preamble.`;
}

/** Make Claude's text safe and pleasant for Alexa's speech engine. */
function toSpeech(text) {
  return text
    .replace(/```[\s\S]*?```/g, ' ')        // drop code blocks
    .replace(/[*_#`>~|]/g, '')             // drop markdown symbols
    .replace(/^\s*[-•]\s+/gm, '')          // drop bullet markers
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') // keep link text, drop URL
    .replace(/&/g, ' and ')                // SSML-reserved characters
    .replace(/</g, ' less than ')
    .replace(/>/g, ' greater than ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Rebuild the spoken question from the intent name and the captured words. */
function questionFrom(handlerInput) {
  const intent = handlerInput.requestEnvelope.request.intent;
  const words = Alexa.getSlotValue(handlerInput.requestEnvelope, 'query') || '';
  const lead = LEAD_WORDS[intent.name];
  return [lead, words].filter(Boolean).join(' ').trim();
}

async function askClaude(history, question, extraSystem, { search = false, signal } = {}) {
  const messages = [...history, { role: 'user', content: question }];
  const system = [SYSTEM_PROMPT, search ? searchSystemNote() : null, extraSystem].filter(Boolean).join('\n\n');
  const response = await client.messages.create({
    model: MODEL,
    // Search answers carry a little more detail, so give them some extra room.
    max_tokens: search ? Math.max(MAX_TOKENS, 400) : MAX_TOKENS,
    system,
    // Voice answers need speed more than deep reasoning.
    thinking: { type: 'disabled' },
    output_config: { effort: 'low' },
    ...(search ? { tools: [WEB_SEARCH_TOOL] } : {}),
    messages,
  }, signal ? { signal } : undefined);

  if (response.stop_reason === 'refusal') {
    return { text: "Sorry, I can't help with that one.", ok: false };
  }
  // With web search, Claude may say something before searching ("Let me look that up").
  // Only the words after the last search result are the answer.
  let blocks = response.content;
  const lastResult = blocks.map((b) => b.type).lastIndexOf('web_search_tool_result');
  if (lastResult >= 0) {
    const result = blocks[lastResult];
    if (!Array.isArray(result.content)) {
      // e.g. web search is switched off for the Anthropic organization, or too many requests
      console.error('Web search error:', result.content && result.content.error_code);
      return { text: '', ok: false };
    }
    blocks = blocks.slice(lastResult + 1);
  }
  const text = blocks
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('') // cited answers come split into several text blocks that already carry their own spaces
    .trim();
  if (!text) return { text: "Sorry, I didn't get an answer for that. Try asking another way.", ok: false };
  // A search that failed or got paused is reported as content, not an error: fall back to the plain answer.
  if (search && response.stop_reason === 'pause_turn') return { text, ok: false };
  return { text, ok: true, searched: lastResult >= 0 };
}

/**
 * For questions about news and current events: search the web, but never miss Alexa's deadline.
 * A plain answer runs at the same time, and is used if the search is slow or fails.
 */
async function askWithSearch(history, question, extraSystem) {
  const controller = new AbortController();
  const searched = askClaude(history, question, extraSystem, { search: true, signal: controller.signal });
  const plain = askClaude(history, question, extraSystem);
  searched.catch(() => {}); // a late failure after we've moved on is fine
  plain.catch(() => {});

  let timer;
  const deadline = new Promise((resolve) => { timer = setTimeout(() => resolve(null), SEARCH_WAIT_MS); });
  const fresh = await Promise.race([searched.catch((err) => {
    console.error('Web search answer failed:', err && err.status, err && err.message);
    return null;
  }), deadline]);
  clearTimeout(timer);
  if (fresh && fresh.ok) return fresh;

  controller.abort();
  console.warn('Web search too slow or failed; answering without it.');
  const fallback = await plain; // throws if Claude can't be reached at all, like before
  if (!fallback.ok) return fallback;
  return {
    ...fallback,
    text: `I couldn't check the latest news just now, so this is from what I already know. ${fallback.text}`,
  };
}

// "what should I eat for lunch", "what's for dinner today", "what do I have for breakfast"
const MEAL_QUESTION = /\b(eat|have|cook|make)\b.*\b(breakfast|lunch|dinner|supper|snacks?|nashta)\b|\b(breakfast|lunch|dinner|supper|snacks?)\b.*\b(today|tonight|tomorrow)\b|\bwhat'?s for (breakfast|lunch|dinner|supper)\b/i;
const PREP_QUESTION = /\b(soak|soaking|prep|prepare|preparation)\b.*\b(tonight|tomorrow|today|night)\b/i;
const FOOD_TOPIC = /\b(eat|ate|food|meal|diet|breakfast|lunch|dinner|supper|snacks?|calories?|protein|hungry|recipe|cook)\b/i;

const LaunchRequestHandler = {
  canHandle(handlerInput) {
    return Alexa.getRequestType(handlerInput.requestEnvelope) === 'LaunchRequest';
  },
  handle(handlerInput) {
    handlerInput.attributesManager.setSessionAttributes({ history: [] });
    return handlerInput.responseBuilder
      .speak('Hi! What would you like to ask?')
      .reprompt('You can ask me anything. For example, why is the sky blue?')
      .getResponse();
  },
};

const QuestionHandler = {
  canHandle(handlerInput) {
    if (Alexa.getRequestType(handlerInput.requestEnvelope) !== 'IntentRequest') return false;
    const name = Alexa.getIntentName(handlerInput.requestEnvelope);
    return name === 'AskAssistantIntent' || name in LEAD_WORDS;
  },
  async handle(handlerInput) {
    const question = questionFrom(handlerInput);
    if (!Alexa.getSlotValue(handlerInput.requestEnvelope, 'query')) {
      return handlerInput.responseBuilder
        .speak("Sorry, I didn't catch the question. Please say it again.")
        .reprompt('What would you like to ask?')
        .getResponse();
    }

    const dayOffset = /\btomorrow\b/i.test(question) ? 1 : 0;
    // Meal questions that landed on a general intent get the day's plan directly.
    if (MEAL_QUESTION.test(question)) {
      const meal = diet.mealFromWords(question.replace(/\btonight\b/i, 'dinner'));
      if (meal) return mealResponse(handlerInput, meal, { dayOffset });
    }
    if (PREP_QUESTION.test(question)) return mealResponse(handlerInput, 'prep');

    const attrs = handlerInput.attributesManager.getSessionAttributes();
    const history = Array.isArray(attrs.history) ? attrs.history : [];

    let speech;
    try {
      // For food questions, let Claude see today's plan (if one exists) so its answers match it.
      let extraSystem;
      if (FOOD_TOPIC.test(question)) {
        const today = await diet.getPlan(client, { dayOffset, generate: false }).catch(() => null);
        if (today) extraSystem = diet.planForPrompt(today.date, today.plan);
      }
      const wantsSearch = WEB_SEARCH_ON && FRESH_QUESTION.test(question)
        && (!FOOD_TOPIC.test(question) || /\b(news|latest|price)\b/i.test(question)); // diet questions use the plan
      const answer = wantsSearch
        ? await askWithSearch(history, question, extraSystem)
        : await askClaude(history, question, extraSystem);
      speech = toSpeech(answer.text);
      if (answer.ok) {
        history.push({ role: 'user', content: question }, { role: 'assistant', content: answer.text });
        attrs.history = history.slice(-HISTORY_TURNS * 2); // keep the last few exchanges only
        handlerInput.attributesManager.setSessionAttributes(attrs);
      }
    } catch (err) {
      console.error('Claude API error:', err && err.status, err && err.message);
      speech = errorSpeech(err);
    }

    return handlerInput.responseBuilder
      .speak(`${speech} <break time="400ms"/> ${REPROMPT}`)
      .reprompt(REPROMPT)
      .getResponse();
  },
};

/**
 * Speak one meal, the whole day (meal null) or tonight's prep (meal 'prep')
 * from today's plan (dayOffset 0) or tomorrow's (dayOffset 1).
 */
async function mealResponse(handlerInput, meal, { fresh = false, dayOffset = 0 } = {}) {
  if (meal === 'prep') dayOffset = 1; // prep tonight is for tomorrow's meals
  const when = dayOffset === 1 ? 'tomorrow' : 'today';
  let speech;
  try {
    const { date, plan } = await diet.getPlan(client, { fresh, dayOffset });
    if (meal === 'prep') speech = diet.prepSpeech(plan);
    else if (meal) speech = diet.mealSpeech(plan, meal, { when });
    else speech = diet.daySpeech(plan, { when });
    if (fresh) speech = speech.replace(/^Here's (today's|tomorrow's) plan\./, `Okay, here's a new plan for ${when}.`);
    // Keep the plan in this conversation's memory so follow-ups ("can I swap it?") stay consistent.
    const attrs = handlerInput.attributesManager.getSessionAttributes();
    const history = Array.isArray(attrs.history) ? attrs.history : [];
    history.push(
      { role: 'user', content: meal === 'prep' ? 'What should I soak or prepare tonight?'
        : meal ? `What should I eat for ${meal} ${when}?` : `What's my diet plan ${when}?` },
      { role: 'assistant', content: `${speech}\n\n(${diet.planForPrompt(date, plan)})` },
    );
    attrs.history = history.slice(-HISTORY_TURNS * 2);
    handlerInput.attributesManager.setSessionAttributes(attrs);
    speech = toSpeech(speech);
  } catch (err) {
    console.error('Diet plan error:', err && err.status, err && err.message);
    speech = err instanceof Anthropic.APIError
      ? errorSpeech(err)
      : `Sorry, I couldn't make ${when}'s diet plan. Please try again.`;
  }
  return handlerInput.responseBuilder
    .speak(`${speech} <break time="400ms"/> ${REPROMPT}`)
    .reprompt(REPROMPT)
    .getResponse();
}

function mealFromSlot(handlerInput) {
  const slot = Alexa.getSlot(handlerInput.requestEnvelope, 'meal') || {};
  const match = slot.resolutions && slot.resolutions.resolutionsPerAuthority
    && slot.resolutions.resolutionsPerAuthority.find((r) => r.status && r.status.code === 'ER_SUCCESS_MATCH');
  return diet.mealFromWords(match ? match.values[0].value.name : slot.value);
}

const MEAL_INTENTS = ['MealIntent', 'NextMealIntent', 'DietPlanIntent', 'NewDietPlanIntent',
  'TomorrowMealIntent', 'TomorrowPlanIntent', 'PrepIntent'];

const MealIntentHandler = {
  canHandle(handlerInput) {
    return Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
      && MEAL_INTENTS.includes(Alexa.getIntentName(handlerInput.requestEnvelope));
  },
  handle(handlerInput) {
    switch (Alexa.getIntentName(handlerInput.requestEnvelope)) {
      case 'DietPlanIntent': return mealResponse(handlerInput, null);
      case 'NewDietPlanIntent': return mealResponse(handlerInput, null, { fresh: true });
      case 'NextMealIntent': return mealResponse(handlerInput, diet.mealForNow());
      case 'TomorrowPlanIntent': return mealResponse(handlerInput, null, { dayOffset: 1 });
      case 'TomorrowMealIntent': return mealResponse(handlerInput, mealFromSlot(handlerInput) || 'breakfast', { dayOffset: 1 });
      case 'PrepIntent': return mealResponse(handlerInput, 'prep');
      default: return mealResponse(handlerInput, mealFromSlot(handlerInput) || diet.mealForNow());
    }
  },
};

function errorSpeech(err) {
  if (err instanceof Anthropic.APIConnectionTimeoutError) {
    return 'Sorry, that took too long to answer. Try a shorter question.';
  }
  if (err instanceof Anthropic.AuthenticationError) {
    return 'Your Anthropic API key is missing or wrong. Check the Lambda settings.';
  }
  if (err instanceof Anthropic.PermissionDeniedError) {
    return 'Your Anthropic account is not allowed to use this model.';
  }
  if (err instanceof Anthropic.RateLimitError) {
    return "I'm getting too many requests right now. Wait a moment and try again.";
  }
  if (err instanceof Anthropic.BadRequestError && /credit/i.test(err.message || '')) {
    return 'Your Anthropic account is out of credit.';
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return "I couldn't reach Claude. Please try again.";
  }
  return 'Sorry, something went wrong talking to Claude.';
}

const HelpIntentHandler = {
  canHandle(handlerInput) {
    return Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
      && Alexa.getIntentName(handlerInput.requestEnvelope) === 'AMAZON.HelpIntent';
  },
  handle(handlerInput) {
    const speech = 'Just ask a question, starting with words like what, why, how, or tell me. '
      + 'For your diet plan, ask what should I eat for breakfast, lunch, dinner or snacks, '
      + 'what is my diet plan today or tomorrow, or what should I soak tonight. '
      + 'Say set up my diet reminder to get a nightly prep reminder. I remember what we said, so you can ask follow ups. Say stop when you are done.';
    return handlerInput.responseBuilder.speak(speech).reprompt('What would you like to ask?').getResponse();
  },
};

const StopHandler = {
  canHandle(handlerInput) {
    if (Alexa.getRequestType(handlerInput.requestEnvelope) !== 'IntentRequest') return false;
    return ['AMAZON.CancelIntent', 'AMAZON.StopIntent', 'AMAZON.NoIntent', 'AMAZON.NavigateHomeIntent']
      .includes(Alexa.getIntentName(handlerInput.requestEnvelope));
  },
  handle(handlerInput) {
    return handlerInput.responseBuilder.speak('Goodbye!').withShouldEndSession(true).getResponse();
  },
};

const FallbackIntentHandler = {
  canHandle(handlerInput) {
    return Alexa.getRequestType(handlerInput.requestEnvelope) === 'IntentRequest'
      && Alexa.getIntentName(handlerInput.requestEnvelope) === 'AMAZON.FallbackIntent';
  },
  handle(handlerInput) {
    return handlerInput.responseBuilder
      .speak("Sorry, I didn't catch that. Try starting with what, why, how, or tell me.")
      .reprompt('What would you like to ask?')
      .getResponse();
  },
};

const SessionEndedRequestHandler = {
  canHandle(handlerInput) {
    return Alexa.getRequestType(handlerInput.requestEnvelope) === 'SessionEndedRequest';
  },
  handle(handlerInput) {
    return handlerInput.responseBuilder.getResponse();
  },
};

const ErrorHandler = {
  canHandle() {
    return true;
  },
  handle(handlerInput, error) {
    console.error('Skill error:', error && error.stack);
    return handlerInput.responseBuilder
      .speak('Sorry, something went wrong. Please try again.')
      .reprompt('What would you like to ask?')
      .getResponse();
  },
};

const skill = Alexa.SkillBuilders.custom()
  .addRequestHandlers(
    LaunchRequestHandler,
    reminders.MessageReceivedHandler,
    reminders.PermissionResponseHandler,
    reminders.SetupReminderHandler,
    MealIntentHandler,
    QuestionHandler,
    HelpIntentHandler,
    StopHandler,
    FallbackIntentHandler,
    SessionEndedRequestHandler,
  )
  .addErrorHandlers(ErrorHandler)
  .withApiClient(new Alexa.DefaultApiClient()) // needed for Alexa reminders
  .withCustomUserAgent('voice-diet-assistant')
  .create();

// Async handler: works on every current Lambda Node.js runtime.
// The nightly schedule sends {"source": "voice-diet.nightly"} instead of an Alexa request.
exports.handler = async (event, context) => {
  if (event && event.source === reminders.NIGHTLY_SOURCE) return reminders.runNightly(nightlyClient);
  return skill.invoke(event, context);
};

// Exposed for local tests only.
exports._internals = { toSpeech, questionFrom, MEAL_QUESTION, FOOD_TOPIC, PREP_QUESTION, FRESH_QUESTION, askClaude, askWithSearch, client };
