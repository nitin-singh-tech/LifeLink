/* =====================================================================
   LifeLink voice assistant: add-on for the chat assistant

   HOW TO USE
   1. Put this file in the same folder as lifelink1.html.
   2. In lifelink1.html add ONE line right after the main </script>,
      just before </body>:

          <script src="lifelink-voice.js"></script>

   WHAT IT DOES
   - Adds a language picker, a mic button and a "read replies aloud" switch.
   - The user speaks (or types) in their language. The reply comes back in
     the same language, as text and (for spoken questions) as speech.

   HOW IT WORKS
   speech -> text (browser)  ->  translate to English  ->  your existing
   chatReply()  ->  translate the answer back  ->  show it + read it aloud

   Your existing chat code is NOT changed. This file only adds to it.
   ===================================================================== */
(() => {
  "use strict";

  /* ---------- 1. LANGUAGES ----------
     code   = translation code
     stt    = language for speech recognition and for the reading voice
     script = writing system (used to detect what language was typed)
     To add a language, add one line here. */
  const LANGS = [
    { code: "en", name: "English",   native: "English",    stt: "en-IN", script: "Latin" },
    { code: "hi", name: "Hindi",     native: "हिन्दी",      stt: "hi-IN", script: "Devanagari" },
    { code: "bn", name: "Bengali",   native: "বাংলা",       stt: "bn-IN", script: "Bengali" },
    { code: "mr", name: "Marathi",   native: "मराठी",       stt: "mr-IN", script: "Devanagari" },
    { code: "te", name: "Telugu",    native: "తెలుగు",      stt: "te-IN", script: "Telugu" },
    { code: "ta", name: "Tamil",     native: "தமிழ்",       stt: "ta-IN", script: "Tamil" },
    { code: "gu", name: "Gujarati",  native: "ગુજરાતી",     stt: "gu-IN", script: "Gujarati" },
    { code: "ur", name: "Urdu",      native: "اردو",        stt: "ur-IN", script: "Arabic" },
    { code: "kn", name: "Kannada",   native: "ಕನ್ನಡ",       stt: "kn-IN", script: "Kannada" },
    { code: "ml", name: "Malayalam", native: "മലയാളം",     stt: "ml-IN", script: "Malayalam" },
    { code: "pa", name: "Punjabi",   native: "ਪੰਜਾਬੀ",      stt: "pa-IN", script: "Gurmukhi" },
    { code: "or", name: "Odia",      native: "ଓଡ଼ିଆ",       stt: "or-IN", script: "Odia" },
    { code: "as", name: "Assamese",  native: "অসমীয়া",     stt: "as-IN", script: "Bengali" }
  ];
  const byCode = c => LANGS.find(l => l.code === c) || LANGS[0];

  /* ---------- 2. WHICH LANGUAGE DID THE USER TYPE? ---------- */
  const RANGES = {
    Devanagari: /[\u0900-\u097F]/g, Bengali:   /[\u0980-\u09FF]/g, Gurmukhi:  /[\u0A00-\u0A7F]/g,
    Gujarati:   /[\u0A80-\u0AFF]/g, Odia:      /[\u0B00-\u0B7F]/g, Tamil:     /[\u0B80-\u0BFF]/g,
    Telugu:     /[\u0C00-\u0C7F]/g, Kannada:   /[\u0C80-\u0CFF]/g, Malayalam: /[\u0D00-\u0D7F]/g,
    Arabic:     /[\u0600-\u06FF\u0750-\u077F]/g, Latin: /[A-Za-z]/g
  };
  const DEFAULT_FOR_SCRIPT = { Devanagari: "hi", Bengali: "bn", Gurmukhi: "pa", Gujarati: "gu", Odia: "or",
                               Tamil: "ta", Telugu: "te", Kannada: "kn", Malayalam: "ml", Arabic: "ur", Latin: "en" };

  function scriptOf(text) {
    let best = null, most = 0;
    for (const [name, re] of Object.entries(RANGES)) {
      const n = (String(text).match(re) || []).length;
      if (n > most) { most = n; best = name; }
    }
    return best;
  }

  // Spoken questions use the language picked in the dropdown.
  // Typed questions follow the writing system: Hindi letters -> Hindi, Latin letters -> English.
  function pickLang(text, selected, viaVoice) {
    if (viaVoice) return selected;
    const sc = scriptOf(text);
    if (!sc) return selected;
    if (byCode(selected).script === sc) return selected;
    return DEFAULT_FOR_SCRIPT[sc];
  }

  /* Speech engines write "B positive", "बी प्लस", "O negative" ... turn these into "B+", "O-"
     so the existing blood-group search understands them. */
  function normBlood(s) {
    return String(s)
      .replace(/\ba\s+b\b(?=\s*-?\s*(?:plus|positive|pos|minus|negative|neg)\b)/gi, "AB")
      .replace(/\b(ab|a|b|o|oh)\s*-?\s*(?:plus|positive|pos)\b/gi, (m, g) => (/^oh$/i.test(g) ? "O" : g.toUpperCase()) + "+")
      .replace(/\b(ab|a|b|o|oh)\s*-?\s*(?:minus|negative|neg)\b/gi, (m, g) => (/^oh$/i.test(g) ? "O" : g.toUpperCase()) + "-");
  }

  /* ---------- 3. TRANSLATION ----------
     Two free services are tried in order. Neither needs an API key.
       1. Google Translate web endpoint (unofficial, can change or rate-limit)
       2. MyMemory (official free tier, about 5,000 characters per day)
     Later you can replace viaGoogle() with the official Google Cloud Translation API. */
  const CFG = { myMemoryEmail: "" };   // optional: a real email here raises the MyMemory daily limit
  const cache = new Map();             // kept in memory only (nothing is saved on disk)

  const pieces = t => t.match(/[^.!?\u0964\n]+[.!?\u0964]*\s*|\n+|[.!?\u0964]+\s*/g) || [t];
  function chunk(text, max) {
    const out = [];
    let cur = "";
    for (const p of pieces(text)) {
      if (cur && (cur + p).length > max) { out.push(cur); cur = ""; }
      if (p.length > max) { for (let i = 0; i < p.length; i += max) out.push(p.slice(i, i + max)); }
      else cur += p;
    }
    if (cur) out.push(cur);
    return out;
  }

  async function viaGoogle(text, from, to) {
    const url = "https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&sl=" + from + "&tl=" + to + "&q=" + encodeURIComponent(text);
    const r = await fetch(url);
    if (!r.ok) throw new Error("google " + r.status);
    const j = await r.json();
    return j[0].map(p => p[0]).join("");
  }

  async function viaMyMemory(text, from, to) {
    const out = [];
    for (const part of chunk(text, 450)) {
      const url = "https://api.mymemory.translated.net/get?q=" + encodeURIComponent(part) + "&langpair=" + from + "|" + to +
                  (CFG.myMemoryEmail ? "&de=" + encodeURIComponent(CFG.myMemoryEmail) : "");
      const r = await fetch(url);
      if (!r.ok) throw new Error("mymemory " + r.status);
      const j = await r.json();
      const s = j && j.responseData && j.responseData.translatedText;
      if (!s || /MYMEMORY WARNING/i.test(s) || +j.responseStatus !== 200) throw new Error("mymemory refused");
      out.push(s);
    }
    return out.join(" ");
  }

  async function translate(text, from, to) {
    text = String(text);
    if (!text.trim() || from === to) return text;
    const key = from + ">" + to + "|" + text;
    if (cache.has(key)) return cache.get(key);
    let out;
    try { out = (await Promise.all(chunk(text, 1400).map(c => viaGoogle(c, from, to)))).join(""); }
    catch (e) { out = await viaMyMemory(text, from, to); }
    cache.set(key, out);
    return out;
  }

  // Translate a list of short texts with as few requests as possible.
  // They are joined with line breaks and split again; if the count does not match, one by one.
  async function translateMany(list, from, to) {
    if (!list.length || from === to) return list.slice();
    const out = new Array(list.length);
    let i = 0;
    while (i < list.length) {
      let j = i, len = 0;
      while (j < list.length && (j === i || len + list[j].length + 1 < 1400)) { len += list[j].length + 1; j++; }
      const group = list.slice(i, j);
      const parts = (await translate(group.join("\n"), from, to)).trim().split("\n").map(s => s.trim());
      if (parts.length === group.length) group.forEach((g, k) => { out[i + k] = parts[k] || g; });
      else for (let k = 0; k < group.length; k++) out[i + k] = await translate(group[k], from, to).catch(() => group[k]);
      i = j;
    }
    return out;
  }

  // Translate only the words of an HTML answer. Tags and links stay as they are.
  async function translateHtml(html, to) {
    const box = document.createElement("div");
    box.innerHTML = html;
    const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    const nodes = [], texts = [];
    for (let n; (n = walker.nextNode());) {
      const s = n.nodeValue;
      if (/[A-Za-z]{2,}/.test(s) && !/^\s*[A-Za-z]{1,2}[+\-\u2212]\s*$/.test(s)) {   // skip blood groups like B+ or AB-
        nodes.push(n);
        texts.push(s.replace(/\s+/g, " ").trim());
      }
    }
    const done = await translateMany(texts, "en", to);
    nodes.forEach((n, i) => {
      const lead = /^\s/.test(n.nodeValue) ? " " : "", trail = /\s$/.test(n.nodeValue) ? " " : "";
      n.nodeValue = lead + done[i] + trail;
    });
    return box.innerHTML;
  }

  /* ---------- 4. TEXTS SHOWN BY THE ASSISTANT (English here, translated on the fly) ---------- */
  const UI = {
    subtitle:   "Ask by typing or speaking, in your language",
    placeholder:"Type or tap the mic to speak…",
    send:       "Send",
    readAloud:  "Read replies aloud",
    mic:        "Speak your question",
    listen:     "Listen to this reply",
    greeting:   "Hi! I am the LifeLink assistant. Type or speak in your language. I can show how to use the website and tell you which donors are available for a blood group. What do you need?",
    langSet:    "Okay! I will listen and reply in this language.",
    listening:  "Listening… speak now",
    thinking:   "Thinking…",
    noSpeech:   "I did not hear anything. Tap the mic and try again.",
    micDenied:  "The microphone is blocked. Allow it in the address bar of your browser and try again.",
    noMic:      "No microphone was found.",
    sttNet:     "Speech recognition needs an internet connection.",
    micStopped: "Voice input stopped. Please try again.",
    noSupport:  "Voice input works in Chrome, Edge and Safari. You can still type your question.",
    langNoVoice:"This browser cannot listen in this language. Please type your question. I will still reply in this language.",
    noTTS:      "No voice for this language is installed on this device, so I cannot read the reply aloud.",
    netErr:     "I could not translate right now. Check your internet connection or switch to English.",
    transFail:  "(Translation is not available right now, so this reply is in English.)"
  };
  if (typeof CHAT_CHIPS !== "undefined") CHAT_CHIPS.forEach((c, i) => { UI["chip" + i] = c; });

  /* ---------- 5. SMALL HELPERS ---------- */
  const escHtml = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ICON_MIC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8"/></svg>';
  const ICON_SPK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/></svg>';

  // Make the helpers reachable for testing in the browser console: LifeLinkVoice.pickLang("नमस्ते","en",false)
  window.LifeLinkVoice = { LANGS, scriptOf, pickLang, normBlood, chunk, translate, translateMany };

  if (typeof document === "undefined" || !document.querySelector("#chat-panel") || typeof chatReply !== "function") {
    if (typeof console !== "undefined") console.warn("LifeLink voice: chat assistant not found. Load this file after the main script.");
    return;
  }

  /* ---------- 6. BUILD THE EXTRA CONTROLS ---------- */
  const $ = s => document.querySelector(s);
  const panel = $("#chat-panel"), msgs = $("#chat-msgs"), input = $("#chat-input"),
        chips = $("#chat-chips"), chatIn = panel.querySelector(".chat-in"), sendBtn = $("#chat-send");

  const style = document.createElement("style");
  style.textContent = `
    .chat-panel { height: 580px; }
    .v-bar { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:8px 12px; background:#fff; border-bottom:1px solid var(--bd); }
    .chat-panel .v-lang { width:auto; max-width:60%; min-height:32px; padding:4px 8px; font-size:13px; border-radius:8px; }
    .v-bar label { display:flex; align-items:center; gap:6px; margin:0; font-size:12px; font-weight:500; color:var(--mut); cursor:pointer; }
    .v-bar input[type=checkbox] { width:auto; min-height:0; }
    .v-status { padding:6px 14px; font-size:12px; color:var(--crim); background:#fff; border-top:1px solid var(--bd); }
    .v-status[hidden] { display:none; }
    .v-mic { flex:none; width:40px; height:40px; padding:0; border-radius:50%; border:1.5px solid var(--red); background:#fff; color:var(--red); display:grid; place-items:center; cursor:pointer; }
    .v-mic svg { width:20px; height:20px; }
    .v-mic.on { background:var(--red); color:#fff; animation:vpulse 1.2s infinite; }
    @keyframes vpulse { 0% { box-shadow:0 0 0 0 rgba(225,29,46,.5); } 100% { box-shadow:0 0 0 14px rgba(225,29,46,0); } }
    .v-say { display:inline-flex; margin-top:6px; padding:2px; border:0; background:none; color:var(--mut); cursor:pointer; }
    .v-say:hover { color:var(--red); }
    .v-say svg { width:16px; height:16px; }
    @media (prefers-reduced-motion: reduce) { .v-mic.on { animation:none; } }`;
  document.head.appendChild(style);

  const bar = document.createElement("div");
  bar.className = "v-bar";
  bar.innerHTML = `<select class="v-lang" id="v-lang" aria-label="Language">${
    LANGS.map(l => `<option value="${l.code}">${l.code === "en" ? "English" : l.native + " · " + l.name}</option>`).join("")}</select>
    <label><input type="checkbox" id="v-auto"> <span id="v-autotxt"></span></label>`;
  panel.insertBefore(bar, msgs);

  const statusEl = document.createElement("div");
  statusEl.className = "v-status";
  statusEl.setAttribute("role", "status");
  statusEl.hidden = true;
  panel.insertBefore(statusEl, chatIn);

  const mic = document.createElement("button");
  mic.type = "button";
  mic.className = "v-mic";
  mic.setAttribute("aria-pressed", "false");
  mic.innerHTML = ICON_MIC;
  chatIn.insertBefore(mic, input);

  input.dir = "auto";
  chips.querySelectorAll("button").forEach(b => { b.dataset.en = b.textContent; });

  /* ---------- 7. STATE AND SCREEN TEXTS ---------- */
  const state = { lang: "en", autoSpeak: false };
  try { const saved = localStorage.getItem("ll_chat_lang"); if (saved && LANGS.some(l => l.code === saved)) state.lang = saved; } catch (e) {}
  $("#v-lang").value = state.lang;

  const ui = Object.assign({}, UI);
  const t = k => ui[k] || UI[k];
  const status = m => { statusEl.textContent = m || ""; statusEl.hidden = !m; };

  function applyUI() {
    panel.querySelector("header small").textContent = t("subtitle");
    input.placeholder = t("placeholder");
    input.setAttribute("aria-label", t("placeholder"));
    sendBtn.textContent = t("send");
    $("#v-autotxt").textContent = t("readAloud");
    mic.title = t("mic");
    mic.setAttribute("aria-label", t("mic"));
    chips.querySelectorAll("button").forEach((b, i) => { b.textContent = t("chip" + i); });
  }

  async function refreshUI() {
    const code = state.lang, keys = Object.keys(UI);
    let out = keys.map(k => UI[k]);
    if (code !== "en") { try { out = await translateMany(out, "en", code); } catch (e) { /* stay in English */ } }
    keys.forEach((k, i) => { ui[k] = out[i]; });
    applyUI();
  }
  let uiReady = refreshUI();

  const addMsg = (cls, html) => {
    const d = document.createElement("div");
    d.className = "m " + cls;
    d.setAttribute("dir", "auto");
    d.innerHTML = html;
    msgs.appendChild(d);
    msgs.scrollTop = msgs.scrollHeight;
    return d;
  };

  /* ---------- 8. SPEAKING THE REPLY (text to speech) ---------- */
  const hasTTS = "speechSynthesis" in window;
  let voices = [];
  const loadVoices = () => { if (hasTTS) voices = speechSynthesis.getVoices(); };
  if (hasTTS) { loadVoices(); speechSynthesis.addEventListener("voiceschanged", loadVoices); }

  const voicesReady = () => new Promise(res => {
    loadVoices();
    if (voices.length) return res();
    const timer = setTimeout(res, 1200);
    speechSynthesis.addEventListener("voiceschanged", () => { loadVoices(); clearTimeout(timer); res(); }, { once: true });
  });

  function voiceFor(L) {
    const want = L.stt.toLowerCase();
    let best = null, top = -1;
    for (const v of voices) {
      const l = v.lang.replace("_", "-").toLowerCase();
      let s = l === want ? 10 : l.split("-")[0] === L.code ? 5 : -1;
      if (s < 0) continue;
      if (/natural|google/i.test(v.name)) s += 2;
      if (v.localService) s += 1;
      if (s > top) { top = s; best = v; }
    }
    return best;
  }

  function speechText(html) {
    const box = document.createElement("div");
    box.innerHTML = html;
    box.querySelectorAll("small, button").forEach(n => n.remove());   // privacy notes are for reading, not listening
    box.querySelectorAll("li, p, h3, div").forEach(n => n.append(". "));
    return box.textContent.replace(/\s+/g, " ").replace(/(\.\s*){2,}/g, ". ").trim().slice(0, 700);
  }

  const stopSpeaking = () => { if (hasTTS) speechSynthesis.cancel(); };

  async function speak(html, L) {
    if (!hasTTS) { status(t("noTTS")); return; }
    await voicesReady();
    const v = voiceFor(L);
    if (!v) { status(t("noTTS")); return; }
    stopSpeaking();
    setTimeout(() => {
      chunk(speechText(html), 170).forEach(part => {
        if (!part.trim()) return;
        const u = new SpeechSynthesisUtterance(part.trim());
        u.voice = v; u.lang = v.lang; u.rate = 0.95;
        speechSynthesis.speak(u);
      });
    }, 60);
  }

  /* ---------- 9. ASKING AND ANSWERING ---------- */
  async function run(raw, { viaVoice = false, english = null } = {}) {
    raw = String(raw || "").trim().slice(0, 200);
    if (!raw) return;
    stopSpeaking();
    const code = english != null ? state.lang : pickLang(raw, state.lang, viaVoice);
    const L = byCode(code);

    addMsg("usr", escHtml(raw));
    const bubble = addMsg("bot", "…");
    status(code === "en" ? "" : t("thinking"));

    let html, ok = true;
    try {
      let eng = english != null ? english : (code === "en" ? raw : await translate(raw, code, "en"));
      eng = normBlood(eng);
      html = chatReply(eng) || chatReply("help");
      if (code !== "en") {
        try { html = await translateHtml(html, code); }
        catch (e) { html += "<small>" + escHtml(UI.transFail) + "</small>"; }
      }
    } catch (e) {
      ok = false;
      html = escHtml(t("netErr"));
    }

    status("");
    bubble.innerHTML = html + (ok ? `<button type="button" class="v-say" title="${escHtml(t("listen"))}" aria-label="${escHtml(t("listen"))}">${ICON_SPK}</button>` : "");
    msgs.scrollTop = msgs.scrollHeight;
    const say = bubble.querySelector(".v-say");
    if (say) say.onclick = () => speak(html, L);
    if (ok && (viaVoice || state.autoSpeak)) speak(html, L);
  }

  // one question at a time, so the answers stay in order
  let queue = Promise.resolve();
  const ask = (raw, opts) => { queue = queue.then(() => run(raw, opts)).catch(() => {}); return queue; };

  /* ---------- 10. LISTENING (speech to text) ---------- */
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null;

  const setListening = on => { mic.classList.toggle("on", on); mic.setAttribute("aria-pressed", String(on)); };

  function micError(code) {
    if (code === "not-allowed" || code === "service-not-allowed") return t("micDenied");
    if (code === "no-speech") return t("noSpeech");
    if (code === "language-not-supported") return t("langNoVoice");
    if (code === "network") return t("sttNet");
    if (code === "audio-capture") return t("noMic");
    if (code === "aborted") return "";
    return t("micStopped");
  }

  function startListening() {
    if (!SR) { status(t("noSupport")); return; }
    stopSpeaking();
    rec = new SR();
    const r = rec;
    r.lang = byCode(state.lang).stt;
    r.interimResults = true;
    r.continuous = false;
    r.maxAlternatives = 1;
    let heard = "", interim = "", failed = false;

    r.onstart = () => { setListening(true); status(t("listening")); };
    r.onresult = e => {
      interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) heard += res[0].transcript + " "; else interim += res[0].transcript;
      }
      input.value = (heard + interim).trim();
    };
    r.onerror = e => { failed = true; status(micError(e.error)); };
    r.onend = () => {
      setListening(false);
      const said = (heard || interim).trim();
      if (!failed) {
        if (said) { status(""); input.value = ""; ask(said, { viaVoice: true }); }
        else status(t("noSpeech"));
      }
      if (rec === r) rec = null;
    };
    try { r.start(); } catch (e) { setListening(false); status(t("micStopped")); }
  }

  function stopAll() {
    if (rec) { try { rec.abort(); } catch (e) {} rec = null; }
    setListening(false);
    stopSpeaking();
  }

  /* ---------- 11. CONNECT EVERYTHING ---------- */
  // These replace the handlers of your original chat so that every question goes through the language pipeline.
  mic.onclick = () => { if (rec) rec.stop(); else startListening(); };
  sendBtn.onclick = () => { const v = input.value; input.value = ""; ask(v); };
  input.onkeydown = e => { if (e.key === "Enter") { const v = input.value; input.value = ""; ask(v); } };
  chips.onclick = e => {
    const b = e.target.closest("button");
    if (b) ask(b.textContent, { english: b.dataset.en });   // chips already have an English original
  };

  $("#v-auto").onchange = e => { state.autoSpeak = e.target.checked; if (!state.autoSpeak) stopSpeaking(); };

  $("#v-lang").onchange = async e => {
    state.lang = e.target.value;
    try { localStorage.setItem("ll_chat_lang", state.lang); } catch (err) {}
    stopAll();
    status("");
    uiReady = refreshUI();
    await uiReady;
    addMsg("bot", escHtml(t("langSet")));
  };

  $("#chat-open").onclick = async () => {
    if (panel.hidden) {
      panel.hidden = false;
      await uiReady;
      if (!msgs.children.length) addMsg("bot", escHtml(t("greeting")));
      input.focus();
    } else { panel.hidden = true; stopAll(); }
  };

  const oldClose = $("#chat-close").onclick;
  $("#chat-close").onclick = e => { stopAll(); status(""); if (oldClose) oldClose.call(e.currentTarget, e); else panel.hidden = true; };
})();