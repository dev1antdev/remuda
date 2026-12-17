// The Russian words of a GitLab merge request: its discussion threads still open and the failed jobs of its
// pipeline and of the pipelines its trigger jobs started.

import type { Dictionary } from "../../i18n";

export const gitlab: Dictionary = {
  "{n} open threads": ["{n} открытый тред", "{n} открытых треда", "{n} открытых тредов"],
  "Failed jobs of {pr}…": "Упавшие задания {pr}…",
  "child pipelines too, each job's log": "и дочерних пайплайнов, с логом каждого задания",
  "Failed jobs of {pr}": "Упавшие задания {pr}",
  "Read GitLab again": "Прочитать GitLab снова",
  "Reading the pipelines…": "Читаю пайплайны…",
  "Pipeline #{id}": "Пайплайн #{id}",
  "Child pipeline #{id}": "Дочерний пайплайн #{id}",
  "Pipeline #{id} in {project}": "Пайплайн #{id} в {project}",
  "via {trigger}": "через {trigger}",
  "Open the pipeline in GitLab": "Открыть пайплайн в GitLab",
  "It runs on another GitLab instance; open it there.": "Он на другом инстансе GitLab — откройте его там.",
  "Its child pipelines could not be read: {error}": "Его дочерние пайплайны не прочитаны: {error}",
  "GitLab listed only its first 100; its page in GitLab has them all.": "GitLab отдал только первые 100 — все есть на его странице в GitLab.",
  "Not read: there were too many pipelines, or reading them took too long.": "Не прочитан: пайплайнов слишком много или чтение заняло слишком долго.",
  "No job failed in it; its page in GitLab says why.": "Ни одно задание в нём не упало — причина на его странице в GitLab.",
  "A trigger job that started no pipeline.": "Trigger-задание, не запустившее пайплайн.",
  "Full log in GitLab": "Полный лог в GitLab",
  "Show the end of the log": "Показать конец лога",
  "Reading the log…": "Читаю лог…",
  "The end of the log:": "Конец лога:",
  "The log is empty.": "Лог пуст.",
  Canceled: "Отменено",
  "allowed to fail": "может падать",
  "No pipeline has run on {pr} yet.": "Для {pr} ещё не было пайплайна.",
  "Nothing has failed in the pipelines of {pr}.": "В пайплайнах {pr} ничего не упало.",
  "Some downstream pipelines were not read: there are too many, or they nest too deep.": "Часть дочерних пайплайнов не прочитана: их слишком много или они вложены слишком глубоко.",
};
