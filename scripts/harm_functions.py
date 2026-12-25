""" 
# How to import from the same directory:
import harm_functions as harm

# functions usage example:
harm.print_name(SCRIPT_NAME, VERSION)

harm.mdv2(text_line)

harm.send_message(text, token, chat_id, image, topic)

harm.logger(log_line, LOG_FILE, SCRIPT_NAME, *args)

harm.db_backup(DB_FILE)
"""

import datetime
import json
import os
import requests
import sqlite3
import time


THREAD_ID_DICT = {'New Updates': 6, 'Top Releases': 10, 'Coming Soon': 3, 'New Releases': 2, 'Next Week Releases': 80, 'General': 0}
TABLES = ['artists', 'my_releases', 'new_releases', 'soon_releases']


def print_name(script_name, version):
    print_line = f'{script_name} v.{version}'
    print_line_len = 30
    if len(print_line) > 28:
        print_line_len = len(print_line) + 2
    print(f"\n{'':{'='}^{print_line_len}}")
    print(f"{'\033[1m'}{'Hard Rock & Metal Releases':{' '}^{print_line_len}}{'\033[0m'}")
    print(f"{print_line:{' '}^{print_line_len}}")
    print(f"{'':{'='}^{print_line_len}}\n")


def mdv2(text):
    """
    Экранирует спецсимволы для Telegram MarkdownV2.
    Уже экранированные символы не экранируются повторно
    """
    SPECIAL = '_*[]()~`>#+-=|{}.!'
    
    def escape_special(s):
        """Экранирует спецсимволы, кроме уже экранированных"""
        result = []
        for i, c in enumerate(s):
            # Не экранируем, если перед символом уже есть обратный слэш
            if c in SPECIAL and (i == 0 or s[i-1] != '\\'):
                result.append('\\' + c)
            else:
                result.append(c)
        return ''.join(result)
    
    result = []
    i = 0
    
    is_bold_link = False

    while i < len(text):
        # Code block: `...` — сохраняем как есть, без экранирования
        if text[i] == '`':
            end = text.find('`', i + 1)
            if end != -1:
                result.append(text[i:end+1])
                i = end + 1
                continue
        
        # Link: [text](url) — экранируем контент внутри, но не структурные скобки
        if text[i] == '[':
            bracket_end = text.find(']', i + 1)
            if bracket_end != -1 and bracket_end + 1 < len(text) and text[bracket_end+1] == '(':
                paren_end = text.find(')', bracket_end + 2)
                if paren_end != -1:
                    link_text = text[i+1:bracket_end]
                    url = text[bracket_end+2:paren_end]
                    if is_bold_link:
                        result.append(f'*[{escape_special(link_text)}]({escape_special(url)})*')
                        is_bold_link = False
                        i = paren_end + 2
                    else:
                        result.append(f'[{escape_special(link_text)}]({escape_special(url)})')
                        i = paren_end + 1
                    continue
        # Bold/italic/strike: *...*, _..._, ~...~ — экранируем контент внутри, учитываем наличие ссылки внутри
        if text[i] in '*_~':
            marker = text[i]
            end = text.find(marker, i + 1)
            if end != -1:
                content = text[i+1:end]
                if not content or '\n' in content:          # ПАТЧ: пустой спан (**) или маркер через перенос
                    result.append('\\' + marker)
                    i += 1
                    continue
                if content[0] != '[' and content[len(content)-1] != ')':
                    result.append(f'{marker}{escape_special(content)}{marker}')
                    i = end + 1
                else:
                    is_bold_link = True
                    i += 1
                continue
        
        # Обычный символ: экранируем, если это спецсимвол и он ещё не экранирован
        c = text[i]
        if c in SPECIAL and (i == 0 or text[i-1] != '\\'):
            result.append('\\' + c)
        else:
            result.append(c)
        i += 1
    
    final_text = ''.join(result)
    
    return final_text


def download_image(image):
    """
    Скачивает изображение для отправки файлом (multipart).
    Для обложек Apple (mzstatic) приводит URL к JPEG 1000x1000,
    чтобы не отправлять webp, который Telegram может не принять как фото.
    Возвращает кортеж для files={'photo': ...} или None.
    """
    if not image or not str(image).startswith('http'):
        return None
    url = image
    if 'mzstatic.com' in url:
        url = url.rsplit('/', 1)[0] + '/1000x1000bb.jpg'
    try:
        r = requests.get(url, timeout=(10, 60), headers={'User-Agent': 'Mozilla/5.0'})
        content_type = r.headers.get('Content-Type', '')
        if r.ok and content_type.startswith('image/') and r.content:
            return ('cover.jpg', r.content, content_type)
        print(f"⚠️ Не удалось скачать изображение ({r.status_code}, {content_type}): {url}")
    except requests.exceptions.RequestException as e:
        print(f"⚠️ Ошибка сети при скачивании изображения: {e}")
    return None


def send_message(text, token, chat_id, image, topic, max_attempts=5, retry_delay=2):
    """
    Отправка сообщения в Telegram с обработкой ошибок и повторными попытками.
    Фото сначала отправляется по URL; если Telegram не может забрать URL
    (wrong type of the web page content / failed to get HTTP URL content),
    изображение скачивается и отправляется файлом.
    """
    def safe(err): 
        return str(err).replace(token, '***')


    escaped_text = mdv2(text)
    if image:
        send_method = 'sendPhoto'
        data_arguments = {
            "chat_id": chat_id,
            "photo": image,
            "caption": escaped_text,
            "parse_mode": 'MarkdownV2'
        }
    else:
        send_method = 'sendMessage'
        data_arguments = {
            "text": escaped_text,
            "chat_id": chat_id,
            "parse_mode": 'MarkdownV2'
        }
    if topic:
        data_arguments.update({"message_thread_id": THREAD_ID_DICT[topic]})
    url = f"https://api.telegram.org/bot{token}/{send_method}"

    retryable_exceptions = (
        requests.exceptions.ConnectionError,
        requests.exceptions.Timeout,
        requests.exceptions.ChunkedEncodingError,
    )

    for attempt in range(1, max_attempts + 1):
        try:
            response = requests.post(url, data=data_arguments, timeout=(10, 60))
            json_response = json.loads(response.text)
            return json_response['result']['message_id']

        except retryable_exceptions as e:
            if attempt < max_attempts:
                delay = min(retry_delay * (2 ** (attempt - 1)), 30)
                print(f"⚠️ Сетевая ошибка (попытка {attempt}/{max_attempts}): {safe(e)}")
                print(f"⏳ Повтор через {delay} сек...")
                time.sleep(delay)
                continue
            print(f"❌ Ошибка сети после {max_attempts} попыток: {safe(e)}")

        except KeyError:
            # Telegram вернул ответ без ключа 'result'
            print(f"🔍 Telegram API error response: {response.text}")
            description = json_response.get('description', '') if isinstance(json_response, dict) else ''
            # Если Telegram не смог забрать фото по URL — скачиваем и отправляем файлом
            if send_method == 'sendPhoto' and (
                'wrong type of the web page content' in description or
                'failed to get HTTP URL content' in description
            ):
                photo_file = download_image(image)
                if photo_file:
                    print("⚠️ Telegram не принял фото по URL — отправляю скачанный файл")
                    data_arguments.pop('photo', None)
                    try:
                        response = requests.post(
                            url,
                            data=data_arguments,
                            files={'photo': photo_file},
                            timeout=(10, 60)
                        )
                        json_response = json.loads(response.text)
                        return json_response['result']['message_id']
                    except requests.exceptions.RequestException as e:
                        print(f"⚠️ Не удалось отправить файл: {safe(e)}")
                    except (KeyError, TypeError, json.JSONDecodeError):
                        print(f"🔍 Ответ на отправку файлом: {response.text}")
            print("❌ Ошибка отправки сообщения")
            break

        except TypeError:
            print(f"🔍 Telegram API unexpected response: {response.text}")
            print("❌ Ошибка отправки сообщения (некорректный формат ответа)")
            break

        except requests.exceptions.RequestException as e:
            error_text = f"{e!r} {safe(e)}"
            if attempt < max_attempts and (
                'ConnectionResetError' in error_text or
                'Connection reset by peer' in error_text or
                'Connection aborted' in error_text
            ):
                delay = min(retry_delay * (2 ** (attempt - 1)), 30)
                print(f"⚠️ Сетевая ошибка (попытка {attempt}/{max_attempts}): {safe(e)}")
                print(f"⏳ Повтор через {delay} сек...")
                time.sleep(delay)
                continue
            print(f"❌ Ошибка сети при отправке: {safe(e)}")
            break

        except json.JSONDecodeError as e:
            print(f"❌ Ошибка парсинга JSON-ответа: {safe(e)}")
            print(f"🔍 Сырой ответ: {response.text if 'response' in locals() else 'N/A'}")
            break

    print(f"📄 Отправляемый текст: {escaped_text}")
    print('')

    # Уведомление об ошибке
    try:
        logger_chat_id = os.environ.get('tg_logger_id')
        error_msg = "Ошибка: сообщение отправить не удалось!"
        error_url = f"https://api.telegram.org/bot{token}/sendMessage"
        error_data = {"chat_id": logger_chat_id, "text": error_msg}
        requests.post(error_url, data=error_data, timeout=10)
    except Exception:
        print("⚠️ Не удалось отправить уведомление об ошибке")
    return None


def delete_tg_message(token, chat_id, message_id):
    """
    Удаляет сообщение из Telegram-чата по message_id.

    Параметры:
        token      - токен Telegram-бота
        chat_id    - ID чата/канала
        message_id - ID сообщения, которое нужно удалить

    Возвращает:
        True  - если Telegram подтвердил удаление
        False - если сообщение не удалено или произошла ошибка

    Функция не прерывает работу скрипта при ошибке.
    """
    def safe(err): 
        return str(err).replace(token, '***')


    # Базовая проверка обязательных параметров
    if not token or not chat_id or not message_id:
        print('⚠️ delete_tg_message: не указан token, chat_id или message_id')
        return False

    # Приводим message_id к числу, чтобы безопасно обрабатывать разные типы из БД
    try:
        message_id = int(message_id)
    except (TypeError, ValueError):
        print(f'⚠️ delete_tg_message: некорректный message_id: {message_id!r}')
        return False

    # Пустые/служебные значения не удаляем
    if message_id <= 1:
        return False

    url = f"https://api.telegram.org/bot{token}/deleteMessage"

    data_arguments = {
        "chat_id": chat_id,
        "message_id": message_id,
    }

    try:
        response = requests.post(url, data=data_arguments, timeout=10)

        try:
            json_response = response.json()
        except ValueError:
            json_response = {}

        # Telegram отвечает {"ok": true, "result": true} при успешном удалении
        if response.ok and json_response.get("ok") is True:
            return True

        # Если Telegram вернул ошибку: сообщение уже удалено, нет прав, старый пост и т.п.
        print(f'⚠️ Не удалось удалить сообщение {message_id} из чата {chat_id}: {response.text}')
        return False

    except requests.exceptions.RequestException as e:
        print(f'⚠️ Ошибка сети при удалении сообщения {message_id}: {safe(e)}')
        return False

    except Exception as e:
        print(f'⚠️ Непредвиденная ошибка при удалении сообщения {message_id}: {safe(e)}')
        return False


def logger(log_line, log_file, script_name, *args):
    """Writing log line into log file
    * For GitHub Actions:
      - add +3 hours to datetime
    * For Local scripts:
      - print() without '▲','▼' and leading spaces
      - additional conditions for print() without logging
      
      example - begin message:  logger(f'▲ v.{VERSION} [{ENV}]', 'noprint') # Begin
      example - normal message: logger(f'ERROR: {check_file}')
      example - end message:    logger(f'▼ DONE') # End
    """
    if log_line[0] not in ['▲', '▼']:
        log_line = f'  {log_line}'
    with open(log_file, 'r+') as log_file:
        log_file_content = log_file.read()
        log_file.seek(0, 0)
        log_date = datetime.datetime.now()
        if os.getenv("GITHUB_ACTIONS") == "true":
            log_date = log_date + datetime.timedelta(hours=3)
        log_file.write(f'{log_date.strftime('%Y-%m-%d %H:%M:%S')} [{script_name}] {log_line.rstrip('\r\n')}\n{log_file_content}')
    # print() for Local scripts only, if there's no 'noprint' parameter
    if not os.getenv("GITHUB_ACTIONS"):
        if 'noprint' not in args:
            print(log_line[2:])


def db_backup(db_file):
    """Backup DB as tables in JSON files"""

    # Делаем путь абсолютным
    db_file = os.path.abspath(db_file)
    
    # Определяем пути
    db_folder = os.path.dirname(db_file)
    db_name = os.path.basename(db_file)
    db_backup_folder = os.path.join(db_folder, 'backups')
    project_root = os.path.dirname(db_folder)
    website_folder = os.path.join(project_root, 'website')

    def get_display_path(abs_path):
        rel_path = os.path.relpath(abs_path, project_root)
        return '/' + rel_path.replace(os.sep, '/')

    print('')
    if not os.path.exists(db_file):
        print(f"Ошибка: база данных '{db_name}' не найдена в папке '{get_display_path(db_folder)}'.")
        return

    os.makedirs(db_backup_folder, exist_ok=True)
    os.makedirs(website_folder, exist_ok=True)

    conn = sqlite3.connect(db_file)

    try:
        cursor = conn.cursor()

        for table in TABLES:
            target_folder = website_folder if table in ['new_releases', 'soon_releases'] else db_backup_folder
            json_filename = os.path.join(target_folder, f"{table}.json")

            try:
                cursor.execute(f'SELECT * FROM "{table}"')
                rows = cursor.fetchall()
                columns = [description[0] for description in cursor.description]
                data = [dict(zip(columns, row)) for row in rows]

                with open(json_filename, 'w', encoding='utf-8') as f:
                    json.dump(data, f, ensure_ascii=False, indent=4)

                print(f"[{table}] Экспортировано {len(data)} записей в '{get_display_path(json_filename)}'")

            except sqlite3.Error as e:
                print(f"[{table}] Ошибка при работе с таблицей: {e}\n")

            except Exception as e:
                print(f"[{table}] Непредвиденная ошибка: {e}\n")

    finally:
        conn.close()

    print('')