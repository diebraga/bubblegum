import { DEFAULT_TELEGRAM_SETTINGS, normalizeTelegramSettings } from "./lib/telegram.js";

const form = document.querySelector("form");
const status = document.querySelector("#status");
const stored = await chrome.storage.local.get(["telegramSettings", "lastSentLesson"]);
const settings = normalizeTelegramSettings({
  ...DEFAULT_TELEGRAM_SETTINGS,
  ...stored.telegramSettings,
});

form.elements.botToken.value = settings.botToken;
form.elements.chatId.value = settings.chatId;
form.elements.nextLessonNumber.value = String(settings.nextLessonNumber);
form.elements.hashtags.value = settings.hashtags;

const last = stored.lastSentLesson;
document.querySelector("#last-lesson").textContent = last
  ? `Last sent: French Lesson ${last.lessonNumber} — Telegram message ${last.messageId}`
  : "No lessons sent yet.";

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const next = normalizeTelegramSettings({
    botToken: form.elements.botToken.value,
    chatId: form.elements.chatId.value,
    nextLessonNumber: form.elements.nextLessonNumber.value,
    hashtags: form.elements.hashtags.value,
  });
  await chrome.storage.local.set({ telegramSettings: next });
  form.elements.nextLessonNumber.value = String(next.nextLessonNumber);
  status.textContent = "Settings saved locally.";
});
