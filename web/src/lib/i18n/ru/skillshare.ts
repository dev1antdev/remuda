// The Russian words of the skillshare section: a machine's skillshare, its dashboard started at a press, and the table
// that points a browser at the dashboard's own address.

import type { Dictionary } from "../../i18n";

export const skillshare: Dictionary = {
  "Looking for skillshare on {machine}…": "Ищу skillshare на {machine}…",
  "Check again": "Проверить снова",
  "skillshare is not installed on {machine}.": "На {machine} skillshare не установлен.",
  "Open Updates": "Открыть Updates",
  "An old ~/.config/skillshare folder is still on this machine. Run skillshare once in a terminal there so it moves it, then start the dashboard.":
    "На этой машине ещё лежит старая папка ~/.config/skillshare. Запустите там skillshare один раз в терминале, чтобы она переехала, и запустите дашборд.",
  "skillshare is not set up on {machine} yet. Run this in a terminal there:": "На {machine} skillshare ещё не настроен. Выполните это в терминале там:",
  Copy: "Копировать",
  "Start runs skillshare's own dashboard there in the background, on 127.0.0.1:7321, and opens it here on a cockpit port of that machine's that only you can reach. The first start downloads its interface.":
    "Start запускает там дашборд skillshare в фоне, на 127.0.0.1:7321, и открывает его здесь на порту cockpit этой машины, доступном только вам. При первом запуске скачивается его интерфейс.",
  "Start the dashboard": "Запустить дашборд",
  "Opening the dashboard…": "Открываю дашборд…",
  "This remuda is reached through a tunnel (such as tailscale serve) that carries its page but not the cockpit ports the dashboard is served on. Use remuda's own tailnet mode (-tailscale), or open remuda at its plain address on this network, to see the dashboard.":
    "Эта remuda открыта через туннель (например, tailscale serve), который передаёт её страницу, но не порты cockpit, на которых отдаётся дашборд. Используйте собственный режим remuda для tailnet (-tailscale) или откройте remuda по обычному адресу в этой сети, чтобы увидеть дашборд.",
  "This dashboard opens at {host}. The browser keeps remuda's sign-in per address: open remuda at {cockpit}, sign in there, and open Settings › skillshare from it.":
    "Дашборд открывается на {host}. Браузер хранит вход в remuda отдельно для каждого адреса: откройте remuda по {cockpit}, войдите там и откройте Settings › skillshare оттуда.",
  "Open the dashboard": "Открыть дашборд",
  "skillshare on {machine}": "skillshare на {machine}",
  "It runs until {machine} restarts. To stop it now, run in a terminal there:": "Он работает до перезагрузки {machine}. Чтобы остановить его сейчас, выполните в терминале там:",
  "or in PowerShell:": "или в PowerShell:",
  "Open the dashboard in its own tab": "Открыть дашборд в своей вкладке",
  "Reload the dashboard: a fresh frame, when it lost its connection or shows a stale state": "Перезагрузить дашборд: свежий фрейм, если он потерял соединение или показывает устаревшее состояние",
  "Reload the dashboard": "Перезагрузить дашборд",
  "skillshare dashboard": "дашборд skillshare",
  "skills, agents, MCP servers and hooks synced into every agent, from skillshare's own dashboard":
    "skills, агенты, MCP-серверы и хуки, синхронизированные в каждого агента, из собственного дашборда skillshare",
};
