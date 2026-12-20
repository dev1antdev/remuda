// The Russian words of the chat's quote of an answer and the queue of notes for the agent.

import type { Dictionary } from "../../i18n";

export const quote: Dictionary = {
  Quote: "Цитировать",
  "Quote it in your reply (Q)": "Процитировать в ответе (Q)",
  "quote the text selected in an answer into your reply": "процитировать выделенный кусок ответа в своём ответе",
  "keep the text as a note in the agent's queue, sent only when you press Send on it": "оставить текст заметкой в очереди агента — уйдёт, только когда нажмёте у неё «Отправить»",
  "Queue it as a note for the agent (Alt+↵): sent only when you press Send on it": "Отложить заметкой для агента (Alt+↵): уйдёт, только когда нажмёте у неё «Отправить»",
  "Add to the queue": "В очередь",
  "Notes queued for the agent": "Заметки в очереди для агента",
  "{n} notes queued for the agent — nothing goes until you send them": [
    "{n} заметка в очереди для агента — ничего не уйдёт, пока вы её не отправите",
    "{n} заметки в очереди для агента — ничего не уйдёт, пока вы их не отправите",
    "{n} заметок в очереди для агента — ничего не уйдёт, пока вы их не отправите",
  ],
  "Send all as one message": "Отправить все одним сообщением",
  "Click to edit it here": "Нажмите, чтобы изменить здесь",
  "Edit, move or drop this note": "Изменить, переместить или убрать заметку",
  "Put back in the box": "Вернуть в поле ввода",
  "Put them in the box": "Положить их в поле ввода",
  Drop: "Убрать",
  "May have gone": "Может быть, уже ушла",
  "It may already have reached the agent: check the chat, then drop it or put it back in the box":
    "Она могла уже дойти до агента: посмотрите чат, потом уберите её или верните в поле ввода",
  "Changed on another device to:": "Изменено на другом устройстве на:",
  "Save again to keep your version, or Cancel to keep theirs":
    "Нажмите «Сохранить» ещё раз, чтобы оставить свой вариант, или «Отмена», чтобы оставить чужой",
  "The note was sent or dropped on another device; your edit is in the box":
    "Заметку отправили или убрали на другом устройстве; ваш текст — в поле ввода",
  "The note is still queued; the copy in the box is yours to keep or delete":
    "Заметка всё ещё в очереди; копия в поле ввода — ваша: можете оставить или удалить",
  "The queue could not be reached: the note may still be queued as well":
    "Очередь недоступна: заметка, возможно, тоже всё ещё в очереди",
  "{n} notes kept on this device are too long to share": [
    "{n} заметка на этом устройстве слишком длинная, чтобы попасть в общую очередь",
    "{n} заметки на этом устройстве слишком длинные, чтобы попасть в общую очередь",
    "{n} заметок на этом устройстве слишком длинные, чтобы попасть в общую очередь",
  ],
};
