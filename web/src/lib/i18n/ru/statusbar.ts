// The Russian words of the status bar: the plan limits and their hover card with the pace, the pane's place, the
// machine's load and its popup, the live ports and their stop, its View menu row and its Settings rows.

import type { Dictionary } from "../../i18n";

export const statusbar: Dictionary = {
  "No terminal runs anything on this machine now.": "Сейчас на этой машине не работает ни один терминал.",
  "the terminal runtime itself": "сама среда терминалов",
  "the terminals on {machine}: CPU {cpu} of {cores} cores · {mem} of {total}": "терминалы на {machine}: CPU {cpu} из {cores} ядер · {mem} из {total}",

  "5h": "5ч",
  wk: "нед",
  mo: "мес",
  "5-hour": "5 часов",
  Weekly: "Неделя",
  Monthly: "Месячный",
  "statusbar|<1m": "<1м",
  "{m}m": "{m}м",
  "{h}h {m}m": "{h}ч {m}м",
  "{d}d {h}h": "{d}д {h}ч",
  "{n} %": "{n} %",
  "{n} % of the time gone": "прошло {n} % времени",
  "{n} % of the time left": "осталось {n} % времени",
  "you are using it faster than the time passes": "вы расходуете быстрее, чем идёт время",
  "on pace": "в темпе времени",
  "under pace": "с запасом",
  "The tick: {time} % of the time has passed. You have used {used} %: {verdict}.": "Отметка: прошло {time} % времени. Вы израсходовали {used} %: {verdict}.",
  "The tick: {time} % of the time is left. You have {left} % left: {verdict}.": "Отметка: осталось {time} % времени. У вас осталось {left} %: {verdict}.",
  "last reading {ago}": "последнее чтение {ago}",
  "read {ago}": "прочитано {ago}",


  "CPU {cpu}": "ЦП {cpu}",
  "CPU {cpu} · {mem} of {total}": "ЦП {cpu} · {mem} из {total}",
  "CPU is a share of all {cores} cores · {mem}": "ЦП — доля всех ядер, их {cores} · {mem}",
  "Measuring…": "Измеряем…",
  "Show its terminals": "Показать его терминалы",
  "Hide its terminals": "Скрыть его терминалы",
  "{n} terminals": ["{n} терминал", "{n} терминала", "{n} терминалов"],
  "remuda's own": "собственные remuda",
  "Not on Windows yet: Git Bash's ps says nothing of a process's CPU or memory": "На Windows пока нет: ps из Git Bash ничего не говорит о процессоре и памяти процесса",
  connecting: "подключается",

  "{n} ports in the workspaces": ["{n} порт в рабочих пространствах", "{n} порта в рабочих пространствах", "{n} портов в рабочих пространствах"],
  "{n} others": ["ещё {n}", "ещё {n}", "ещё {n}"],
  "{workspaces} · {other}": "{workspaces} · {other}",
  "Other processes": "Другие процессы",
  "PID {pid}": "PID {pid}",
  "Open it through this cockpit, in a tab of its own": "Открыть через этот кокпит в отдельной вкладке",
  "{label} ({process}, PID {pid})": "{label} ({process}, PID {pid})",
  "{process} (PID {pid})": "{process} (PID {pid})",
  "Stop {process}": "Остановить {process}",
  "Stop it": "Остановить",
  "Stop {process}, listening on port {port} of {machine}? It gets SIGTERM, the way Ctrl+C in its terminal would end it; whatever it was serving goes with it.":
    "Остановить {process}, слушающий порт {port} на {machine}? Он получит SIGTERM, как от Ctrl+C в своём терминале; всё, что он отдавал, пропадёт вместе с ним.",
  "{process} on port {port} was told to stop": "{process} на порту {port} получил команду остановиться",
  "Read {ago} on {machine}": "Прочитано {ago} на {machine}",
};
