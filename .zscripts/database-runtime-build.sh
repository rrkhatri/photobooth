#!/bin/bash

set -euo pipefail

PROJECT_DIR="${PROJECT_DIR:-/home/z/my-project}"
BUILD_DIR="${BUILD_DIR:?BUILD_DIR is required}"

# Detect the Prisma datasource provider from the schema.
PROVIDER="$(grep -oE 'provider[[:space:]]*=[[:space:]]*"[^"]+"' "$PROJECT_DIR/prisma/schema.prisma" \
        | head -1 | grep -oE '"[^"]+"' | tr -d '"')"

if [ "$PROVIDER" = "mysql" ]; then
        # MySQL deployments need a reachable MySQL server via DATABASE_URL —
        # a database file can no longer be packaged. Ship the schema and
        # migrations so the deployment environment can run
        # `bunx prisma migrate deploy` (or `bun run db:push`) if it chooses to.
        echo "🗄️  Prisma provider is mysql — skipping packaged SQLite database."
        echo "    The deployment must set DATABASE_URL (mysql://…) to a reachable"
        echo "    MySQL server and apply the schema (db:push / migrate deploy)."
        mkdir -p "$BUILD_DIR/prisma"
        cp "$PROJECT_DIR/prisma/schema.prisma" "$BUILD_DIR/prisma/"
        if [ -d "$PROJECT_DIR/prisma/migrations" ]; then
                echo "🗄️  Copying prisma/migrations into the build artifact..."
                cp -r "$PROJECT_DIR/prisma/migrations" "$BUILD_DIR/prisma/"
        fi
        echo "✅ Prisma schema prepared for MySQL deployment"
        exit 0
fi

SOURCE_DB_DIR="$PROJECT_DIR/db"
SOURCE_DB_PATH="$SOURCE_DB_DIR/custom.db"
TARGET_DB_DIR="$BUILD_DIR/db"
TARGET_DB_PATH="$TARGET_DB_DIR/custom.db"

mkdir -p "$TARGET_DB_DIR"

if [ -f "$SOURCE_DB_PATH" ]; then
    echo "🗄️  复制 Preview 数据库到构建产物..."
    cp -a "$SOURCE_DB_DIR/." "$TARGET_DB_DIR/"
else
    echo "ℹ️  未找到 Preview 数据库 db/custom.db，将初始化空的生产数据库"
fi

echo "🗄️  同步构建产物中的数据库结构..."
(
    cd "$PROJECT_DIR"
    DATABASE_URL="file:$TARGET_DB_PATH" bun run db:push
)

if [ ! -f "$TARGET_DB_PATH" ]; then
    echo "❌ 数据库初始化命令执行成功，但未生成 $TARGET_DB_PATH"
    exit 1
fi

echo "✅ 构建产物数据库已准备完成"
ls -lah "$TARGET_DB_DIR"
