# Twiggy Genie

Twiggy Genie helps people choose meals, plan group orders and review a simulated checkout using the Twiggy v1 catalogue.

[Open the live demo](https://twiggy-genie-eight-nu.vercel.app) · [Architecture and API reference](ARCHITECTURE.md) · [Model configuration](MODELS.md)

## Test access and logins

- **Guest demo** — Open the live demo in a private window. A fresh Bengaluru guest session starts automatically. No email, password or shared test account is required.
- **Quick walkthrough** — Select **Plan a party**, enter 10 guests, Chinese food and ₹4,000, then include dessert. Select **Plan my party** and check the total and quantities. **Add basket** opens the cart for review. You can stop there without placing an order.
- **Returning user** — Open the city button, choose **Create account** and enter a unique test email and a disposable password of 8–256 characters. This upgrades the guest session. Sign out, then use **Sign in** with those credentials to check persistence.
- **API evaluation** — Use the [evaluation token instructions](#mcp) for an isolated account. Keep the returned token private.

## Local setup

Use Node.js 22.23 or later with built-in SQLite and npm. Run these commands from a fresh checkout.

```sh
npm ci
cp .env.example .env
npm run build
npm start
```

The [environment template](.env.example) leaves both API keys empty. Local rules, catalogue search, planning and simulated checkout work without provider credentials. For hosted chat, set `OPENROUTER_API_KEY` in `.env`. For voice, set `GNANI_API_KEY`. Restart the server after changes. Keep keys on the server and out of Git.

Open http://127.0.0.1:3000. For live frontend changes also run `npm run dev`. Keep the same browser origin for guest sessions. The app starts as a guest in Bengaluru. Use **My preferences** to set your name, city, address, diet, budget and allergens. Creating an account upgrades the guest session. Signing into another account switches away from the guest.

Try these messages one at a time.

- My friend Priya is vegetarian and loves dosa
- She is allergic to peanuts
- What does Priya like?
- Find lunch for Priya
- Add the first one
- Make it two

Use **My people** to correct or delete a memory. Review the cart and confirm explicitly. This is a simulator. Orders progress every 30 seconds and cancellation is available before preparation. Orders stream updates over an authenticated connection and refresh on reconnect. Estimates use the configured city centre unless coordinates are provided through the profile API. The catalogue lists allergens, without cross-contact information.

## Feature status

| Feature | Status | What to expect |
| --- | --- | --- |
| Search and chat | Available | Filter 3,000 dishes across 120 restaurants in six cities. Common Hindi and Hinglish ordering phrases are supported. |
| Profiles and saved people | Available | Edit diets, allergens and preferences. Learning from repeat orders can be disabled. |
| Meal planner | Available | Compare baskets for up to 12 named diners with individual limits. |
| Party Mode | Available | Plan for 2–99 people under one food budget with shared restrictions and optional dessert. |
| Cart and ordering | Simulated | Review, confirm, track, cancel eligible orders and reorder. No payments or real deliveries. |
| Hosted reasoning and English voice | Provider-dependent | OpenRouter handles selected chat tasks. Gnani handles speech. Availability depends on keys and quotas. |
| Reminders | In-app only | Weekly prompts use India time. No background notifications or automatic orders. |
| HTTP and MCP | Available | Both interfaces expose the [same nine commerce actions](ARCHITECTURE.md#http-and-mcp-reference). |

## Order optimization

Open your profile from the city button to change **Order optimization**. It starts on. Try adding a chocolate brownie in Bengaluru, then ask for gulab jamun. When a close match comes from a restaurant already in your cart, Genie can move it up and explain why. Ask for the cheapest or fastest option to prioritize that instead. Turning the setting off also removes the **Fewest restaurants** comparison from new meal plans.

The simulator counts distinct restaurants. Actual deliveries and fees can vary.

## Party mode

Choose **Plan a party** on the home screen, open **Party mode** in the sidebar, or type “Plan a party”. Count everyone eating, including yourself (2–99). Enter a total food budget in rupees. Add favourite dishes or cuisines, select shared diet, spice and allergen limits, and optionally include dessert. The host’s saved restrictions apply to every dish. Use **Meal planner** when diners need separate restrictions.

Review quantities, estimated arrival, serving guidance and cost per person. Each catalogue item counts as one portion. Prices exclude fees. Adding the menu replaces any current basket and checkout still needs confirmation.

## Planning a meal

1. Save Priya in **My people** and try “Dinner for me and Priya under ₹500 in 40 minutes”. Open **Meal planner** from the response or sidebar. Set portions, extra exclusions and optional dessert. Compare the best match, lowest price, fastest delivery and fewest restaurants. Identical plans share one card.
2. Review the proposed diners and restrictions. Adding a basket replaces the current one. Use **Swap dish** to see alternatives and the new total. Review the cart and explicitly confirm checkout.
3. Try “Bhai ₹300 ke andar spicy veg bina peanuts” or “₹३०० के अंदर शाकाहारी खाना बिना मूंगफली”. Ask “make it cheaper” or expand **Why this dish?**. Hindi and Hinglish support covers common ordering expressions. The microphone remains configured for English.
4. **My assistant** shows preferences learned from repeat simulated orders. Learning is on by default. Turning it off clears the learned records. Choose an optional weekly reminder in India time. Suggestions appear inside the app for 90 minutes and never place an order.
5. **Agent activity** shows recent account traces and the latest offline evaluation report. The existing **AI costs** view shows the separate model benchmark.

## AI usage log

### Development assistance

This log summarizes AI-assisted work on the submission. The Git history was initialized after the initial implementation, so the import commits describe components rather than the original development timeline.

| Work | AI assistance | Verification |
| --- | --- | --- |
| Party Mode | OpenAI Codex helped implement the shared menu planner, React form, budget checks and tests. | Unit tests cover guest counts, dietary limits and minimum cost. Mobile Chrome exercised editing and cart review. |
| Deployment and repository setup | Codex deployed the API and frontend, organized the initial commits and checked for exposed keys. | The live guest walkthrough produced 20 portions for 10 people at ₹3,914 and reached cart review. |
| Submission documentation | Codex reviewed the repository and drafted setup, feature status, architecture and interface notes. | Routes and tool names were checked against the implementation. |

### Runtime AI and evidence

**Agent activity** shows recent steps, timing and request outcomes for the current account. **AI costs** shows model usage and estimated charges where pricing is available. The server validates dish IDs, prices and restrictions and requires a checkout preview. Party Mode computes quantities from catalogue data without a model call.

The [offline evaluation report](public/evaluation.json) records 277 passing checks out of 277 with inference disabled. The [paired model benchmark](public/benchmark.json) measures a separate set of hosted requests. See [model routing and costs](MODELS.md) for provider inputs, pricing assumptions and limits.

## Model setup and evidence

See [MODELS.md](MODELS.md) for OpenRouter, Gnani, optional offline inference and pricing. Tap the microphone, speak in English and tap stop to submit. Use the X to discard a recording. Simple actions bypass inference. Open **AI costs** for recent account activity and a comparison based on six fixed, paired model probes. Benchmark data is independent of your account. Editable projected prices are hypothetical. Run `npm run benchmark` then rebuild to refresh the comparison. Run only against a provider you intend to use, since the benchmark sends 12 inference requests.

## MCP

Get a fresh isolated evaluation account.

```sh
curl -s http://127.0.0.1:3000/api/eval/token -H 'Content-Type: application/json' -d '{"city":"Bengaluru","diet":"veg","allergens":["peanut"],"budget":500}'
```

Connect a Streamable HTTP client to `http://127.0.0.1:3000/mcp` with `Authorization: Bearer <token>`. The same test bearer can access the corresponding HTTP endpoints. POST JSON to `/api/<tool_name>`. There are eight required tools plus update_cart. Search and menu results exclude unavailable and incompatible items. Always present the returned preview and obtain user approval before calling place_order. External clients must collect actual consent. For retry-safe checkout, pass the same optional `idempotency_key` and `confirmation_id` on every retry of a single placement.

## Verification

- `LLM_DISABLED=1 npm test` runs the unit, API and MCP tests with inference disabled.
- `npm run evaluate` starts a disposable loopback API, runs all 40 competition cases and generated scenarios, writes `public/evaluation.json` and exits with a failure code if any check fails. Run before building to include the latest report.
- `npm run build && npm run smoke:features` checks group planning through cancellation, reminders, privacy controls and evaluation in local mobile-sized Chrome with a disposable server.
- `node smoke.mjs` runs a local Chrome smoke test against the running app and creates one guest with a simulated order.
- [Architecture](ARCHITECTURE.md) covers the design and current limits.

## Live deployment

- [Frontend](https://twiggy-genie-eight-nu.vercel.app) on Vercel
- [Health check](https://twiggy-api-production-013a77c9.up.railway.app/health) and [MCP](https://twiggy-api-production-013a77c9.up.railway.app/mcp) on Railway
- [Railway project](https://railway.com/project/a0647d28-e133-4674-8f5e-fbe07c01a863)

Vercel serves the compiled dist folder. The external rewrite in vercel.json proxies API requests to Railway. Railway runs the Dockerfile with HOST=0.0.0.0, PORT=8080, TWIGGY_DB=/data/twiggy.db, LLM_PROVIDER=openrouter and the two provider secrets. Keep one replica and the persistent /data volume. Set provider credentials only on Railway. Use npm run deploy:web for an intentional production redeploy from the linked Vercel account. For the backend, verify the linked project with npx @railway/cli status before running npx @railway/cli up --service twiggy-api. Deployments are manual.

The demo limits provider-related endpoints to 1,000 requests per 24-hour process window by default. DAILY_DEMO_LIMIT overrides that value. This counter resets on restart and is not a billing cap. Monitor provider spend. Guest accounts and the evaluation endpoint are public. Avoid sensitive information in this demo. The offline evaluation covers the supplied intents. Hosted inference, third-party delivery and production load require separate validation.

Run APP_URL=https://twiggy-genie-eight-nu.vercel.app npm run smoke to exercise the deployed UI. The optional voice test takes a WAV fixture saying “Find a dosa for lunch” via VOICE_FIXTURE and uses Chrome's synthetic microphone. It makes live Gnani requests.
