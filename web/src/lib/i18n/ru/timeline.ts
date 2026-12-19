// The Russian words of the session's event timeline — the event kinds, a stretch's words, the list headings and the
// track's label — spoken by timelineWords.ts over the chat and the transcript viewer.

import type { Dictionary } from "../../i18n";

export const timeline: Dictionary = {
  "timeline|Prompt": "Промпт",
  "timeline|Read": "Чтение",
  "timeline|Edit": "Правка",
  "timeline|Command": "Команда",
  "timeline|Tool": "Инструмент",
  "timeline|Failed": "Ошибка",
  "timeline|Retry": "Повтор",
  "timeline|Question": "Вопрос",
  "timeline|Compacted": "Сжато",
  "timeline|Finished": "Завершено",
  "sent while it worked": "отправлено во время работы",
  running: "идёт",
  "no result": "без результата",
  "fixed on retry": "исправлено повтором",
  "the conversation went on from a summary of the one before": "разговор продолжился со сводки предыдущего",
  "{n} prompts": ["{n} промпт", "{n} промпта", "{n} промптов"],
  "{n} events": ["{n} событие", "{n} события", "{n} событий"],
  "Session timeline: {summary}; a gap over 10 min is drawn as 10. The arrow keys pick a stretch, Enter lists its events.": "Лента времени сессии: {summary}; промежуток дольше 10 мин рисуется как 10. Стрелки выбирают отрезок, Enter открывает его события.",
  "Worth a look": "Стоит взгляда",
  "Events worth a look": "События, стоящие внимания",
  "Events in this stretch": "События этого отрезка",
  "Worth a look: failures, retries, questions and compactions": "Стоит взглянуть: ошибки, повторы, вопросы и сжатия",
  "Nothing failed and nothing was asked.": "Ничего не упало и вопросов не было.",
  "every prompt and call in time; failures, retries and questions listed": "все промпты и вызовы во времени; перечислены ошибки, повторы и вопросы",
  "prompts and calls in time over the chat; failures, retries and questions listed": "промпты и вызовы во времени над чатом; перечислены ошибки, повторы и вопросы",
  "prompts and calls in time over the transcript; failures, retries and questions listed": "промпты и вызовы во времени над расшифровкой; перечислены ошибки, повторы и вопросы",
};
