import asyncio
import hashlib
import hmac
import json
import logging
import os
from datetime import datetime, timedelta
from urllib.parse import parse_qsl
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import aiosqlite
from aiogram import Bot, Dispatcher, F
from aiogram.filters import Command, CommandStart
from aiogram.types import KeyboardButton, Message, ReplyKeyboardMarkup, WebAppInfo
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from dotenv import load_dotenv

load_dotenv()
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
TOKEN = os.getenv("BOT_TOKEN", "")
WEBAPP_URL = os.getenv("WEBAPP_URL", "")
DB_PATH = os.getenv("DATABASE_PATH", "schedule.sqlite3")
dp = Dispatcher()
bot: Bot


async def init_db():
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("""CREATE TABLE IF NOT EXISTS users (
            user_id INTEGER PRIMARY KEY, timezone TEXT NOT NULL DEFAULT 'UTC',
            enabled INTEGER NOT NULL DEFAULT 1, schedule TEXT NOT NULL DEFAULT '{}'
        )""")
        await db.execute("""CREATE TABLE IF NOT EXISTS sent_notifications (
            user_id INTEGER NOT NULL, lesson_id TEXT NOT NULL, local_date TEXT NOT NULL,
            PRIMARY KEY(user_id, lesson_id, local_date)
        )""")
        await db.commit()


def valid_init_data(init_data: str, bot_token: str) -> bool:
    """Validate Telegram Mini App initData using the documented WebApp HMAC scheme."""
    try:
        values = dict(parse_qsl(init_data, keep_blank_values=True, strict_parsing=True))
        received_hash = values.pop("hash")
        auth_date = int(values["auth_date"])
        if abs(datetime.now().timestamp() - auth_date) > 86400:
            return False
        data_check = "\n".join(f"{key}={value}" for key, value in sorted(values.items()))
        secret = hmac.new(b"WebAppData", bot_token.encode(), hashlib.sha256).digest()
        expected = hmac.new(secret, data_check.encode(), hashlib.sha256).hexdigest()
        return hmac.compare_digest(expected, received_hash)
    except (ValueError, KeyError, TypeError):
        return False


def webapp_button() -> ReplyKeyboardMarkup | None:
    if not WEBAPP_URL:
        return None
    return ReplyKeyboardMarkup(keyboard=[[KeyboardButton(text="Открыть расписание", web_app=WebAppInfo(url=WEBAPP_URL))]], resize_keyboard=True)


@dp.message(CommandStart())
async def start(message: Message):
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("INSERT OR IGNORE INTO users(user_id) VALUES (?)", (message.from_user.id,))
        await db.commit()
    markup = webapp_button()
    text = "Привет! Открой расписание и нажми «Синхронизировать с ботом». Я пришлю уведомление за 5 минут до окончания занятия."
    if markup:
        await message.answer(text, reply_markup=markup)
    else:
        await message.answer(text + "\n\nДобавь WEBAPP_URL в файл .env и перезапусти бота.")


@dp.message(Command("settings"))
async def settings(message: Message):
    async with aiosqlite.connect(DB_PATH) as db:
        cursor = await db.execute("SELECT enabled FROM users WHERE user_id=?", (message.from_user.id,))
        row = await cursor.fetchone()
    enabled = bool(row[0]) if row else True
    await message.answer(f"Уведомления сейчас {'включены' if enabled else 'выключены'}.\nКоманда /toggle переключает их.")


@dp.message(Command("toggle"))
async def toggle(message: Message):
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("INSERT OR IGNORE INTO users(user_id) VALUES (?)", (message.from_user.id,))
        await db.execute("UPDATE users SET enabled=1-enabled WHERE user_id=?", (message.from_user.id,))
        cursor = await db.execute("SELECT enabled FROM users WHERE user_id=?", (message.from_user.id,))
        enabled = bool((await cursor.fetchone())[0])
        await db.commit()
    await message.answer(f"Уведомления {'включены' if enabled else 'выключены'}.")


@dp.message(F.web_app_data)
async def receive_schedule(message: Message):
    try:
        payload = json.loads(message.web_app_data.data)
        if not isinstance(payload, dict) or payload.get("version") != 1 or not isinstance(payload.get("schedule"), dict):
            raise ValueError("Unsupported schedule format")
        # The user identity comes from Telegram's authenticated service message;
        # the payload cannot select or overwrite another user's record.
        tz_name = str(payload.get("timezone", "UTC"))
        try:
            ZoneInfo(tz_name)
        except ZoneInfoNotFoundError:
            tz_name = "UTC"
        schedule = validate_schedule(payload["schedule"])
    except (ValueError, TypeError, json.JSONDecodeError) as exc:
        logging.warning("Rejected schedule from %s: %s", message.from_user.id, exc)
        await message.answer("Не удалось прочитать расписание. Проверь занятия и синхронизируй ещё раз.")
        return
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("""INSERT INTO users(user_id, timezone, schedule) VALUES (?, ?, ?)
            ON CONFLICT(user_id) DO UPDATE SET timezone=excluded.timezone, schedule=excluded.schedule""",
            (message.from_user.id, tz_name, json.dumps(schedule, ensure_ascii=False)))
        await db.commit()
    await message.answer("✅ Расписание сохранено. Уведомления приходят за 5 минут до конца урока. Настройки: /settings, переключение: /toggle.")


def validate_schedule(schedule: dict) -> dict:
    """Keep only well-formed lessons and impose conservative payload limits."""
    if len(schedule) > 6:
        raise ValueError("Too many days")
    clean = {}
    for day, lessons in schedule.items():
        day_num = int(day)
        if not 0 <= day_num <= 5 or not isinstance(lessons, list) or len(lessons) > 30:
            raise ValueError("Invalid day")
        clean[str(day_num)] = []
        for item in lessons:
            if not isinstance(item, dict):
                continue
            try:
                start = datetime.strptime(item["start"], "%H:%M").strftime("%H:%M")
                end = datetime.strptime(item["end"], "%H:%M").strftime("%H:%M")
                if end <= start:
                    continue
                subject = str(item.get("subject", "")).strip()[:70]
                if not subject:
                    continue
                clean[str(day_num)].append({
                    "id": str(item.get("id", ""))[:80] or f"{day_num}-{start}-{subject}",
                    "subject": subject, "room": str(item.get("room", "")).strip()[:30],
                    "start": start, "end": end, "week": item.get("week", "both") if item.get("week") in {"upper", "lower", "both"} else "both",
                })
            except (KeyError, TypeError, ValueError):
                continue
    return clean


async def notify_due_lessons():
    now_utc = datetime.now().astimezone()
    async with aiosqlite.connect(DB_PATH) as db:
        cursor = await db.execute("SELECT user_id, timezone, schedule FROM users WHERE enabled=1")
        users = await cursor.fetchall()
        for user_id, tz_name, raw_schedule in users:
            try:
                local_now = now_utc.astimezone(ZoneInfo(tz_name))
                schedule = json.loads(raw_schedule)
            except (ZoneInfoNotFoundError, json.JSONDecodeError, TypeError):
                continue
            # Check the exact local minute five minutes before lesson end.
            target_end = (local_now + timedelta(minutes=5)).strftime("%H:%M")
            day = str(local_now.weekday())
            iso_week = local_now.isocalendar().week
            current_week = "upper" if iso_week % 2 == 0 else "lower"
            for lesson in schedule.get(day, []):
                if lesson.get("end") != target_end or lesson.get("week") not in {"both", current_week}:
                    continue
                lesson_id = lesson.get("id", "")
                try:
                    await db.execute("INSERT INTO sent_notifications(user_id, lesson_id, local_date) VALUES (?, ?, ?)",
                                     (user_id, lesson_id, local_now.date().isoformat()))
                except aiosqlite.IntegrityError:
                    continue
                subject = lesson.get("subject", "урок")
                room = lesson.get("room") or "—"
                try:
                    await bot.send_message(user_id, f"⏳ Осталось 5 минут! Скоро закончится: {subject} (Каб. {room})")
                    await db.commit()
                except Exception:
                    logging.exception("Could not send reminder to user %s", user_id)
        await db.commit()


async def main():
    global bot
    if not TOKEN:
        raise RuntimeError("Set BOT_TOKEN in bot/.env")
    bot = Bot(TOKEN)
    await init_db()
    scheduler = AsyncIOScheduler()
    scheduler.add_job(notify_due_lessons, "cron", second=0, id="lesson-reminders", max_instances=1, coalesce=True)
    scheduler.start()
    try:
        await dp.start_polling(bot)
    finally:
        scheduler.shutdown(wait=False)
        await bot.session.close()


if __name__ == "__main__":
    asyncio.run(main())
