// The Russian words of an automation's spend line: its runs, the estimate, the last run, and what has no usage data.

import type { Dictionary } from "../../i18n";

export const schedulespend: Dictionary = {
  "no price for its model": "нет цены для его модели",
  "~{cost} + unpriced tokens": "~{cost} + токены без цены",
  "No runs since {day}": "Запусков не было с {day}",
  "No runs in this period": "Запусков за период нет",
  "{runs} since {day}": "{runs} с {day}",
  "{n} runs": ["{n} запуск", "{n} запуска", "{n} запусков"],
  "last run {cost}": "последний запуск {cost}",
  "last run still running": "последний запуск ещё идёт",
  "last run without usage data": "последний запуск без данных о расходе",
  "{n} without usage data": ["{n} без данных о расходе", "{n} без данных о расходе", "{n} без данных о расходе"],
  "{n} still running": ["{n} ещё идёт", "{n} ещё идут", "{n} ещё идут"],
  "Usage is not counted for {agent}": "Расход для {agent} не считается",
  "Usage is not counted for {agent} on Windows": "Расход для {agent} на Windows не считается",
};
