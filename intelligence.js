// A bounded, opt-out preference history. One dish gets one vote per order,
// irrespective of quantity. Never infer allergies or dietary requirements.
const horizon = 90 * 86400000;
export const dishName = (name) => name.split(" (")[0];

export function learn(s, order) {
  if (s.learning === false || order.cancelled) return;
  s.learned ??= {};
  const grouped = new Map();
  for (const item of order.items) {
    const key = item.person_id;
    if (key !== "me" && !s.people.some((p) => p.id === key)) continue;
    if (!grouped.has(key)) grouped.set(key, new Set());
    grouped.get(key).add(dishName(item.name));
  }
  for (const [key, names] of grouped) {
    const events = s.learned[key] ?? [];
    const event = {
      order: order.order_id,
      at: order.created,
      names: [...names],
    };
    s.learned[key] = [
      event,
      ...events.filter(
        (e) => e.order !== event.order && e.at > Date.now() - horizon,
      ),
    ].slice(0, 24);
  }
}

export function insights(s) {
  if (!s.learned || s.learning === false) return [];
  const cancelled = new Set(
    s.orders.filter((o) => o.cancelled).map((o) => o.order_id),
  );
  const now = Date.now();
  return Object.entries(s.learned).flatMap(([person_id, events]) => {
    const name =
      person_id === "me"
        ? "You"
        : s.people.find((p) => p.id === person_id)?.name;
    if (!name) return [];
    const recent = events.filter(
      (e) => !cancelled.has(e.order) && e.at > now - horizon,
    );
    const stats = new Map();
    let total = 0;
    for (const e of recent) {
      const weight = 2 ** (-Math.max(0, now - e.at) / (30 * 86400000));
      total += weight;
      for (const dish of e.names) {
        const entry = stats.get(dish) ?? {
          dish,
          count: 0,
          weight: 0,
          last_used: e.at,
        };
        entry.weight += weight;
        entry.count++;
        stats.set(dish, entry);
      }
    }
    return [...stats.values()]
      .filter((x) => x.count >= 2)
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 3)
      .map(({ dish, count, weight, last_used }) => ({
        person_id,
        dish,
        count,
        last_used,
        source: "orders",
        confidence: Number((weight / (1 + total)).toFixed(3)),
        label:
          name +
          " ordered " +
          dish +
          " in " +
          count +
          " of " +
          recent.length +
          " recent orders.",
      }));
  });
}

// Whole-token aliases keep names (e.g. "Raj") separate from food and money.
const lexicon = new Map();
for (const [word, variants] of Object.entries({
  veg: "शाकाहारी शाकाहार वेज shakahari shaakahari",
  nonveg: "मांसाहारी नॉनवेज mansahari",
  jain: "जैन",
  egg: "अंडा अंडे anda ande",
  paneer: "पनीर",
  chicken: "चिकन मुर्गा",
  biryani: "बिरयानी बिरयानीं बिरियानी biriyani biryaniyan",
  dosa: "डोसा दोसा डोसे dosai",
  masala: "मसाला",
  idli: "इडली",
  thali: "थाली",
  chole: "छोले",
  bhature: "भटूरे",
  dal: "दाल",
  rice: "चावल chawal chaawal",
  khichdi: "खिचड़ी खिचडी khichadi",
  pav: "पाव",
  bhaji: "भाजी",
  noodles: "नूडल्स",
  chinese: "चाइनीज़ चाइनीज",
  dessert: "मिठाई मीठा mithai meetha",
  lunch: "दोपहर",
  dinner: "रात",
  breakfast: "नाश्ता नाश्ते nashta naashta",
  food: "खाना खाने khana khaana",
  peanut: "मूंगफली मूँगफली पीनट पीनट्स mungfali moongfali moongphali",
  dairy: "दूध डेयरी doodh dudh",
  soy: "सोया",
  gluten: "ग्लूटेन",
  cashew: "काजू kaju",
  almond: "बादाम badam",
  onion: "प्याज प्याज़ pyaaz pyaz",
  garlic: "लहसुन lehsun lahsun",
  allergy: "एलर्जी",
  without: "बिना bina",
  mom: "माँ मां मम्मी",
  dad: "पापा",
  and: "और aur",
  spicy: "तीखा तीखी मसालेदार स्पाइसी tikha teekha masaledar",
  cheaper: "सस्ता सस्ती sasta sasti",
  fast: "जल्दी jaldi",
  minutes: "मिनट",
  rupees: "रुपए रुपये रुपए रूपये rupaye rupay rupaiye",
  order: "ऑर्डर मंगाओ मंगवा मंगा mangwa mangao manga",
  add: "जोड़ो डालो जोड़",
  first: "पहला पहली pehla pehli",
  second: "दूसरा दूसरी doosra doosri dusra dusri",
  third: "तीसरा teesra",
  cart: "कार्ट",
  show: "दिखाओ dikhao",
  something: "कुछ kuch",
  usual: "हमेशा रोज़ roz",
  repeat: "दोहराओ रिपीट",
  people: "लोगों लोग logon",
  1: "एक ek",
  2: "दो",
  3: "तीन teen",
  4: "चार chaar",
  5: "पाँच पांच paanch",
  6: "छह chhe",
  10: "दस",
  100: "सौ sau",
  30: "तीस tees",
  20: "बीस bees",
  40: "चालीस chalis",
  50: "पचास pachas",
  "": "मुझे चाहिए है हैं का की को खाना। भैया भाई mujhe chahiye bhai bhaiya hai hain",
})) {
  for (const alias of variants.split(" ")) lexicon.set(alias, word);
}

export function language(text) {
  if (/\p{Script=Devanagari}/u.test(text)) return "hi";
  return /\b(mujhe|bhai|chahiye|bina|nahi|nahin|ke liye|ke andar|mangwa|dikhao|sasta|kuch|kar do|jaldi|teekha|tikha|rupaye|shakahari)\b/i.test(
    text,
  )
    ? "hinglish"
    : "en";
}

export function normalizeRequest(text) {
  return text
    .normalize("NFKC")
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 2406))
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .replace(
      /(?:बीस|तीस|चालीस|पचास|\d+) मिनट के अंदर/gu,
      (match) => match.split(" के अंदर")[0],
    )
    .replace(
      /(?:\b(?:do|two)|दो) (?=लोगों|logon|people|plates?\b|(?:dosa|biryani)\b)/giu,
      "2 ",
    )
    .replace(/नॉन[ -]वेज/g, "nonveg")
    .replace(/(?:नहीं|नही|nahi[n]?\b)(?: चाहिए| chahiye)?/gi, " excluded ")
    .replace(
      /(?:के अंदर|से कम|से नीचे|तक|\bke andar\b|\bse kam\b|\btak\b)/gi,
      " within ",
    )
    .replace(/के लिए|\bke liye\b/gi, " targetdiner ")
    .replace(/कम (?:तीखा|मिर्च)|\bkam (?:spicy|mirch|teekha|tikha)\b/gi, "mild")
    .replace(
      /(?:कर दो|करो|कर दे|दे दो|\bkar (?:do|de)\b|\bkaro\b|\bde do\b)/gi,
      " ",
    )
    .replace(
      /(?:पहला|पहली|दूसरा|दूसरी|तीसरा) (?:वाला |वाली )?(?:जोड़|ऐड) दो/g,
      (token) => token.split(" ")[0] + " add",
    )
    .replace(/(?:दो|\bdo\b) (?:सौ|sau)/giu, "200")
    .replace(
      /[\p{L}\p{M}]+/gu,
      (token) => lexicon.get(token.toLowerCase()) ?? token,
    )
    .replace(/।/g, ".")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b([1-9]) 100\b/g, (_, digit) => digit + "00")
    .replace(/(\d+) minutes within\b/gi, "$1 minutes")
    .replace(/₹?\s*(\d+)\s*(?:rupees\s*)?within\b/gi, " under ₹$1")
    .replace(/(\d+) rupees\b/gi, "₹$1")
    .replace(/\b([\p{L}\p{M}]+) targetdiner(?= |$)/giu, "for $1")
    .replace(/\b([a-z]+) excluded\b/gi, "without $1")
    .replace(
      /^(first|second|third)(?: wala| वाली| वाला)? add(?: 2)?[.! ]*$/i,
      "add $1",
    )
    .replace(/\bquantity do\b/gi, "quantity 2")
    .replace(/^(?:quantity|ise|इसे) (?:do|2)\b/i, "make it two")
    .replace(/\s+/g, " ")
    .trim();
}

// Localize the common ordering turns. Keep unsupported replies (including
// any safety and checkout notices) intact instead of guessing a translation.
export function localize(s, response, locale) {
  if (locale === "en") return;
  const hi = locale === "hi";
  const first = response.items?.[0];
  if (first) {
    const who = s.people.find((p) => p.id === first.person_id)?.name;
    const person = who ? who + (hi ? " के लिए " : " ke liye ") : "";
    const caution = response.reply.includes("Cross-contact");
    response.reply = hi
      ? person +
        s.profile.city +
        " में ये विकल्प मिले।" +
        (first.quantity > 1
          ? " " + first.quantity + " सर्विंग, दाम प्रति सर्विंग।"
          : "") +
        (caution
          ? " मेन्यू पर लिखे एलर्जेन जाँचे हैं। रसोई में दूसरी चीज़ों से संपर्क की जानकारी नहीं है।"
          : "")
      : person +
        s.profile.city +
        " mein ye options mile." +
        (first.quantity > 1
          ? " " + first.quantity + " portions, price per portion."
          : "") +
        (caution
          ? " Menu ke listed allergens check kiye hain. Cross-contact verify nahi hua."
          : "");
  } else if (response.reply.startsWith("I couldn’t find a match")) {
    response.reply = hi
      ? "इन शर्तों के साथ कोई डिश नहीं मिली। दूसरी डिश देखें?"
      : "In sharton par koi dish nahi mili. Doosri dish dekhein?";
    if (s.lastSearch?.quantity > 1)
      response.reply += hi
        ? " ₹2,000 से ऊपर दोबारा पुष्टि चाहिए।"
        : " ₹2,000 se upar pehle dobara confirm karein.";
  } else if (response.reply.startsWith("I can’t verify")) {
    response.reply = hi
      ? "मेन्यू से इस शर्त की पुष्टि नहीं हो सकती। ऑर्डर करने से पहले रेस्तराँ से पूछें।"
      : "Menu se ye restriction verify nahi ho sakti. Order se pehle restaurant se poochhein.";
  } else if (response.trace?.includes("add_to_cart")) {
    const total = response.reply.match(/₹\d+/)?.[0];
    const over = response.reply.includes("exceeds");
    response.reply = hi
      ? "कार्ट में जोड़ दिया। कुल " +
        total +
        "।" +
        (over ? " यह बजट से ज़्यादा है।" : "") +
        " पुष्टि के लिए Review order चुनें।"
      : "Cart mein add kar diya. Total " +
        total +
        "." +
        (over ? " Budget se zyada hai." : "") +
        " Confirm karne ke liye Review order chunein.";
  } else if (response.reply.startsWith("Which dish should I")) {
    response.reply = hi ? "किस डिश को बदलना है?" : "Kaunsi dish badalni hai?";
  }
}
