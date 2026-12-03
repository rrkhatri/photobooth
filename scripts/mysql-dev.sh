#!/bin/sh
# Local MariaDB runner for "Booth for Two" (user-space, no root required).
#
# Binaries live in   mysql-runtime/   (MariaDB 11.4 bintar)
# Data lives in      mysql-data/      (created by `init`)
#
# Usage:
#   scripts/mysql-dev.sh init     # one-time: initialize the data directory
#   scripts/mysql-dev.sh start    # start mariadbd on 127.0.0.1:3306
#   scripts/mysql-dev.sh stop     # graceful shutdown
#   scripts/mysql-dev.sh status   # is the server up?
#   scripts/mysql-dev.sh ensure   # start if not running (used by dev flow)
#   scripts/mysql-dev.sh client   # open a mariadb client as root (socket)

set -e

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
BASEDIR="$PROJECT_DIR/mysql-runtime"
DATADIR="$PROJECT_DIR/mysql-data"
SOCKET="/tmp/booth-mysql.sock"
PORT="${MYSQL_PORT:-3306}"
PIDFILE="$DATADIR/mariadbd.pid"
LOGFILE="$DATADIR/mariadbd.log"

# The app's MySQL credentials (must match DATABASE_URL in .env)
APP_DB="booth_for_two"
APP_USER="booth"
APP_PASSWORD="booth-dev-password"

server_alive() {
    [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null
}

wait_for_port() {
    i=0
    while [ $i -lt 30 ]; do
        if "$BASEDIR/bin/mariadb-admin" --socket="$SOCKET" -u root ping >/dev/null 2>&1; then
            return 0
        fi
        i=$((i + 1))
        sleep 1
    done
    return 1
}

case "${1:-}" in
init)
    if [ ! -d "$DATADIR/mysql" ]; then
        echo "Initializing MariaDB data directory at $DATADIR ..."
        "$BASEDIR/scripts/mariadb-install-db" \
            --basedir="$BASEDIR" \
            --datadir="$DATADIR" \
            --auth-root-authentication-method=normal \
            --skip-test-db >/dev/null
    fi
    ;;

start)
    if server_alive; then
        echo "MariaDB already running (pid $(cat "$PIDFILE"))."
        exit 0
    fi
    if [ ! -d "$DATADIR/mysql" ]; then
        echo "Data directory not initialized — run 'scripts/mysql-dev.sh init' first." >&2
        exit 1
    fi
    echo "Starting MariaDB on 127.0.0.1:$PORT ..."
    nohup "$BASEDIR/bin/mariadbd" \
        --basedir="$BASEDIR" \
        --datadir="$DATADIR" \
        --socket="$SOCKET" \
        --port="$PORT" \
        --bind-address=127.0.0.1 \
        --pid-file="$PIDFILE" \
        --skip-name-resolve \
        --max-allowed-packet=64M \
        --log-error="$LOGFILE" >/dev/null 2>&1 &
    if ! wait_for_port; then
        echo "MariaDB failed to start — last lines of $LOGFILE:" >&2
        tail -20 "$LOGFILE" >&2 || true
        exit 1
    fi
    echo "MariaDB is up (socket $SOCKET)."
    ;;

stop)
    if server_alive; then
        echo "Stopping MariaDB (pid $(cat "$PIDFILE")) ..."
        "$BASEDIR/bin/mariadb-admin" --socket="$SOCKET" -u root shutdown || kill "$(cat "$PIDFILE")"
        echo "MariaDB stopped."
    else
        echo "MariaDB is not running."
    fi
    ;;

status)
    if server_alive; then
        echo "running (pid $(cat "$PIDFILE"))"
        exit 0
    else
        echo "stopped"
        exit 1
    fi
    ;;

ensure)
    # Used by the dev flow: guarantee a running local server + app database.
    if ! server_alive; then
        "$0" start
    else
        echo "MariaDB already running."
    fi
    "$BASEDIR/bin/mariadb" --socket="$SOCKET" -u root <<SQL
CREATE DATABASE IF NOT EXISTS \`$APP_DB\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS '$APP_USER'@'localhost' IDENTIFIED BY '$APP_PASSWORD';
CREATE USER IF NOT EXISTS '$APP_USER'@'127.0.0.1' IDENTIFIED BY '$APP_PASSWORD';
GRANT ALL PRIVILEGES ON \`$APP_DB\`.* TO '$APP_USER'@'localhost';
GRANT ALL PRIVILEGES ON \`$APP_DB\`.* TO '$APP_USER'@'127.0.0.1';
FLUSH PRIVILEGES;
SQL
    echo "Database '$APP_DB' ready for user '$APP_USER'."
    ;;

client)
    exec "$BASEDIR/bin/mariadb" --socket="$SOCKET" -u root
    ;;

*)
    echo "Usage: $0 {init|start|stop|status|ensure|client}" >&2
    exit 1
    ;;
esac
