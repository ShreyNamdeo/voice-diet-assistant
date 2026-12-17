# Voice Diet Assistant

A private, self-hosted Alexa skill that lets you **talk to Claude** on your Echo and gives you a **personal daily diet plan**, with a **nightly reminder** of what to soak or prepare for tomorrow's meals. Questions about news and current events are answered with a quick **web search**.

> "Alexa, ask my AI why is the sky blue."
> "Alexa, ask my AI what should I eat for lunch."
> "Alexa, ask my AI what should I soak tonight."

It runs on **your own** AWS Lambda function with **your own** Claude API key. Nothing is published to the Alexa Skills Store, so only the Echo devices on your Amazon account can use it.

Compatible with Amazon Alexa and Anthropic's Claude API. This project is not made, endorsed or supported by Amazon or Anthropic.

---

## Contents

1. [Requirements](#1-requirements)
2. [How it works](#2-how-it-works)
3. [What it costs](#3-what-it-costs)
4. [Setup, part A: the chat skill](#4-setup-part-a-the-chat-skill)
5. [Setup, part B: the daily diet plan and nightly reminder](#5-setup-part-b-the-daily-diet-plan-and-nightly-reminder)
6. [Customize it for your diet](#6-customize-it-for-your-diet)
7. [Voice commands](#7-voice-commands)
8. [All settings](#8-all-settings)
9. [Troubleshooting](#9-troubleshooting)
10. [Changing the code](#10-changing-the-code)

---

## 1. Requirements

Get all of these ready before you start.

| # | What you need | Why | Where to get it |
|---|---|---|---|
| 1 | **An Amazon account** that your Echo is registered to | The skill only works on devices on the same account you build it with. | amazon.com |
| 2 | **An Amazon Developer account**, signed in with that **same** Amazon account | To create the Alexa skill (free). | https://developer.amazon.com/alexa/console/ask |
| 3 | **An Alexa device**, such as an Echo, Echo Dot or Echo Show, plus the **Alexa app** on your phone | To talk to the skill, and to allow reminders. You can also test by typing in the developer console. | Alexa app from your phone's app store |
| 4 | **An AWS account** | Runs the code (Lambda), stores the daily plan (DynamoDB) and runs the nightly job (EventBridge Scheduler). All stay inside AWS's free allowance at home use. AWS asks for a payment card to verify you. | https://aws.amazon.com |
| 5 | **A Claude Console account** (Anthropic API) | Gives you the API key the skill uses. This is **separate** from a claude.ai chat account. | https://platform.claude.com |
| 6 | **Paid API credit** in the Claude Console | The API is pay-as-you-go. A Claude.ai Free, Pro or Max subscription does **not** include API use. New accounts may get a small one-time free credit; after that, add credit under **Billing**. | Claude Console → Billing |
| 7 | **Web search turned on** for your Claude organization | For news and current-events questions. Optional: the skill still answers everything else without it. | Claude Console → Settings → Capabilities (or Privacy) → **Web search** |
| 8 | **The interaction model file** `interaction-model/en.json` | Pasted into the Alexa console. | This repository |
| 9 | **The Lambda zip file** | Uploaded to AWS Lambda. | Build it with **Node.js 22 or newer** and `bash tools/build-zip.sh` ([section 10](#10-changing-the-code)), or download it from this repository's **Releases** page if one is attached. |
| 10 | Optional: **Node.js 22+**, **git** and the **zip** command on your computer | Only to build the zip yourself or change the code. On Windows, use WSL or Git Bash. | https://nodejs.org |

You'll also need about **1 to 1.5 hours** for the full setup the first time.

---

## 2. How it works

```
 You ──voice──▶ Echo ──▶ Alexa ──▶ AWS Lambda (this code) ──▶ Claude API
                                       │        ▲                (+ web search for news)
                                       ▼        │
                                   DynamoDB (today's and tomorrow's diet plan)
                                                ▲
 EventBridge Scheduler, 9:45 PM nightly ────────┘  writes tomorrow's plan, then
                                                    updates your 10 PM Alexa reminder
```

- **Chat.** Whatever you ask goes to Claude with a short "speak, don't write" instruction, and the answer is read aloud. The skill remembers the last few exchanges, so follow-ups work.
- **News.** Questions with words like *latest*, *news*, *today*, *weather* or *score* make Claude search the web once. If the search is slow, you get a plain answer instead, so Alexa's 8-second limit is never missed.
- **Diet plan.** Claude writes one plan per day from **your diet profile** and saves it, so every question that day gets the same plan.
- **Nightly reminder.** At 9:45 PM a schedule asks Claude for tomorrow's plan, then updates a daily 10 PM Alexa reminder with what to soak or prepare.

---

## 3. What it costs

| Piece | Cost |
|---|---|
| Amazon developer account and the skill | Free |
| AWS Lambda, DynamoDB, EventBridge Scheduler | Free at home use. All three have always-free allowances far above what one household uses. |
| Claude API | **Pay per use.** The default model, Claude Haiku 5.5, is Anthropic's fastest and cheapest. Answers are capped short, so a question costs a small fraction of a cent, and the daily plan a few cents a month. Web searches cost about $10 per 1,000 searches, plus tokens. Current prices: https://claude.com/pricing |

Set a **monthly spend limit** in the Claude Console (Settings → Limits) and an AWS **Zero spend budget** (Step A2) so you can never be surprised.

---

## 4. Setup, part A: the chat skill

### Step A1: Get a Claude API key (about 5 minutes)

1. Go to **https://platform.claude.com** and sign up. You can use the same email as claude.ai, but it's a separate account.
2. Add credit under **Billing** (or claim the free credit if offered).
3. Go to **Settings → Limits** and set a monthly spend limit, for example $5.
4. Go to **Settings → API keys → Create key**. Name it `alexa`. Copy the key (it starts with `sk-ant-`). **You only see it once.** Keep it private; it goes only into Lambda in Step A4.
5. Optional, for news questions: make sure **Web search** is turned on in the Console's organization settings.

### Step A2: Create an AWS account (about 10 minutes)

1. Go to **https://aws.amazon.com** and click **Create an AWS account**.
2. AWS offers a Free plan and a Paid plan. Both work. The Free plan closes after 6 months unless you upgrade, and on the Paid plan this skill still costs $0 because the always-free allowances don't expire.
3. Recommended: in the AWS console search bar, open **Budgets → Create budget → Use a template → Zero spend budget** and enter your email. AWS emails you if anything ever costs even one cent.

### Step A3: Create the Alexa skill (about 5 minutes)

1. **Check your Echo's language.** In the Alexa app, open **Devices → your Echo → Language**, for example *English (US)*, *English (UK)* or *English (India)*. The skill must use the **same** language.
2. Open **https://developer.amazon.com/alexa/console/ask**, signed in with the **same Amazon account as your Echo**.
3. Click **Create Skill**:
   - **Skill name:** `Voice Diet Assistant` (or any name you like; if you change it, also set `SKILL_NAME`, see [section 6](#6-customize-it-for-your-diet))
   - **Primary locale:** the language from step 1
   - **Type of experience:** Other → **Custom** model
   - **Hosting service:** **Provision your own**
   - Template: **Start from Scratch**, then **Create skill**.
4. In the left menu, open **Interaction Model → JSON Editor**. Delete everything in the box and paste the full contents of [`interaction-model/en.json`](interaction-model/en.json). Click **Save**.
5. Click **Build skill** and wait for **Build Successful**.
6. Open **Endpoint**, choose **AWS Lambda ARN**, and copy **Your Skill ID** (`amzn1.ask.skill....`). Leave the tab open.

> The default invocation name is **"my a. i."**, so you say "Alexa, open my AI" or "Alexa, ask my AI ...". To change it, see [section 6](#6-customize-it-for-your-diet).

### Step A4: Create the Lambda function (about 10 minutes)

1. Sign in to **https://console.aws.amazon.com**.
2. **Pick the region** (top right) that matches your Echo's country:

   | Echo country | AWS region |
   |---|---|
   | US, Canada, Mexico, Brazil | US East (N. Virginia) `us-east-1` |
   | UK, Ireland, Europe, India | Europe (Ireland) `eu-west-1` |
   | Japan, Australia, New Zealand | US West (Oregon) `us-west-2` |

3. Open **Lambda → Create function**:
   - **Author from scratch**
   - **Function name:** `voice-diet-assistant`
   - **Runtime:** **Node.js 22.x** (or newer)
   - **Architecture:** arm64 (cheaper; either works)
   - **Create function**
4. **Upload the code:** **Code** tab → **Upload from → .zip file** → choose `voice-diet-assistant.zip` → **Save**. The editor will say the package is too large to edit inline. That's expected.
5. **Configuration → General configuration → Edit:** **Memory** `256` MB, **Timeout** `1 min 0 sec` (the nightly job needs it; Alexa answers are still kept under 8 seconds by the code). **Save**.
6. **Configuration → Environment variables → Edit → Add environment variable:**
   - `ANTHROPIC_API_KEY` = your `sk-ant-...` key
   - `TIMEZONE` = your time zone, for example `America/New_York` or `Asia/Kolkata`
   - `SEARCH_COUNTRY` = your two-letter country code, for example `US`, `GB`, `IN`
   - `DEFAULT_LOCALE` = your Echo's language code, for example `en-US`, `en-GB`, `en-IN`
   - **Save.** The full list is in [`.env.example`](.env.example).
7. **+ Add trigger → Alexa → Alexa Skills Kit.** Turn on **Skill ID verification** and paste the Skill ID from Step A3.6. **Add**.
8. Copy the **Function ARN** from the top right (`arn:aws:lambda:REGION:ACCOUNT_ID:function:voice-diet-assistant`).

### Step A5: Connect the skill to Lambda (about 2 minutes)

1. In the Alexa console **Endpoint** page, paste the Function ARN into **Default Region**. **Save**.
2. Click **Build skill** once more.

### Step A6: Test the chat

1. In the Alexa console, open the **Test** tab and set testing to **Development**.
2. Type `open my a. i.`. You should hear "Hi! What would you like to ask?"
3. Try `why is the sky blue`, then `how far away is the sun`.
4. On your Echo, say **"Alexa, open my AI"**. Because the skill is on your account, it works on your devices without publishing.

---

## 5. Setup, part B: the daily diet plan and nightly reminder

Do part A first. Before part B, **change the diet profile to your own** ([section 6](#6-customize-it-for-your-diet)); otherwise you'll get plans for the example person.

> **Region check.** Every AWS step below must use the **same region as your Lambda function**.

### Step B1: Create the table that stores your plans (5 minutes)

1. AWS console → **DynamoDB → Tables → Create table**.
2. **Table name:** `VoiceDietPlans`. **Partition key:** `planDate`, type **String**. No sort key. Default settings.
3. **Create table**, and wait until it's **Active**.
4. Optional, to delete old plans automatically: open the table → **Additional settings** → **Time to Live (TTL)** → **Turn on**, attribute name `expiresAt`.

### Step B2: Let Lambda use the table (5 minutes)

1. Find your 12-digit **AWS Account ID** under your account name, top right.
2. Lambda → your function → **Configuration → Permissions** → click the **Role name**.
3. **Add permissions → Create inline policy → JSON**, and paste:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:BatchGetItem"],
      "Resource": "arn:aws:dynamodb:REGION:ACCOUNT_ID:table/VoiceDietPlans"
    }
  ]
}
```

4. Replace `REGION` (for example `us-east-1`) and `ACCOUNT_ID` with yours.
5. **Next**, name it `diet-plan-table`, **Create policy**.

### Step B3: Turn on reminders and get the messaging keys (5 minutes)

1. Alexa developer console → your skill → **Permissions** (under **Tools** in some layouts).
2. Turn on **Reminders**.
3. At the bottom, under **Alexa Skill Messaging**, copy the **Alexa Client Id** and **Alexa Client Secret**.
4. In Lambda → **Configuration → Environment variables**, add:
   - `SKILL_CLIENT_ID` = the Alexa Client Id
   - `SKILL_CLIENT_SECRET` = the Alexa Client Secret
   - `DIET_PROFILE` = your diet in one line (unless you edited `lambda/config.js`)
5. **Save**, then **Build skill** in the Alexa console once more.

Treat the client secret like a password. It only goes in Lambda's environment variables.

### Step B4: Schedule the nightly plan (5 minutes)

1. AWS console → **Amazon EventBridge → Scheduler → Schedules → Create schedule**.
2. **Name:** `voice-diet-nightly`.
3. **Recurring schedule**, **Cron-based**:
   - **Time zone:** your time zone (the same as `TIMEZONE`)
   - **Cron:** Minutes `45`, Hours `21`, Day of month `*`, Month `*`, Day of week `?`, Year `*` (that is 9:45 PM, 15 minutes before a 10 PM reminder)
   - **Flexible time window:** Off
4. **Target:** AWS Lambda **Invoke**, choose `voice-diet-assistant`.
5. **Payload**, exactly:

```json
{"source": "voice-diet.nightly"}
```

6. Leave **Create new role for this schedule** selected, then **Create schedule**.

### Step B5: Turn on the nightly reminder on your Echo (2 minutes)

Alexa only lets a skill create a reminder while you are talking to it, so do this once by voice:

1. Say **"Alexa, ask my AI to set up my diet reminder."**
2. When Alexa asks if the skill may set reminders, say **"Yes"**.
3. You'll hear: "Done. Every night at 10 PM I'll remind you what to soak or prepare for the next day's meals."

If Alexa doesn't ask, allow it in the Alexa app: **More → Skills & Games → Your Skills → Dev → Voice Diet Assistant → Settings → Manage Permissions → Reminders**, then repeat step 1.

### Step B6: Test it

1. Lambda → **Test** tab → **Create new event** named `nightly` with the JSON `{"source": "voice-diet.nightly"}` → **Test**.
2. After 5 to 20 seconds you should see a result like `{"date": "2026-12-18", "reminder": "update sent"}`.
   - `"not set up"` means Step B5 isn't done yet (the plan is still saved).
   - `"no messaging credentials"` means `SKILL_CLIENT_ID` or `SKILL_CLIENT_SECRET` is missing.
3. Say "Alexa, ask my AI what is my diet plan for tomorrow." It should match the test.

> This plan is general healthy-eating guidance written by an AI, not medical advice. If you have a health condition or take medication, check big diet changes with a doctor or dietitian.

---

## 6. Customize it for your diet

Everything personal lives in **one file, [`lambda/config.js`](lambda/config.js)**. You can either edit it and rebuild the zip, or set the matching **Lambda environment variable** (no rebuild needed; the environment variable wins).

### The settings you should change

| What | File and line | Environment variable | Default (example) |
|---|---|---|---|
| **Your diet profile**: age, sex, weight and goal, workout time, calorie and protein targets, vegetarian/vegan/eggs/meat, cuisine, allergies, foods you dislike, protein shakes | [`lambda/config.js` line 23](lambda/config.js#L23) (`EXAMPLE_DIET_PROFILE`) | `DIET_PROFILE` | An example 30-year-old vegetarian who eats eggs, works out in the morning and has two protein shakes |
| **Time zone** for "today", meal times, the reminder | [`lambda/config.js` line 38](lambda/config.js#L38) | `TIMEZONE` | `America/New_York` |
| **Country** for local news and web results | [`lambda/config.js` line 41](lambda/config.js#L41) | `SEARCH_COUNTRY` | `US` |
| **Reminder language** | [`lambda/config.js` line 45](lambda/config.js#L45) | `DEFAULT_LOCALE` | `en-US` |
| **Reminder time** | [`lambda/config.js` line 53](lambda/config.js#L53) | `REMINDER_TIME` | `22:00` |
| **Nightly plan time**: keep it about 15 minutes before the reminder time | AWS **EventBridge Scheduler**, schedule `voice-diet-nightly` (Step B4): cron and time zone | (not a file) | `45 21 * * ? *`, 9:45 PM |
| **Meal names** as spoken, for example "post-workout snack" vs "mid-morning snack" | [`lambda/config.js` line 60](lambda/config.js#L60) (`MEAL_NAMES`) | | morning snack is "post-workout snack" |
| **Meal times** for "what should I eat now" | [`lambda/config.js` line 70](lambda/config.js#L70) (`MEAL_UNTIL_HOUR`) | | before 8 AM post-workout, before 11 breakfast, before 3:30 PM lunch, before 7 PM evening snack, then dinner |
| **Skill name** Alexa says in reminder messages; must match the name in the Alexa console | [`lambda/config.js` line 82](lambda/config.js#L82) | `SKILL_NAME` | `Voice Diet Assistant` |
| **Invocation name** ("Alexa, ask **my AI** ...") | [`lambda/config.js` line 88](lambda/config.js#L88), then regenerate `interaction-model/en.json` (see below), paste it into the Alexa console and build | | `my a. i.` |
| **Invocation name as spoken** in hints like "Ask my AI what to soak tonight" | [`lambda/config.js` line 92](lambda/config.js#L92) | `INVOCATION_SPOKEN` | `my AI` |

### Prompts and word lists, if you want to go further

| What | File and line |
|---|---|
| **Chat personality and speaking rules** sent with every question | [`lambda/index.js` line 38](lambda/index.js#L38) (`SYSTEM_PROMPT`) |
| **Nutrition coach instructions** for the daily plan: portion units, prep rules, safety note | [`lambda/dietPlan.js` line 130](lambda/dietPlan.js#L130) |
| What counts as **night-before prep** (soaking beans, setting yoghurt, thawing) | [`lambda/dietPlan.js` line 99](lambda/dietPlan.js#L99) (`prepTonight`) |
| The **daily tip** style | [`lambda/dietPlan.js` line 103](lambda/dietPlan.js#L103) |
| **Words for each meal** in speech ("supper", "nashta", "after gym") | [`lambda/dietPlan.js` line 68](lambda/dietPlan.js#L68) (`mealFromWords`) and [`lambda/index.js` line 163](lambda/index.js#L163) (`MEAL_QUESTION`), plus the `MEAL_TYPE` synonyms in [`interaction-model/diet-intents.json` line 184](interaction-model/diet-intents.json#L184) |
| **Which questions search the web** (news, weather, scores, stock indexes, ...) | [`lambda/index.js` line 50](lambda/index.js#L50) (`FRESH_QUESTION`) |
| The **soak reminder's** default words, used until the first nightly run | [`lambda/reminders.js` line 26](lambda/reminders.js#L26) |
| The **"what should I soak tonight"** phrases | [`interaction-model/diet-intents.json` line 140](interaction-model/diet-intents.json#L140) (`PrepIntent`) |
| The **meal question** phrases | [`interaction-model/diet-intents.json` line 4](interaction-model/diet-intents.json#L4) (`MealIntent`) and the intents after it |
| **Claude model** for chat / for the daily plan | env `CLAUDE_MODEL` / `DIET_MODEL` ([`lambda/index.js` line 23](lambda/index.js#L23), [`lambda/dietPlan.js` line 21](lambda/dietPlan.js#L21)) |

### Writing a good diet profile

Write it in plain sentences. The coach follows it exactly, so include anything that matters to you:

```
Man, 40 years old, 90 kg, wants to reach 80 kg. Walks 30 minutes after dinner, no gym.
Target about 2000 calories and 120 grams of protein a day. Eats chicken and fish but no red meat.
Mediterranean-style home cooking. Lactose intolerant. Dislikes mushrooms.
Breakfast at 8, lunch at 1, a small afternoon snack, dinner at 7:30.
```

Paste it as one line into the `DIET_PROFILE` environment variable, or replace the example text in `lambda/config.js`. The next plan uses it. To get a new plan straight away, say "Alexa, ask my AI to make a new diet plan."

### After changing the invocation name or the interaction model

```bash
node tools/gen-model.js interaction-model/en.json lambda/leadWords.js
```

Then paste the new `interaction-model/en.json` into the Alexa console's JSON Editor, **Save** and **Build skill**. If you change any file under `lambda/`, rebuild and re-upload the zip ([section 10](#10-changing-the-code)).

---

## 7. Voice commands

Start with **"Alexa, ask my AI ..."**, or say **"Alexa, open my AI"** and then ask several things in a row.

### Chat

| Say | What happens |
|---|---|
| "Alexa, open my AI" | Starts a conversation |
| "why is the sky blue", "how do vaccines work", "tell me a fun fact" | Claude answers out loud |
| "why is that?", "and what about Mars?" | Follow-ups remember the last 6 exchanges |
| "question, the best way to boil an egg" | Use "question" when a sentence doesn't start with what, who, why, how, when, where, which, is, are, can, should, would, do, does, did, will, tell me, explain, describe, define, give me, write, translate or suggest |
| "what's the latest news in AI", "what's the weather in London today", "who won the match yesterday" | Searches the web once, then answers |
| "help" | Lists what you can say |
| "stop", "no", "that's all" | Ends the conversation |

### Diet plan

| Say | What happens |
|---|---|
| "what should I eat for breakfast" (also lunch, dinner, evening snack, post-workout snack) | That meal from today's plan |
| "what should I eat now" | The meal for the current time of day |
| "what is my diet plan today" | The whole day, with calories and protein |
| "what is my diet plan for tomorrow", "what should I eat for lunch tomorrow" | Tomorrow's plan |
| "what should I soak tonight" | Night-before prep for tomorrow |
| "make a new diet plan" | Replaces today's plan with a fresh one |
| "can I swap lunch for something else?" | Claude suggests a swap that fits your profile |
| "set up my diet reminder" | Creates the daily prep reminder (once) |

---

## 8. All settings

All are Lambda environment variables. Only `ANTHROPIC_API_KEY` is required. See [`.env.example`](.env.example).

| Variable | Default | What it does |
|---|---|---|
| `ANTHROPIC_API_KEY` | (required) | Your Claude API key |
| `SKILL_CLIENT_ID`, `SKILL_CLIENT_SECRET` | | Alexa Skill Messaging keys, for the nightly reminder |
| `DIET_PROFILE` | example in `config.js` | Your diet, in plain words |
| `TIMEZONE` | `America/New_York` | Your time zone |
| `SEARCH_COUNTRY` | `US` | Country for web results |
| `SEARCH_TIMEZONE` | same as `TIMEZONE` | Time zone for "today" in news answers |
| `DEFAULT_LOCALE` | `en-US` | Reminder language |
| `REMINDER_TIME` | `22:00` | Reminder time, HH:MM |
| `SKILL_NAME` | `Voice Diet Assistant` | Name used in permission messages |
| `INVOCATION_SPOKEN` | `my AI` | Invocation name in spoken hints |
| `CLAUDE_MODEL` | `claude-haiku-5-5` | Chat model. A larger model is smarter but slower, and long answers may hit Alexa's 8-second limit. |
| `DIET_MODEL` | `CLAUDE_MODEL` | Model for the daily plan |
| `MAX_TOKENS` | `300` | Longest spoken answer (about 30 seconds) |
| `HISTORY_TURNS` | `6` | Exchanges remembered in one conversation |
| `WEB_SEARCH` | `on` | `off` stops web searches |
| `SEARCH_WAIT_MS` | `6000` | How long to wait for a search; keep at 6000 or less |
| `DIET_TABLE` | `VoiceDietPlans` | DynamoDB table name |

---

## 9. Troubleshooting

| What happens | Fix |
|---|---|
| "There was a problem with the requested skill's response" | The Lambda timeout is still 3 seconds (Step A4.5), or the ARN or region is wrong. |
| "Your Anthropic API key is missing or wrong" | Check the `ANTHROPIC_API_KEY` name and value. |
| "Your Anthropic account is out of credit" | Add credit in the Claude Console under **Billing**. |
| "Sorry, that took too long to answer" | Happens now and then. Ask a shorter question or lower `MAX_TOKENS`. |
| "I couldn't check the latest news just now" | Web search is off for your Claude organization, or was slow. Check the Console setting and CloudWatch logs. |
| Your Echo says it doesn't know the skill | The skill's language doesn't match the Echo's (Step A3.1). Add that language in the Alexa console, paste the same JSON, build. |
| Alexa answers by itself instead of the skill | Open the skill first ("Alexa, open my AI"), then ask. |
| Breakfast and lunch come from different plans | The DynamoDB table or its permission is missing (Steps B1 and B2). CloudWatch shows "DynamoDB read failed". |
| Lambda test says "AccessDeniedException" | The policy in Step B2 has the wrong region, account ID or table name. |
| The reminder still has its default words after 9:45 PM | Check CloudWatch around 9:45 PM for "Reminder update failed". If you deleted the reminder in the Alexa app, repeat Step B5. |
| "Sorry, I couldn't set the reminder" | Turn on **Reminders** in Step B3, rebuild the skill, and try Step B5 again. |
| Plans are for the wrong person | You haven't replaced the example profile. Set `DIET_PROFILE` ([section 6](#6-customize-it-for-your-diet)). |
| Times are off by hours | Set `TIMEZONE`, and check the EventBridge schedule's time zone. |
| Anything else | Lambda → **Monitor → View CloudWatch logs** shows the error. |

### Keep it private and safe

- **Don't publish the skill to the Alexa Skills Store.** It runs on your API key, so anyone using it would spend your credit.
- Keep your API key and client secret only in Lambda environment variables. Never commit them; `.gitignore` already excludes `.env` files and zips.
- Every Echo and household member on your Amazon account can use the skill.

---

## 10. Changing the code

```
voice-diet-assistant/
├── README.md
├── .env.example                  ← every Lambda environment variable
├── interaction-model/
│   ├── en.json                   ← paste into the Alexa console (generated)
│   └── diet-intents.json         ← diet and reminder phrases
├── lambda/
│   ├── config.js                 ← YOUR personal settings
│   ├── index.js                  ← talks to Alexa and Claude, web search
│   ├── dietPlan.js               ← writes and stores the daily plan
│   ├── reminders.js              ← nightly job and Alexa reminder
│   ├── leadWords.js              ← generated with en.json
│   └── package.json
└── tools/
    ├── gen-model.js              ← regenerates en.json and leadWords.js
    └── build-zip.sh              ← builds the Lambda zip
```

Build the zip (needs Node.js 22+ and `zip`):

```bash
git clone https://github.com/<your-account>/voice-diet-assistant.git
cd voice-diet-assistant
bash tools/build-zip.sh          # creates dist/voice-diet-assistant.zip
```

Upload `dist/voice-diet-assistant.zip` in Lambda (Step A4.4) each time you change a file in `lambda/`.

## License

[MIT](LICENSE). Alexa and Echo are trademarks of Amazon.com, Inc. Claude is a trademark of Anthropic, PBC. This project is independent and not affiliated with either company.
