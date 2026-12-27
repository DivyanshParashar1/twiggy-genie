# Architecture

React and Vite render chat, people, catalogue, checkout, tracking and cost views. Express serves the build and two authenticated interfaces. The browser posts to JSON routes. External clients use the MCP SDK over stateless Streamable HTTP. Both dispatch to the same validated functions in commerce.js. The web agent calls them in process without an MCP network round trip.

## System overview

```mermaid
flowchart LR
  Browser[Guest or signed-in browser] --> Web[React on Vercel]
  Web -->|/api proxy| API[Express on Railway]
  Client[External MCP client] -->|POST /mcp| MCP[MCP transport on Railway]
  MCP --> Commerce[Validated commerce actions]
  API --> Commerce
  API --> Planner[Meal and party planner]
  Planner --> Commerce
  API --> Chat[Chat router]
  Chat --> Commerce
  Chat -->|Selected tasks| Models[OpenRouter or local Ollama]
  API -->|Speech| Voice[Gnani]
  Commerce --> Menu[Read-only catalogue]
  API --> DB[(SQLite on persistent volume)]
  MCP --> DB
```

## Data model

The first three entities are SQLite tables. The last two are read-only JSON collections. The session foreign key is declared in SQLite. The application associates traces with accounts by user ID.

```mermaid
erDiagram
  users ||--o{ sessions : authenticates
  users ||--o{ traces : generates
  restaurants ||--o{ dishes : offers
  users {
    INTEGER id PK
    TEXT email UK
    TEXT salt
    BLOB password
    TEXT data
    INTEGER version
  }
  sessions {
    TEXT hash PK
    INTEGER uid FK
    INTEGER expires
  }
  traces {
    INTEGER id PK
    INTEGER uid
    TEXT data
  }
  restaurants {
    string id PK
    string city
    string cuisine
    boolean is_open
  }
  dishes {
    string id PK
    string restaurant_id FK
    string name
    int price
    string veg_type
    int spice_level
  }
```

The catalogue diagram shows selected fields. Each dish also carries listed allergens and a Jain compatibility flag. The following objects live inside `users.data`.

| Object | Relationships and lifecycle |
| --- | --- |
| Profile and people | The owner uses `me`. Each saved person has a UUID and separate dietary preferences. |
| Cart and constraints | Each line links a `person_id` and catalogue `dish_id` to a quantity. Basket limits apply across lines. |
| Planning and preview | A proposed plan has a short-lived `plan_id`. Applying it replaces the cart. A separate checkout preview supplies the `confirmation_id`. |
| Orders and receipts | Orders retain item snapshots. Retry receipts associate an idempotency key with the original checkout. |
| Learning and conversation | Recent suggestions, preferences and dialogue context support follow-up requests within the account. |

## State and trust

SQLite stores one versioned JSON aggregate per account and hashes opaque bearer tokens in a separate sessions table. Passwords use salted scrypt. Each write compares the original revision, preventing a delayed model result from overwriting another cart change. The local default is twiggy.db. Railway runs the same server on a single replica with a persistent /data volume. The frontend is deployed separately on Vercel. Use TWIGGY_DB to change the path. Account state includes a primary profile, a collection of people keyed by UUID, a shared cart, preview, orders, conversational references and usage records. The server retains conversational references and the latest spoken reply text. When learning is enabled it also stores up to three short meal discussion exchanges per active selection. Changing the recommendations or resetting the chat clears those exchanges. Saved people are private to the account.

Each cart line references one diner and dish. An omitted diner targets the owner. Dietary checks use that diner's profile. A saved friend can have a different diet from the account holder. The owner's budget and delivery city apply to the entire order. Changes to people or profile invalidate previews and remove newly incompatible items. Order snapshots keep historical item and diner names even after a person is forgotten.

Restaurant and dish JSON are read at startup. Restaurant descriptions are excluded from tool results. ETA is dish preparation plus estimated travel at 20 km/h using approximate straight-line distance. The simulator uses the longest line ETA across the basket and sums menu prices, with no fees. The is_open flag is authoritative.

## Order optimization

The account profile stores `order_optimization`, defaulting to true for new and existing users. Explore groups eligible restaurants already in the shared cart first. Chat restores catalogue order for ties, then adds 0.5 to the normal recommendation score for eligible dishes from those restaurants before deduplicating by dish name. Explicit price, speed, restaurant and usual-order requests bypass the bonus. If only one distinct dish would appear and the bonus changes the winner, chat also shows the original winner for comparison.

Meal plans replace the basket on acceptance. The planner searches sets of eligible restaurants in increasing size up to the count in the best match. It skips sets that cannot fit all portions within budget and breaks ties by preference score, then price. Identical plans share a card. This measures restaurant count only. The simulator has no dispatch or fee model.

## Conversation continuity

Each account has one active conversation. The web app starts a fresh conversation on reload, sign-in, account creation, profile save and New chat. Text and voice requests include the active chat ID so a stale tab cannot continue another conversation. Ordinary searches ignore learned order preferences. Requests for a usual meal or a repeat order can use history. The server stores explicit diet and allergen exclusions separately by diner in chatLimits. New chat clears these temporary preferences and item references. Saved profile restrictions and any limits already attached to a nonempty basket still apply. A newly stated exclusion invalidates the preview, removes incompatible items for that diner and leaves other diners’ choices alone.

The dialogue handler resolves references to suggested dishes using catalogue IDs. Asking about dairy leaves preferences unchanged. A follow-up such as “What about the second one?” reuses the previous allergen topic. A missing label is not proof that a dish is free of an ingredient or cross-contact. The system retains structured context rather than an unrestricted transcript.

## Agent execution

chat.js routes cart actions, recall and straightforward searches through local rules. Complex turns can invoke one task-specific agent through OpenRouter. Qwen4-35B-A3B handles extraction of personal preferences and short clarifications. DeepSeek V4.1 Flash handles meal search and discussion. Discussion receives visible dish details and recent exchanges for that diner. It can focus a dish by number for a subsequent explicit cart command, and has no commerce tools. Voice turns use authenticated Gnani transcription and synthesis on either side of the same chat flow. See MODELS.md for schemas and rate configuration. Model results are advisory. Search ranks matching food using stated preferences, rating, price and ETA. Dietary and declared allergen checks run again at cart and checkout. The server creates a five-minute preview per account. Checkout verifies its ID and contents, checks budget and high-value flags, consumes the preview and writes the order in the same revision update. Clients are responsible for obtaining consent. The web UI requires a second click above ₹2,000.

## Planning and recommendation pipeline

The orchestrator runs inside the Express backend. It uses specialist functions with bounded inputs for memory, discovery, budget optimization, validation and recovery. There is no remote model dependency for group planning. Chat and the structured planner share the same catalogue and policy checks.

```mermaid
flowchart LR
  A[Chat or voice] --> N[Normalize language]
  N --> G[Resolve diners]
  F[Planner form] --> P[Parse request]
  G --> P
  G --> S[Single diner search]
  P --> M[Retrieve preferences]
  M --> D[Discover compatible dishes]
  D --> B[Optimize complete baskets]
  B --> V[Validate prices and limits]
  V --> R[Review plans]
  R --> C[Cart]
  S --> C
  C --> H[Checkout approval]
  H --> O[Versioned order write]
  O --> T[Authenticated updates]
```

- `planner.js` accepts 1–12 unique diners and 1–20 portions per diner. Each portion has one savoury choice and optionally a dessert. The restaurant cuisine tag identifies dessert menus. Unknown people and unsupported restrictions can require clarification. Recognized group allergen exclusions are applied conservatively across diners. Check the form before adding.
- The best-match strategy solves a multiple-choice knapsack with a frontier of cost and score. The cheapest strategy minimizes line costs. The fastest strategy searches for the earliest feasible deadline, then maximizes match score within it. All three share the same hard limits. An infeasible plan returns an explanation without mutating the basket.
- `intelligence.js` normalizes common Hindi and Hinglish expressions. Each distinct dish earns one observation per placed order per diner. The ranking uses at most 24 observations of orders per diner within 90 days, a 30-day half-life, at least two matching orders and up to three favourites. Cancelled orders are excluded. Disabling learning clears these derived records. Order snapshots remain separate.
- Single-diner suggestions carry a server-issued reference. Comparisons and detail replies reuse the same reference and display matching dish cards. A new search invalidates previous add buttons. Cart edits intersect meal restrictions and preserve them across a new chat. A fresh plan intentionally replaces the meal. The catalogue only supports declared allergens and diet tags.

## Party Mode

The home tile and sidebar open the planner drawer. The form sends an authenticated `POST /api/plan` request. For example, this request asks for ten vegetarian savoury portions and ten desserts.

```json
{
  "mode": "party",
  "guests": 10,
  "max_total": 4000,
  "likes": "Chinese",
  "diet": "veg",
  "exclude": ["peanut"],
  "max_spice": 3,
  "dessert": true
}
```

1. Validate the headcount (2–99) and total food budget in rupees. Optional preferences apply to everyone. All lines use the owner as the diner, so saved restrictions still apply. Individual guest profiles are unnecessary.
2. Filter available dishes and split them by course. Reserve the cheapest complete menu for the whole group. If a course has no eligible dishes or the budget falls short, return an explanation and leave the cart untouched.
3. Allocate portions across up to four savoury batches and two dessert batches. Spend the remaining budget on choices ranked by preference matches and ratings. Penalize repeated dishes and optionally favor restaurants already selected for this menu.
4. Merge duplicate dish IDs and revalidate the resulting basket. Show unmatched favourites, quantities, cost per guest and estimated arrival. Only explicit acceptance applies the plan. Checkout still requires separate confirmation.

## Checkout and recovery

The planning HTTP actions are separate from the nine existing MCP tools. For named diners, POST `/api/plan` takes `diners`, `max_total`, optional `max_eta` in minutes and `dessert`. POST `/api/apply_plan` accepts only a server-issued plan ID for the current account. Plans expire after five minutes. Substitutions and closed-restaurant recovery use the same acceptance path. A changed cart invalidates the checkout preview. Repeat orders rebuild lines at current prices and require fresh approval.

The web client sends the preview ID as its checkout retry key. The account revision update persists the order, cart reset, learning event and receipt together. Up to 100 recent receipts allow same-key retries to retrieve the existing order. A different confirmation cannot reuse a retained key. Without a key the consumed preview is rejected. A failed browser request retries placement once and checks order history if the result is uncertain. A stale basket blocks checkout. Recovery proposes the cheapest compatible replacements for failed lines while preserving viable ones, then rechecks the complete basket. If that fails the user can replan.

## Live updates and diagnostics

GET `/api/events` uses bearer-authenticated fetch streaming. It rechecks the account every three seconds and emits changed timelines for the latest 30 orders plus the current reminder. The stream limit is five connections per account. The browser refreshes state and reconnects on failure. The two-minute simulated timeline uses 30-second transitions and is distinct from the menu ETA. Reminders use a weekly schedule in IST, with one dismissible 90-minute window. No background push or automatic orders are enabled.

`telemetry.js` retains 60 recent action traces per account in SQLite. These store step labels, timing, request status and available model usage. They exclude transcripts, credentials and model reasoning. Trace writes are independent of checkout. The evaluation tab reads a build-time report from `evaluate.js` using isolated accounts and disabled inference. Request success and task success are separate metrics.

## Engineering trade-offs

| Decision | Benefit | Cost or limit |
| --- | --- | --- |
| Store account state as one versioned SQLite record | Commit the order, cart reset and receipt together. Detect stale writes. | Concurrent changes can conflict even across different account features. A single persistent replica limits scaling. |
| Use local rules for routine actions and models for selected language tasks | Common requests can run without provider calls. Server checks remain consistent. | Rules cover a limited vocabulary. Hosted requests add latency, cost and data sharing. |
| Use exact budget optimization for named diners and a greedy allocation for parties | Named diners can have separate restrictions. Headcount planning avoids creating dozens of profiles. | Party choices share one set of restrictions and may miss a better overall mix. Use the meal planner for different diets. |
| Use catalogue labels and estimated travel time | Results are reproducible against the supplied data. | Cross-contact, live stock, delivery fees and actual courier conditions are unknown. |
| Stream simulated order changes over authenticated HTTP | Clients can reconnect and refresh without a separate messaging service. | Periodic reads add database load and the timeline represents simulated progress. |

## Operating boundaries

The deployment still requires a single backend replica with persistent SQLite storage. Guest creation and evaluation sessions remain public demo features. The simulator has no payment provider, courier feed, cross-contact data or external notification service. Before processing real orders, provide identity and retention controls, a transactional provider integration with reconciliation, durable provider event ingestion and load testing. Verify proxy streaming and hosted inference in the target environment.

## HTTP and MCP reference

Use the [Railway API](https://twiggy-api-production-013a77c9.up.railway.app) directly for `/health` and `/mcp`. The Vercel frontend proxies `/api/*`. For local development the Express base URL is `http://127.0.0.1:3000`.

### Commerce actions

Send JSON to the HTTP route or invoke the exact tool name over Streamable HTTP at `POST /mcp`. Both require `Authorization: Bearer <token>`. HTTP responses include the action output in `result`. MCP returns it in `structuredContent`. See [input schemas](commerce.js) and [tool registration and output schemas](server.js).

| MCP tool | HTTP route | Input |
| --- | --- | --- |
| `search_restaurants` | `POST /api/search_restaurants` | Optional filters such as `query`, `cuisine`, `person_id`, `max_price` and `max_eta` |
| `get_menu` | `POST /api/get_menu` | `restaurant_id` and optional filters |
| `add_to_cart` | `POST /api/add_to_cart` | `dish_id`, optional `person_id` and `quantity` (defaults to 1) |
| `view_cart` | `POST /api/view_cart` | `{}` |
| `preview_order` | `POST /api/preview_order` | `{}` returns a preview for user review |
| `place_order` | `POST /api/place_order` | `confirmation_id` after consent, optional `idempotency_key`, and `confirm_high_value` or `confirm_budget` when applicable |
| `track_order` | `POST /api/track_order` | `order_id` |
| `cancel_order` | `POST /api/cancel_order` | `order_id` |
| `update_cart` | `POST /api/update_cart` | Additional action taking `dish_id`, optional `person_id` and absolute `quantity` (0 removes the line) |

### HTTP-only routes

The health check, evaluation token, guest and login endpoints are public. Signup accepts an existing guest token to preserve that session’s data. All remaining routes require a bearer token.

| Purpose | Method | Routes |
| --- | --- | --- |
| Health | GET | `/health` |
| Isolated evaluation account | POST | `/api/eval/token` |
| Account access | POST | `/api/guest`, `/api/signup`, `/api/login`, `/api/logout` |
| Session and chat | POST | `/api/state`, `/api/chat`, `/api/new_chat` |
| Preferences and people | POST | `/api/profile`, `/api/person`, `/api/forget`, `/api/learning` |
| Planning and cart management | POST | `/api/plan`, `/api/apply_plan`, `/api/alternatives`, `/api/recover`, `/api/repeat`, `/api/clear_cart` |
| Reminders | POST | `/api/reminder`, `/api/dismiss` |
| Order and reminder stream | GET | `/api/events` |
| Voice availability | GET | `/api/voice/status` |
| Speech processing | POST | `/api/voice/transcribe`, `/api/voice/speak` |

See the [README](README.md#mcp) for an evaluation token example. Run `node --test server.test.js` to exercise the API and MCP client against a disposable server.
