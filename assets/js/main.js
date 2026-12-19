/*==================== MENU SHOW Y HIDDEN ====================*/
const navMenu = document.getElementById("nav-menu"),
      navToggle = document.getElementById("nav-toggle"),
      navClose = document.getElementById("nav-close")

/*===== MENU SHOW =====*/
/* Validate if constant exists */
if (navToggle && navMenu) {
    navToggle.addEventListener("click", () => {
        navMenu.classList.add("show-menu")
        navToggle.setAttribute("aria-expanded", "true")
    })
}

/*===== MENU HIDDEN =====*/
/* Validate if constant exists */
function closeNavMenu() {
    if (!navMenu) return
    navMenu.classList.remove("show-menu")
    if (navToggle) {
        navToggle.setAttribute("aria-expanded", "false")
    }
}

if (navClose) {
    navClose.addEventListener("click", () => {
        closeNavMenu()
        if (navToggle) navToggle.focus()
    })
}

/*==================== REMOVE MENU MOBILE ====================*/
const navLink = document.querySelectorAll(".nav__link")

navLink.forEach(n => n.addEventListener("click", closeNavMenu))

document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && navMenu && navMenu.classList.contains("show-menu")) {
        closeNavMenu()
        if (navToggle) navToggle.focus()
    }
})

/*==================== EXPERIENCE TABS ====================*/
const tabs = document.querySelectorAll("[data-target]"),
      tabContents = document.querySelectorAll("[data-content]")

tabs.forEach(tab => {
    tab.addEventListener("click", () => {
        const target = document.querySelector(tab.dataset.target)

        tabContents.forEach(tabContent => {
            tabContent.classList.remove("experience__active")
        })
        target.classList.add("experience__active")

        tabs.forEach(tab => {
            tab.classList.remove("experience__active")
        })
        tab.classList.add("experience__active")
    })
})

/*==================== SCROLL SECTIONS ACTIVE LINK ====================*/
const sections = document.querySelectorAll("section[id]");

function scrollActive() {
  if (sections.length === 0) return;

  const header = document.getElementById("header");
  const headerOffset = header && window.innerWidth >= 768 ? header.offsetHeight + 24 : 80;
  const scrollY = window.scrollY;
  const nearBottom =
    window.innerHeight + scrollY >= document.documentElement.scrollHeight - 24;

  let activeId = sections[0].getAttribute("id");
  if (nearBottom) {
    activeId = sections[sections.length - 1].getAttribute("id");
  } else {
    sections.forEach((current) => {
      const sectionTop = current.offsetTop - headerOffset;
      if (scrollY >= sectionTop) {
        activeId = current.getAttribute("id");
      }
    });
  }

  sections.forEach((current) => {
    const sectionId = current.getAttribute("id");
    const link = document.querySelector(`.nav__menu a[href*="${sectionId}"]`);
    if (link) {
      link.classList.toggle("active-link", sectionId === activeId);
    }
  });
}
window.addEventListener("scroll", scrollActive, { passive: true });

/*==================== CHANGE BACKGROUND HEADER ====================*/ 
function scrollHeader() {
    const nav = document.getElementById("header")
    // When the scroll is greater than 200 viewport height, add the scroll-header class to the header tag
    if (this.scrollY >= 80) nav.classList.add("scroll-header")
    else nav.classList.remove("scroll-header")
  }
  window.addEventListener("scroll", scrollHeader)

/*==================== SHOW SCROLL UP ====================*/ 
function scrollUp() {
    const scrollUp = document.getElementById("scroll-up")
    // When the scroll is higher than 560 viewport height, add the show-scroll class to the a tag with the scroll-top class
    if (this.scrollY >= 560) scrollUp.classList.add("show-scroll")
    else scrollUp.classList.remove("show-scroll")
  }
  window.addEventListener("scroll", scrollUp)

/*==================== THEME SWITCHER (SYSTEM / LIGHT / DARK) ====================*/
const themeSwitcher = document.getElementById("theme-switcher");
const themeButton = document.getElementById("theme-button");
const themeIcon = document.getElementById("theme-icon");
const themeDropdown = document.getElementById("theme-dropdown");
const themeOptions = document.querySelectorAll("[data-theme-option]");
const darkThemeClass = "dark-theme";
const THEME_STORAGE_KEY = "selected-theme";
const VALID_THEMES = new Set(["system", "light", "dark"]);
const THEME_ICONS = {
  system: "uil-desktop",
  light: "uil-sun",
  dark: "uil-moon",
};

const systemDarkQuery =
  typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : null;

function getStoredThemePreference() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved && VALID_THEMES.has(saved)) {
      return saved;
    }
  } catch (error) {
    console.warn("Unable to read saved theme:", error);
  }
  return "system";
}

function saveThemePreference(preference) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, preference);
    localStorage.removeItem("selected-icon");
  } catch (error) {
    console.warn("Unable to persist theme:", error);
  }
}

let currentThemePreference = getStoredThemePreference();

function applyTheme(preference) {
  const isSystemDark = systemDarkQuery ? systemDarkQuery.matches : false;
  const shouldUseDark =
    preference === "dark" || (preference === "system" && isSystemDark);

  document.body.classList.toggle(darkThemeClass, shouldUseDark);

  if (themeIcon) {
    themeIcon.classList.remove("uil-desktop", "uil-sun", "uil-moon");
    themeIcon.classList.add(THEME_ICONS[preference] || THEME_ICONS.system);
  }

  if (themeButton) {
    const labelMap = {
      system: `Theme: System (${isSystemDark ? "Dark" : "Light"})`,
      light: "Theme: Light",
      dark: "Theme: Dark",
    };
    const label = labelMap[preference] || labelMap.system;
    themeButton.setAttribute("title", label);
    themeButton.setAttribute("aria-label", label);
  }

  themeOptions.forEach((option) => {
    const isActive = option.dataset.themeOption === preference;
    option.classList.toggle("is-active", isActive);
    option.setAttribute("aria-checked", isActive ? "true" : "false");
  });
}

function closeThemeDropdown() {
  if (!themeDropdown || !themeButton) return;
  themeDropdown.classList.remove("show");
  themeButton.setAttribute("aria-expanded", "false");
}

function toggleThemeDropdown() {
  if (!themeDropdown || !themeButton) return;
  const isOpen = themeDropdown.classList.toggle("show");
  themeButton.setAttribute("aria-expanded", isOpen ? "true" : "false");
}

applyTheme(currentThemePreference);

if (systemDarkQuery) {
  const handleSystemThemeChange = () => {
    if (currentThemePreference === "system") {
      applyTheme("system");
    }
  };
  if (typeof systemDarkQuery.addEventListener === "function") {
    systemDarkQuery.addEventListener("change", handleSystemThemeChange);
  } else if (typeof systemDarkQuery.addListener === "function") {
    systemDarkQuery.addListener(handleSystemThemeChange);
  }
}

if (themeButton && themeDropdown) {
  themeButton.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleThemeDropdown();
  });

  themeOptions.forEach((option) => {
    option.addEventListener("click", (e) => {
      e.stopPropagation();
      const chosen = option.dataset.themeOption;
      if (chosen && VALID_THEMES.has(chosen)) {
        currentThemePreference = chosen;
        saveThemePreference(chosen);
        applyTheme(chosen);
      }
      closeThemeDropdown();
    });
  });

  document.addEventListener("click", (e) => {
    if (
      themeDropdown.classList.contains("show") &&
      themeSwitcher &&
      !themeSwitcher.contains(e.target)
    ) {
      closeThemeDropdown();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && themeDropdown.classList.contains("show")) {
      closeThemeDropdown();
      themeButton.focus();
    }
  });
}

const contactForm = document.getElementById('contact-form');
const contactSubmit = document.getElementById('contact-submit');
const contactStatus = document.getElementById('contact-status');
const CONTACT_REQUEST_TIMEOUT_MS = 15000;

function setContactStatus(message, state = '') {
  if (!contactStatus) return;
  contactStatus.textContent = message;
  contactStatus.classList.remove('contact__status--success', 'contact__status--error');
  if (state === 'success') {
    contactStatus.classList.add('contact__status--success');
  } else if (state === 'error') {
    contactStatus.classList.add('contact__status--error');
  }
}

if (contactForm) {
  let isSubmittingContact = false;

  contactForm.addEventListener('submit', async function(event) {
    event.preventDefault();
    if (isSubmittingContact) return;

    const form = event.target;
    const formData = new FormData(form);
    const data = Object.fromEntries(formData.entries());

    isSubmittingContact = true;
    setContactStatus('');
    if (contactSubmit) {
      contactSubmit.disabled = true;
      contactSubmit.innerHTML = 'Sending... <i class="uil uil-message button__icon"></i>';
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), CONTACT_REQUEST_TIMEOUT_MS);

    try {
      const response = await fetch('https://personal-website.jeffreypatino.workers.dev/email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(data),
        signal: controller.signal,
      });

      if (response.ok) {
        setContactStatus('Message sent! Thanks for reaching out — Jeffrey will get back to you soon.', 'success');
        form.reset();
      } else {
        setContactStatus('There was a problem sending your message. Please try again in a moment.', 'error');
      }
    } catch (error) {
      console.error('Form submission failed:', error);
      if (error && error.name === 'AbortError') {
        setContactStatus('The request timed out. Please try again in a moment.', 'error');
      } else {
        setContactStatus('Unable to send your message right now. Please check your connection and try again.', 'error');
      }
    } finally {
      clearTimeout(timeoutId);
      isSubmittingContact = false;
      if (contactSubmit) {
        contactSubmit.disabled = false;
        contactSubmit.innerHTML = 'Send Message <i class="uil uil-message button__icon"></i>';
      }
    }
  });
}

/*==================== CHATBOT ====================*/
const chatbotToggle = document.getElementById('chatbot-toggle');
const chatbotContainer = document.getElementById('chatbot-container');
const chatbotClose = document.getElementById('chatbot-close');
const chatbotReset = document.getElementById('chatbot-reset');
const chatbotInput = document.getElementById('chatbot-input');
const chatbotSend = document.getElementById('chatbot-send');
const chatbotMessages = document.getElementById('chatbot-messages');

const CHAT_API_URL = 'https://personal-website.jeffreypatino.workers.dev/chat';
const CHAT_STORAGE_KEY = 'jp_chatbot_session_v1';
const CHAT_MAX_HISTORY = 20;
const CHAT_REQUEST_TIMEOUT_MS = 32000;
const CHAT_WELCOME_MESSAGE =
  "Hi! I'm Jeffrey's AI assistant — ask me about his engineering work, AI projects, coursework, or portfolio.";
const CHAT_STARTER_PROMPTS = [
  {
    label: "AWS, Spark & OpenSearch experience",
    prompt: "Walk me through Jeffrey's AWS, Spark, and OpenSearch engineering work.",
  },
  {
    label: "AI & coding-agent projects",
    prompt: "What AI and coding-agent projects has Jeffrey built?",
  },
  {
    label: "A production bug he diagnosed",
    prompt: "Tell me about a tough production bug Jeffrey diagnosed and solved.",
  },
  {
    label: "Rutgers coursework & honors",
    prompt: "What Rutgers coursework and academic honors did Jeffrey complete?",
  },
];
const CHAT_UPSTREAM_ERROR_MESSAGE =
  "Google's Gemini API and backup AI services are currently experiencing high traffic and couldn't respond in time. Please try again in a moment, or reach out to Jeffrey directly using the Contact Me form below.";

let isSendingMessage = false;

function generateChatSessionId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function createFreshChatSession() {
  return {
    sessionId: generateChatSessionId(),
    messages: [],
  };
}

function loadChatSession() {
  try {
    const raw = sessionStorage.getItem(CHAT_STORAGE_KEY);
    if (!raw) return createFreshChatSession();
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.sessionId === 'string' &&
      Array.isArray(parsed.messages)
    ) {
      const validMessages = parsed.messages
        .filter(
          (m) =>
            m &&
            (m.role === 'user' || m.role === 'assistant') &&
            typeof m.content === 'string' &&
            m.content.trim().length > 0
        )
        .map((m) =>
          m.role === 'assistant' && typeof m.model === 'string' && m.model.trim()
            ? { role: m.role, content: m.content, model: m.model.trim() }
            : { role: m.role, content: m.content }
        )
        .slice(-CHAT_MAX_HISTORY);
      return {
        sessionId: parsed.sessionId,
        messages: validMessages,
      };
    }
  } catch (error) {
    console.warn('Unable to restore chat session:', error);
  }
  return createFreshChatSession();
}

function saveChatSession(session) {
  try {
    sessionStorage.setItem(
      CHAT_STORAGE_KEY,
      JSON.stringify({
        sessionId: session.sessionId,
        messages: session.messages.slice(-CHAT_MAX_HISTORY),
      })
    );
  } catch (error) {
    console.warn('Unable to persist chat session:', error);
  }
}

let chatSession = loadChatSession();

// Safely render inline formatting (**bold**, *italic*, `code`) into a DOM parent without innerHTML.
function appendInlineFormattedText(parent, text) {
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let match;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parent.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      const strong = document.createElement('strong');
      strong.textContent = token.slice(2, -2);
      parent.appendChild(strong);
    } else if (token.startsWith('`') && token.endsWith('`')) {
      const code = document.createElement('code');
      code.textContent = token.slice(1, -1);
      parent.appendChild(code);
    } else if (token.startsWith('*') && token.endsWith('*')) {
      const em = document.createElement('em');
      em.textContent = token.slice(1, -1);
      parent.appendChild(em);
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    parent.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
}

// Safely render paragraphs, line breaks, and bullet lists for assistant responses.
function renderFormattedBotContent(container, text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let currentList = null;
  let paragraphLines = [];

  function flushParagraph() {
    if (paragraphLines.length === 0) return;
    const p = document.createElement('p');
    paragraphLines.forEach((line, idx) => {
      if (idx > 0) p.appendChild(document.createElement('br'));
      appendInlineFormattedText(p, line);
    });
    container.appendChild(p);
    paragraphLines = [];
  }

  function flushList() {
    if (!currentList) return;
    container.appendChild(currentList);
    currentList = null;
  }

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushParagraph();
      flushList();
      continue;
    }

    const bulletMatch = trimmed.match(/^(?:[-*•]|\d+\.)\s+(.*)$/);
    if (bulletMatch) {
      flushParagraph();
      if (!currentList) {
        currentList = document.createElement('ul');
      }
      const li = document.createElement('li');
      appendInlineFormattedText(li, bulletMatch[1]);
      currentList.appendChild(li);
    } else {
      flushList();
      paragraphLines.push(trimmed);
    }
  }

  flushParagraph();
  flushList();
}

// Toggle chatbot visibility
function toggleChatbot() {
  const isOpen = chatbotContainer.classList.toggle('show');
  chatbotToggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
  if (isOpen) {
    chatbotMessages.scrollTop =
      chatSession.messages.length === 0 ? 0 : chatbotMessages.scrollHeight;
    chatbotInput.focus();
    chatbotToggle.style.display = 'none';
  } else {
    chatbotToggle.style.display = 'flex';
  }
}

// Close chatbot
function closeChatbot(restoreFocus = false) {
  chatbotContainer.classList.remove('show');
  chatbotToggle.setAttribute('aria-expanded', 'false');
  chatbotToggle.style.display = 'flex';
  if (restoreFocus) {
    chatbotToggle.focus();
  }
}

// Add message to chat
function addMessage(content, isUser = false, modelLabel = null) {
  const messageDiv = document.createElement('div');
  messageDiv.className = `chatbot-message chatbot-message--${isUser ? 'user' : 'bot'}`;

  const contentDiv = document.createElement('div');
  contentDiv.className = 'chatbot-message__content';
  if (isUser) {
    contentDiv.textContent = content;
  } else {
    renderFormattedBotContent(contentDiv, content);
  }

  messageDiv.appendChild(contentDiv);

  if (!isUser && typeof modelLabel === 'string' && modelLabel.trim()) {
    const metaDiv = document.createElement('div');
    metaDiv.className = 'chatbot-message__meta';
    metaDiv.textContent = modelLabel.trim();
    messageDiv.appendChild(metaDiv);
  }

  chatbotMessages.appendChild(messageDiv);

  // Scroll to bottom
  chatbotMessages.scrollTop = chatbotMessages.scrollHeight;
}

function removeStarterPrompts() {
  const existing = chatbotMessages.querySelector('.chatbot-starters');
  if (existing) {
    existing.remove();
  }
}

function renderStarterPrompts() {
  removeStarterPrompts();
  if (chatSession.messages.length > 0) return;

  const container = document.createElement('div');
  container.className = 'chatbot-starters';
  container.setAttribute('aria-label', 'Suggested questions');

  for (const item of CHAT_STARTER_PROMPTS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chatbot-starter';
    btn.textContent = item.label;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (isSendingMessage) return;
      removeStarterPrompts();
      addMessage(item.prompt, true);
      sendMessage(item.prompt);
    });
    container.appendChild(btn);
  }

  chatbotMessages.appendChild(container);
  chatbotMessages.scrollTop = 0;
}

function renderChatHistory() {
  chatbotMessages.innerHTML = '';
  addMessage(CHAT_WELCOME_MESSAGE, false);
  for (const msg of chatSession.messages) {
    addMessage(msg.content, msg.role === 'user', msg.model || null);
  }
  renderStarterPrompts();
  if (chatSession.messages.length === 0) {
    chatbotMessages.scrollTop = 0;
  }
}

// Show loading indicator
function showLoading() {
  const loadingDiv = document.createElement('div');
  loadingDiv.className = 'chatbot-message chatbot-message--bot';
  loadingDiv.id = 'loading-message';

  const contentDiv = document.createElement('div');
  contentDiv.className = 'chatbot-message__content chatbot-loading';
  contentDiv.textContent = 'Thinking';

  loadingDiv.appendChild(contentDiv);
  chatbotMessages.appendChild(loadingDiv);
  chatbotMessages.scrollTop = chatbotMessages.scrollHeight;
}

// Remove loading indicator
function removeLoading() {
  const loadingMessage = document.getElementById('loading-message');
  if (loadingMessage) {
    loadingMessage.remove();
  }
}

function setSendingState(sending) {
  isSendingMessage = sending;
  chatbotSend.disabled = sending;
  chatbotInput.disabled = sending;
  if (!sending) {
    chatbotInput.focus();
  }
}

function resetConversation() {
  if (isSendingMessage) return;
  chatSession = createFreshChatSession();
  try {
    sessionStorage.removeItem(CHAT_STORAGE_KEY);
  } catch (error) {
    console.warn('Unable to clear chat session:', error);
  }
  renderChatHistory();
  chatbotInput.focus();
}

// Send conversation history to Cloudflare Worker
async function sendMessage(message) {
  const previousMessages = chatSession.messages.slice();
  const nextMessages = [...previousMessages, { role: 'user', content: message }].slice(
    -CHAT_MAX_HISTORY
  );

  setSendingState(true);
  showLoading();

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), CHAT_REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(CHAT_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sessionId: chatSession.sessionId,
        messages: nextMessages.map(({ role, content }) => ({ role, content })),
        prompt: message,
      }),
      signal: controller.signal,
    });

    removeLoading();

    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    if (response.ok && data) {
      const reply =
        data.response || "I'm sorry, I wasn't able to generate a response just now.";
      const modelLabel = typeof data.model === 'string' ? data.model : null;
      if (typeof data.sessionId === 'string' && data.sessionId) {
        chatSession.sessionId = data.sessionId;
      }
      const assistantEntry = modelLabel
        ? { role: 'assistant', content: reply, model: modelLabel }
        : { role: 'assistant', content: reply };
      chatSession.messages = [...nextMessages, assistantEntry].slice(-CHAT_MAX_HISTORY);
      saveChatSession(chatSession);
      addMessage(reply, false, modelLabel);
    } else {
      const errorMessage =
        (data && typeof data.error === 'string' && data.error) ||
        CHAT_UPSTREAM_ERROR_MESSAGE;
      addMessage(errorMessage, false);
    }
  } catch (error) {
    removeLoading();
    console.error('Chat error:', error);
    if (error && error.name === 'AbortError') {
      addMessage(CHAT_UPSTREAM_ERROR_MESSAGE, false);
    } else {
      addMessage(
        "Unable to reach the chat service right now (either a network hiccup or Google's Gemini API is temporarily unavailable). Please try again shortly, or use the Contact Me form below.",
        false
      );
    }
  } finally {
    clearTimeout(timeoutId);
    setSendingState(false);
  }
}

// Handle sending messages
function handleSendMessage() {
  if (isSendingMessage) return;
  const message = chatbotInput.value.trim();
  if (message) {
    removeStarterPrompts();
    addMessage(message, true);
    chatbotInput.value = '';
    sendMessage(message);
  }
}

// Restore any in-tab conversation on load and bind events when chatbot exists on the page
if (chatbotToggle && chatbotContainer && chatbotClose && chatbotInput && chatbotSend && chatbotMessages) {
  renderChatHistory();

  // Event listeners
  chatbotToggle.addEventListener('click', toggleChatbot);
  chatbotClose.addEventListener('click', () => closeChatbot(true));
  if (chatbotReset) {
    chatbotReset.addEventListener('click', (e) => {
      e.stopPropagation();
      resetConversation();
    });
  }
  chatbotSend.addEventListener('click', handleSendMessage);

  chatbotInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && chatbotContainer.classList.contains('show')) {
      closeChatbot(true);
    }
  });

  // Close chatbot when clicking outside
  document.addEventListener('click', (e) => {
    if (
      chatbotContainer.classList.contains('show') &&
      !chatbotContainer.contains(e.target) &&
      !chatbotToggle.contains(e.target)
    ) {
      closeChatbot(false);
    }
  });
}