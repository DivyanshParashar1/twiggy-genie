# Model routing and costs

OpenRouter is the default provider. Set OPENROUTER_API_KEY in the backend environment. Never prefix secrets with VITE_. Without a key the app uses local rules. For optional offline inference set LLM_PROVIDER=ollama and install qwen2.5:0.5b and qwen2.5:1.5b in Ollama. Remove hosted model overrides in that configuration. LLM_DISABLED=1 disables all language model calls.

| Task | Default OpenRouter model | Override |
| --- | --- | --- |
| Conversation and comparisons | deepseek/deepseek-v4.1-flash | CONVERSATION_MODEL |
| Memory extraction | qwen/qwen4-35b-a3b | MEMORY_MODEL |
| Clarification | qwen/qwen4-35b-a3b | CLARIFY_MODEL |
| Meal search | deepseek/deepseek-v4.1-flash | SEARCH_MODEL |
| Benchmark baseline | search model | BASELINE_MODEL |

The chat router handles ordinary cart changes, direct preference statements and simple filters without inference. For ambiguous or more complex requests, the relevant specialist receives the current message. Search and clarification may also receive a compact summary of the active diner’s restrictions, query, budget, time limit and recent dish names. Ingredient questions use catalogue labels directly. For discussion, Genie sends the displayed options and up to three recent discussion exchanges for the same diner to OpenRouter. A new result list or chat clears that history. Turning off learning disables retention of these exchanges. Each has its own system prompt and output schema. Only validated data is used. The server checks restrictions and controls checkout. Messages sent for inference can include names and dietary details. Review saved preferences before ordering.

The OpenRouter chat completions request includes usage accounting. The ledger uses returned USD cost when available, with optional MODEL_PRICES JSON mapping model IDs to input and output rates in USD per million tokens. Unknown hosted prices are unpriced. Only the latest 300 chat usage records are kept per account. The dashboard excludes speech and hosting. Timeouts can leave unreported usage. LLM_TIMEOUT_MS defaults to 20 seconds in chat and 60 seconds in the benchmark.

## Paired benchmark

Run npm run benchmark to refresh public/benchmark.json. This sends twelve requests with fixed example prompts and saves the report for the next frontend build. The comparison covers two memory, two clarification and two search prompts. Each prompt runs through both strategies with alternating order. Checks are heuristic. An extraction pass does not imply a successful full order. Inspect the actual responses before publishing.

| Strategy | Passed | Tokens | Total wall time | Inference cost |
| --- | --- | --- | --- | --- |
| Routed | 6/6 | 1719 | 4.103 s | $0.00019184 |
| Single | 6/6 | 1742 | 4.146 s | $0.000274964 |

In this sample, routing cost 30.2% less than DeepSeek alone and 93.2% less than the preceding hosted pair ($0.0028278 for the same six prompts). These probes exclude free-form discussions, speech and hosting. Prices and latencies can vary. The calculator uses editable estimates.

Hosted model overrides and the benchmark are restricted to [Qwen4-35B-A3B](https://huggingface.co/Qwen/Qwen4-35B-A3B) (Apache 2.0) and [DeepSeek V4.1 Flash](https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash) (MIT). If a model is unavailable or an override is outside the list, Genie uses local handling. OpenRouter processes inference remotely.

## Speech

The microphone records a single turn of up to 30 seconds. The browser converts it to 16 kHz mono WAV. The server forwards audio to Gnani STT v3 with Indian English selected. The transcript goes through normal chat. Gnani Timbre v2.5 synthesizes the reply and matching dishes using Aarohi by default. Set GNANI_API_KEY and optionally GNANI_VOICE. Spoken answers are limited to the latest server-generated response ID per account. The app stores the latest spoken reply text in account state, never the raw audio. Audio and reply text are processed by Gnani. Final purchase approval always requires the cart UI.

Provider references include [Gnani STT](https://www.gnani.ai/speech-to-text-api), [Gnani TTS](https://www.gnani.ai/text-to-speech-api) and [OpenRouter usage](https://openrouter.ai/support). The live Gnani endpoint returned chunk events with JSON audio payloads and a complete event. Its older sample model was retired.
