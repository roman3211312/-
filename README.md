# Расписание — Telegram Mini App

Лёгкое приложение для расписания занятий и Telegram-бот, который присылает обычное сообщение за пять минут до конца урока.

## Структура

```text
frontend/
  index.html       Страница Mini App
  styles.css       Адаптивная тема и стили
  app.js           Расписание, таймер, оформление и Telegram WebApp SDK
bot/
  bot.py           Aiogram 3, SQLite и планировщик APScheduler
  requirements.txt Зависимости Python
  .env.example     Пример настроек бота
```

## Публикация фронтенда на GitHub Pages

1. Загрузите проект в GitHub-репозиторий.
2. В репозитории откройте **Settings → Pages** и выберите **GitHub Actions** в разделе Build and deployment.
3. Workflow `.github/workflows/pages.yml` публикует содержимое `frontend/` на каждый push в `main`. После первого завершения workflow страница будет доступна по адресу `https://<user>.github.io/<repo>/`.
4. Укажите полученный HTTPS URL в `WEBAPP_URL` в `bot/.env`.
5. В BotFather задайте домен Mini App командой `/setdomain` и привяжите URL через меню бота (`/setmenubutton`) либо используйте кнопку, которую отправляет `/start`.

## Запуск бота

Нужны Python 3.10+ и созданный через BotFather токен.

```powershell
cd bot
py -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
```

Заполните `BOT_TOKEN` и `WEBAPP_URL` в `bot/.env`, затем запустите:

```powershell
py bot.py
```

Пользователь должен открыть бота и нажать `/start`, включить уведомления Telegram для этого чата, открыть приложение с кнопки бота, добавить занятия и нажать **Синхронизировать с ботом**. Настройки уведомлений: `/settings`; переключение: `/toggle`. Данные хранятся в `bot/schedule.sqlite3`.

## Формат расписания

Mini App отправляет через `Telegram.WebApp.sendData()` объект JSON версии `1`: часовой пояс IANA и список уроков по дням недели (`0` — понедельник … `5` — суббота). Бот получает `web_app_data` в сервисном сообщении Telegram, а идентификатор владельца берёт из `message.from_user.id`. Настройки интерфейса сохраняются в Telegram CloudStorage, с резервной копией в `localStorage`.

Нумератор в примере определяется как чётная ISO-неделя, знаменатель — нечётная. Для учебного заведения с другой точкой отсчёта чередования измените вычисление `current_week` в `bot/bot.py`.

Бот отправляет сообщение по расписанию каждую минуту. Доставка уведомлений и вибрация на заблокированном телефоне зависят от настроек Telegram и операционной системы, режима «Не беспокоить», энергосбережения и фоновой работы. Нужен постоянно работающий процесс бота; GitHub Pages его не запускает.
