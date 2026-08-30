export const MAX_TELEGRAM_BYTES = 50 * 1024 * 1024;

export const DEFAULT_TELEGRAM_SETTINGS = Object.freeze({
  botToken: "",
  chatId: "",
  nextLessonNumber: 1,
  hashtags: "#French #LearnFrench #FrenchLearning #Duolingo #LanguageLearning #StudyFrench #FrenchLesson #InstagramReels #TikTokLearning",
});

export function normalizeTelegramSettings(value = {}) {
  const lesson = Number.parseInt(value.nextLessonNumber, 10);
  return {
    botToken: typeof value.botToken === "string" ? value.botToken.trim() : "",
    chatId: typeof value.chatId === "string" ? value.chatId.trim() : "",
    nextLessonNumber: Number.isInteger(lesson) && lesson > 0 ? lesson : 1,
    hashtags: typeof value.hashtags === "string" && value.hashtags.trim()
      ? value.hashtags.trim().replace(/\s+/g, " ")
      : DEFAULT_TELEGRAM_SETTINGS.hashtags,
  };
}

function pad(value) {
  return String(value).padStart(2, "0");
}

export function formatLessonCaption({ lessonNumber, date = new Date(), hashtags }) {
  const timestamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const tags = String(hashtags || "").trim().replace(/\s+/g, " ");
  return `French Lesson ${lessonNumber} — Duolingo\n${timestamp}${tags ? `\n\n${tags}` : ""}`.slice(0, 1024);
}

export function isVideoFallbackError(description) {
  return /VIDEO_CONTENT_TYPE_INVALID|unsupported.*video|video.*unsupported|failed to (process|parse).*video|invalid video/i.test(description || "");
}

export function sanitizeTelegramError(value, token = "") {
  let text = String(value || "Telegram could not send the recording.");
  if (token) text = text.split(token).join("[redacted]");
  return text.replace(/https:\/\/api\.telegram\.org\/bot[^/\s]+/gi, "https://api.telegram.org/bot[redacted]");
}

async function postRecording({ fetchImpl, method, field, blob, botToken, chatId, caption, filename }) {
  const body = new FormData();
  body.append("chat_id", chatId);
  body.append("caption", caption);
  body.append(field, blob, filename);
  const response = await fetchImpl(`https://api.telegram.org/bot${botToken}/${method}`, { method: "POST", body });
  const payload = await response.json().catch(() => ({
    ok: false,
    description: `Telegram HTTP ${response.status}`,
  }));
  return { response, payload };
}

export async function sendBlobToTelegram(options) {
  if (options.blob.size > MAX_TELEGRAM_BYTES) {
    throw new Error("Recording too large for Telegram (50 MB max), trim it first.");
  }
  try {
    const video = await postRecording({ ...options, method: "sendVideo", field: "video" });
    if (video.response.ok && video.payload.ok) {
      return { messageId: video.payload.result.message_id, method: "video" };
    }
    if (!isVideoFallbackError(video.payload.description)) throw new Error(video.payload.description);
    const document = await postRecording({ ...options, method: "sendDocument", field: "document" });
    if (!document.response.ok || !document.payload.ok) throw new Error(document.payload.description);
    return { messageId: document.payload.result.message_id, method: "document" };
  } catch (error) {
    throw new Error(sanitizeTelegramError(error?.message, options.botToken));
  }
}
