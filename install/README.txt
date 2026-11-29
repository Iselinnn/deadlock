DL Radio: радио для Deadlock

Установка
1. Распакуйте архив целиком в любую папку.
2. Закройте Deadlock.
3. Запустите install.bat.

Установщик находит игру через Steam, копирует мод в папку game\citadel\addons
и добавляет строку "Game citadel/addons" в файл game\citadel\gameinfo.gi.
Исходный файл он сохраняет рядом под именем gameinfo.gi.efir-backup.

Если игра не нашлась, укажите её папку в командной строке:
install.bat "D:\SteamLibrary\steamapps\common\Deadlock"

В игре: нажмите Esc и выберите «DL Radio» слева внизу, рядом с шестерёнкой настроек.
После обновления игры Steam может вернуть исходный gameinfo.gi.
Если пункт «DL Radio» пропал, запустите install.bat ещё раз.

Удаление: запустите uninstall.bat. Он удаляет только файл мода.
Строку в gameinfo.gi он оставляет: она нужна другим модам.

Мод заменяет файл интерфейса base_hud.xml и поэтому несовместим с другими модами,
которые заменяют тот же файл: Lockify, Deadlock Radio (dlmusic) и похожими.

Подробности и исходный код: https://github.com/Iselinnn/deadlock
