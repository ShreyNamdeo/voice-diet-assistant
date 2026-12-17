// Usage: node tools/gen-model.js interaction-model/en.json lambda/leadWords.js
// The invocation name comes from lambda/config.js (INVOCATION_NAME).
// Generates the Alexa interaction model. One intent per leading word so the
// handler can put that word back in front of the captured question.
const fs = require('fs');
const out = process.argv[2];
const leads = {
  WhatQuestionIntent: ['what', "what's"],
  WhoQuestionIntent: ['who', "who's"],
  WhyQuestionIntent: ['why'],
  HowQuestionIntent: ['how'],
  WhenQuestionIntent: ['when'],
  WhereQuestionIntent: ['where', "where's"],
  WhichQuestionIntent: ['which'],
  IsQuestionIntent: ['is'],
  AreQuestionIntent: ['are'],
  CanQuestionIntent: ['can', 'could'],
  ShouldQuestionIntent: ['should'],
  WouldQuestionIntent: ['would'],
  DoQuestionIntent: ['do'],
  DoesQuestionIntent: ['does'],
  DidQuestionIntent: ['did'],
  WillQuestionIntent: ['will'],
  ExplainIntent: ['explain'],
  DescribeIntent: ['describe'],
  DefineIntent: ['define'],
  TellMeIntent: ['tell me'],
  GiveMeIntent: ['give me'],
  WriteIntent: ['write'],
  TranslateIntent: ['translate'],
  SuggestIntent: ['suggest', 'recommend'],
};
const slot = [{ name: 'query', type: 'AMAZON.SearchQuery' }];
const intents = [
  { name: 'AMAZON.CancelIntent', samples: [] },
  { name: 'AMAZON.HelpIntent', samples: [] },
  { name: 'AMAZON.StopIntent', samples: ['that is all', "that's all", 'nothing', 'goodbye', 'bye', "i'm done"] },
  { name: 'AMAZON.NavigateHomeIntent', samples: [] },
  { name: 'AMAZON.FallbackIntent', samples: [] },
  { name: 'AMAZON.NoIntent', samples: [] },
  {
    name: 'AskAssistantIntent',
    slots: slot,
    samples: ['question {query}', 'i have a question {query}', 'ask {query}', 'i want to know {query}',
      'tell claude {query}', 'please {query}', 'follow up {query}', 'and {query}', 'also {query}'],
  },
];
for (const [name, words] of Object.entries(leads)) {
  intents.push({ name, slots: slot, samples: words.map((w) => `${w} {query}`) });
}
// Diet plan intents and the MEAL_TYPE slot type live in their own file.
const diet = JSON.parse(fs.readFileSync(require('path').join(__dirname, '../interaction-model/diet-intents.json'), 'utf8'));
intents.push(...diet.intents);
const model = {
  interactionModel: {
    languageModel: { invocationName: require('../lambda/config').INVOCATION_NAME, intents, types: diet.types },
  },
};
fs.writeFileSync(out, JSON.stringify(model, null, 2) + '\n');
// Also emit the word map the Lambda uses, so the two can never drift apart.
const map = Object.fromEntries(Object.entries(leads).map(([k, v]) => [k, v[0]]));
fs.writeFileSync(process.argv[3], '// Generated with the interaction model. Maps each intent to the word it starts with.\nmodule.exports = ' + JSON.stringify(map, null, 2) + ';\n');
