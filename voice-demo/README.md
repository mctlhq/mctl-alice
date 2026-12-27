# Voice demo stand

A local demo of a public Yandex Dialogs skill, working title «Пробное интервью»
("Mock Interview"; not checked against the skill catalogue). The user asks a
question about a job interview, hears one model, says «другой вариант» and hears
a second model answer the same question.

Both models are **simulated**. The stand makes no network calls, needs no keys
and no Yandex account, and listens on the loopback interface only. It
imports nothing from the MCP server in this repository (one small function is
copied) and uses none of its credentials.

## Run

Node.js 22.18 or newer; there is nothing to install.

```bash
cd voice-demo && npm start
```

It prints the addresses of the simulator (type phrases instead of saying them),
the pilot page draft in two variants, the report and the counters. `PORT`
changes the port (default 8787).

To see the failure cases, make a model slow (answers after the skill has stopped
waiting) or unavailable:

```bash
DEMO_MODEL_A=slow DEMO_MODEL_B=down npm start
```

## Test

```bash
npm test
```

```bash
npm run exchange
```

`npm run exchange` plays the scenario over HTTP from entering to leaving and
prints it. The complete JSON of the same exchange is in
[examples/full-exchange.json](examples/full-exchange.json); a test compares it
with the live skill, and `npm run exchange:update` refreshes it.

## How it is put together

| File | Role |
| --- | --- |
| `src/dialogs.ts` | The Dialogs request and response format; turns model output into plain speech |
| `src/skill.ts` | The conversation: sessions, disclosure, retries, finishing |
| `src/commands.ts` | Spoken commands |
| `src/calls.ts` | The deadline and the call ledger |
| `src/providers/types.ts` | The provider contract; knows nothing about Dialogs |
| `src/providers/demo.ts` | The two simulated providers |
| `src/log.ts` | The log vocabulary |
| `web/` | Simulator, pilot page draft, report |

To add a model, implement `Provider` and add it to the list given to
`ProviderRegistry`. The skill offers any number of providers in order.

## Behaviour worth knowing

- **Disclosure.** The recipients are named when the model is chosen, before the
  user has asked anything. They count as named once that reply has been handed
  over. A provider that has not been named yet is named first and called only
  after a plain yes («да», «отправь», «согласен»); any other phrase sends
  nothing. Any negation, and any answer longer than two words that is neither a
  yes nor a command, makes the skill forget the question. The skill knows what it said, not whether the user listened to the
  end.
- **What is sent.** Only a phrase that asks or requests something, by a question
  word or a verb such as «расскажи». Its length does not matter. A refusal
  («не отправляй…»), thanks and phrases about leaving are never sent, and a
  farewell that asks nothing ends the conversation. The price is that a bare
  topic, such as «слабые стороны», has to be said as a question.
- **Gaps.** Dialogs numbers messages one by one. When a number is missing, the
  skill sends nothing, forgets the question, says which model is chosen and asks
  to start the question again: the missing message may have been the choice of
  another model or a new question.
- **Three seconds.** The wait is counted from the arrival of the request. Dialogs
  allows 4.5 s for the whole exchange. A late answer is dropped; only the fact
  and its cost are recorded, on the same call. While a model is answering, only
  leaving, entering again, a refusal, «новый вопрос» or another model changes the
  conversation, and each of them aborts the call; «повтори» waits for the same
  answer. After a timeout the provider is told to
  stop; «повтори» then makes a new call, counted separately, even if the provider
  has not stopped yet.
- **Webhook secret.** Dialogs requests are not signed, so the last segment of the
  webhook address is a secret, new on every start. Open the simulator by the
  address `npm start` prints: it carries the secret after `#`.
- **Repeated delivery.** The latest message of a session delivered again gets the
  same reply and makes no second call. With another phrase under the same id it
  is refused. An earlier message is answered as out of date: its reply suggests
  what to say next in a conversation that has moved on.
- **Finishing.** The question, the answers and the choice are deleted and pending
  calls are aborted. The question is also emptied in the request a provider still
  holds; a provider must not keep its own copy. The same happens after ten idle
  minutes. Only a keyed hash of the session id stays, so that old requests sent
  again get the farewell and reach no model; the last 100,000 are remembered,
  until the stand stops. With 1,000 sessions open the stand turns new users away
  instead of forgetting anyone. This clears the skill's memory, not anything a
  real provider would keep.
- **Cost.** A cost the provider did not report is counted as unknown, never as
  zero.
- **Log.** Each field has a fixed vocabulary; a phrase, an answer, a Yandex id or
  a token does not fit any of them.

## Not for production as it is

State and the call ledger live in the memory of one process, and there is no
rate limit. The report lists what the hosted MCP server already has for this and
what is missing.
